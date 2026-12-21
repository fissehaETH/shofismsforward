import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import type {
  DeliveryTargetResult,
  Salesperson,
  SimulateSmsResponse,
  TransactionLog,
  TransactionSource,
} from './src/types.ts';
import {
  deleteSalespersonInSheet,
  deleteUserInSheet,
  getBankWhitelistFromSheet,
  getUserByEmailHashFromSheet,
  getUserByIdFromSheet,
  listSalespeopleFromSheet,
  registerUserInSheet,
  syncBankWhitelistInSheet,
  syncSalespeopleInSheet,
  updateUserInSheet,
  upsertSalespersonInSheet,
} from './server/appsScriptClient.ts';
import {
  decryptJson,
  encryptJson,
  hasPersistentEncryptionKey,
  hashEmailLookup,
  hashPassword,
  issueSessionToken,
  verifyPassword,
  verifySessionToken,
} from './server/cryptoVault.ts';
import { isOtpOrVerificationMessage, processIncomingSms } from './server/smsProcessor.ts';
import {
  computeSummary,
  createDefaultOwnerSettings,
  createNewApiKey,
  decryptOwnerProfile,
  decryptSalespersonList,
  encryptSalespersonRecord,
  findOwnerByEmailHash,
  findOwnerById,
  findOwnerByWebhookKey,
  getDb,
  getSharedTelegramConfig,
  toPublicSettings,
  updateDb,
} from './server/store.ts';
import type {
  EncryptedOwnerProfilePayload,
  EncryptedSalespersonPayload,
  StoredOwnerAccount,
} from './server/store.ts';
import {
  formatTelegramReceipt,
  isValidBotTokenFormat,
  sendTelegramMessage,
  sendTestConnectionMessage,
  testTelegramBotToken,
} from './server/telegram.ts';
import { buildZipBuffer } from './server/zipBuilder.ts';
import type { ZipEntryInput } from './server/zipBuilder.ts';

dotenv.config();

const PORT = Number.parseInt(process.env.PORT || '3000', 10) || 3000;

interface AuthenticatedRequest extends Request {
  authUserId?: string;
}

function safeString(val: unknown, maxLen = 2000): string {
  if (typeof val !== 'string') return '';
  return val.trim().slice(0, maxLen);
}

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 160;
}

function isValidPhone(phone: string): boolean {
  const digits = phone.replace(/\D/g, '');
  return digits.length >= 7 && digits.length <= 18;
}

function extractBearerToken(req: Request): string {
  const header = safeString(req.header('authorization'), 1000);
  if (header.toLowerCase().startsWith('bearer ')) {
    return header.slice(7).trim();
  }
  return '';
}

async function restoreOwnerByIdFromSheet(userId: string): Promise<StoredOwnerAccount | null> {
  const sheetLookup = await getUserByIdFromSheet(userId);
  if (!sheetLookup.found || !sheetLookup.user) {
    return null;
  }
  const sheetUser = sheetLookup.user;
  const decryptedProfile = decryptJson<EncryptedOwnerProfilePayload>(sheetUser.encryptedProfile);
  if (!decryptedProfile) {
    return null;
  }

  const [sheetSalespeopleRes, sheetWhitelistRes] = await Promise.all([
    listSalespeopleFromSheet(sheetUser.userId),
    getBankWhitelistFromSheet(sheetUser.userId),
  ]);
  const restoredSalespeople = sheetSalespeopleRes.ok
    ? sheetSalespeopleRes.salespeople
        .filter((sp) => decryptJson<EncryptedSalespersonPayload>(sp.encryptedInfo) !== null)
        .map((sp) => ({
          id: sp.salespersonId,
          encryptedInfo: sp.encryptedInfo,
          isOnDuty: sp.isOnDuty,
          createdAt: sp.createdAt,
          updatedAt: sp.updatedAt,
        }))
    : [];

  const restoredSettings = createDefaultOwnerSettings();
  if (sheetWhitelistRes.ok && sheetWhitelistRes.encryptedWhitelist) {
    const decodedWhitelist = decryptJson<{ bankWhitelist?: unknown }>(
      sheetWhitelistRes.encryptedWhitelist
    );
    if (decodedWhitelist && Array.isArray(decodedWhitelist.bankWhitelist)) {
      restoredSettings.bankWhitelist = decodedWhitelist.bankWhitelist
        .map((item) => safeString(item, 40))
        .filter(Boolean);
    }
  }

  const restoredOwner: StoredOwnerAccount = {
    userId: sheetUser.userId,
    emailHash: sheetUser.emailHash,
    passwordHash: sheetUser.passwordHash,
    encryptedProfile: sheetUser.encryptedProfile,
    createdAt: sheetUser.createdAt,
    updatedAt: sheetUser.updatedAt,
    settings: restoredSettings,
    encryptedSalespeople: restoredSalespeople,
    transactions: [],
  };

  updateDb((draft) => {
    if (!findOwnerById(draft, restoredOwner.userId)) {
      draft.owners.push(restoredOwner);
    }
  });
  return findOwnerById(getDb(), restoredOwner.userId) || restoredOwner;
}

async function requireAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }

  const userId = verifySessionToken(token);
  if (!userId) {
    res.status(401).json({ error: 'Unable to verify session token.' });
    return;
  }

  let owner = findOwnerById(getDb(), userId);
  if (!owner) {
    try {
      owner = (await restoreOwnerByIdFromSheet(userId)) || undefined;
    } catch {
      // Fall through to 503 if Sheet lookup temporarily failed
      res.status(503).json({ error: 'Temporarily unable to load account. Please retry.' });
      return;
    }
  }

  if (!owner) {
    res.status(401).json({ error: 'Account not found.' });
    return;
  }

  req.authUserId = userId;
  next();
}

function deduplicateRecipients(recipients: Salesperson[]): Salesperson[] {
  const seenChatIds = new Set<string>();
  const unique: Salesperson[] = [];
  for (const sp of recipients) {
    const chatId = sp.telegramChatId.trim();
    if (!chatId || seenChatIds.has(chatId)) continue;
    seenChatIds.add(chatId);
    unique.push(sp);
  }
  return unique;
}

async function refreshOwnerSalespeopleFromSheet(ownerId: string): Promise<boolean> {
  const sheetRes = await listSalespeopleFromSheet(ownerId);
  if (!sheetRes.ok) return false;

  const validRecords = sheetRes.salespeople
    .filter((sp) => decryptJson<EncryptedSalespersonPayload>(sp.encryptedInfo) !== null)
    .map((sp) => ({
      id: sp.salespersonId,
      encryptedInfo: sp.encryptedInfo,
      isOnDuty: sp.isOnDuty,
      createdAt: sp.createdAt,
      updatedAt: sp.updatedAt,
    }));

  if (sheetRes.salespeople.length === 0 || validRecords.length > 0) {
    updateDb((draft) => {
      const target = findOwnerById(draft, ownerId);
      if (!target) return;
      target.encryptedSalespeople = validRecords;
    });
  }
  return true;
}

async function refreshOwnerWhitelistFromSheet(ownerId: string): Promise<boolean> {
  const sheetRes = await getBankWhitelistFromSheet(ownerId);
  if (!sheetRes.ok) return false;

  if (sheetRes.encryptedWhitelist) {
    const decoded = decryptJson<{ bankWhitelist?: unknown }>(sheetRes.encryptedWhitelist);
    if (decoded && Array.isArray(decoded.bankWhitelist)) {
      const cleaned = Array.from(
        new Set(decoded.bankWhitelist.map((item) => safeString(item, 40)).filter(Boolean))
      );
      updateDb((draft) => {
        const target = findOwnerById(draft, ownerId);
        if (!target) return;
        target.settings.bankWhitelist = cleaned;
      });
    }
  }
  return true;
}

async function deliverToActiveSalespeople(
  botToken: string,
  recipients: Salesperson[],
  htmlReceipt: string
): Promise<{
  status: TransactionLog['status'];
  statusReason: string;
  deliveryTargets: DeliveryTargetResult[];
  telegramAttempted: boolean;
  telegramSuccess: boolean;
}> {
  const uniqueRecipients = deduplicateRecipients(recipients);

  if (uniqueRecipients.length === 0) {
    return {
      status: 'Failed',
      statusReason: 'No salesperson currently assigned On Duty',
      deliveryTargets: [],
      telegramAttempted: false,
      telegramSuccess: false,
    };
  }

  if (!botToken.trim()) {
    return {
      status: 'Failed',
      statusReason: 'Telegram Bot Token not configured in Connection & Setup',
      deliveryTargets: uniqueRecipients.map((sp) => ({
        id: sp.id,
        name: sp.name,
        telegramChatId: sp.telegramChatId,
        ok: false,
        error: 'Telegram Bot Token not configured',
      })),
      telegramAttempted: false,
      telegramSuccess: false,
    };
  }

  const results: DeliveryTargetResult[] = await Promise.all(
    uniqueRecipients.map(async (sp) => {
      const res = await sendTelegramMessage(botToken, sp.telegramChatId, htmlReceipt);
      return {
        id: sp.id,
        name: sp.name,
        telegramChatId: sp.telegramChatId,
        ok: res.ok,
        error: res.error,
      };
    })
  );

  const succeeded = results.filter((r) => r.ok);
  const failed = results.filter((r) => !r.ok);

  if (failed.length === 0) {
    const names = succeeded.map((r) => r.name).join(', ');
    return {
      status: 'Sent',
      statusReason:
        succeeded.length === 1
          ? `Delivered to ${names} via Telegram`
          : `Delivered to ${succeeded.length} salespeople via Telegram (${names})`,
      deliveryTargets: results,
      telegramAttempted: true,
      telegramSuccess: true,
    };
  }

  if (succeeded.length > 0) {
    return {
      status: 'Sent',
      statusReason: `Delivered to ${succeeded.map((r) => r.name).join(', ')} · Failed for ${failed.map((r) => `${r.name} (${r.error || 'Error'})`).join(', ')}`,
      deliveryTargets: results,
      telegramAttempted: true,
      telegramSuccess: true,
    };
  }

  return {
    status: 'Failed',
    statusReason: failed.map((r) => `${r.name}: ${r.error || 'Telegram delivery failed'}`).join(' · '),
    deliveryTargets: results,
    telegramAttempted: true,
    telegramSuccess: false,
  };
}

function isTransientTelegramError(errorText?: string): boolean {
  const text = (errorText || '').toLowerCase();
  if (!text) return false;
  // Permanent configuration or recipient errors should NOT trigger endless retries
  if (
    text.includes('not configured') ||
    text.includes('format is invalid') ||
    text.includes('chat id is missing') ||
    text.includes('no salesperson currently assigned') ||
    text.includes('chat not found') ||
    text.includes('bot was blocked') ||
    text.includes('user is deactivated') ||
    text.includes('forbidden')
  ) {
    return false;
  }
  return (
    text.includes('timeout') ||
    text.includes('timed out') ||
    text.includes('abort') ||
    text.includes('network') ||
    text.includes('fetch failed') ||
    text.includes('econn') ||
    text.includes('etimedout') ||
    text.includes('enotfound') ||
    text.includes('eai_again') ||
    text.includes('socket') ||
    text.includes('too many requests') ||
    /http\s+(408|429|5\d{2})\b/.test(text)
  );
}

interface SmsPipelineExecutionResult extends SimulateSmsResponse {
  duplicate?: boolean;
  transientTelegramFailure?: boolean;
}

async function handleSmsPipelineForOwner(
  ownerId: string,
  sender: string,
  message: string,
  timestampRaw: string,
  source: TransactionSource,
  deviceTimeZone?: string,
  clientMessageId?: string
): Promise<SmsPipelineExecutionResult> {
  const owner = findOwnerById(getDb(), ownerId);
  if (!owner) {
    throw new Error('Owner account not found');
  }

  const cleanClientMsgId = (clientMessageId || '').trim();
  const existingTx = cleanClientMsgId
    ? owner.transactions.find((tx) => tx.clientMessageId === cleanClientMsgId)
    : undefined;

  // Idempotency: if a retry arrives for an already Sent/Ignored SMS, skip Telegram delivery
  if (existingTx && (existingTx.status === 'Sent' || existingTx.status === 'Ignored')) {
    return {
      transaction: existingTx,
      duplicate: true,
      transientTelegramFailure: false,
      pipeline: {
        whitelisted: existingTx.status === 'Sent',
        creditApproved: existingTx.status === 'Sent',
        balanceMasked: existingTx.balanceMasked,
        extractedAmount: existingTx.amountFormatted,
        extractedSender: existingTx.customerSender,
        extractedRef: existingTx.referenceId,
        telegramAttempted: existingTx.status === 'Sent',
        telegramSuccess: existingTx.status === 'Sent',
      },
    };
  }

  const parsed = processIncomingSms(sender, message, {
    bankWhitelist: owner.settings.bankWhitelist,
    hideAccountBalance: owner.settings.hideAccountBalance,
    ignoreDebitsAndOtps: owner.settings.ignoreDebitsAndOtps,
  });

  const parsedDate =
    timestampRaw && !Number.isNaN(Date.parse(timestampRaw))
      ? timestampRaw.trim()
      : new Date().toISOString();

  const activeSalespeople = decryptSalespersonList(owner).filter((s) => s.isOnDuty);
  const id = existingTx ? existingTx.id : `tx_${crypto.randomBytes(6).toString('hex')}`;

  const tempTx: TransactionLog = {
    id,
    ...(cleanClientMsgId ? { clientMessageId: cleanClientMsgId } : {}),
    bankSenderId: parsed.bankSenderId,
    bankName: parsed.bankName,
    amount: parsed.amount,
    amountFormatted: parsed.amountFormatted,
    customerSender: parsed.customerSender,
    referenceId: parsed.referenceId,
    rawMessage: isOtpOrVerificationMessage(message)
      ? '[OTP / Verification code blocked and redacted]'
      : message.trim(),
    sanitizedMessage: parsed.sanitizedMessage,
    balanceMasked: parsed.balanceMasked,
    status: 'Ignored',
    statusReason: '',
    assignedSalespersonId:
      activeSalespeople.length > 0 ? activeSalespeople.map((s) => s.id).join(', ') : null,
    assignedSalespersonName:
      activeSalespeople.length > 0 ? activeSalespeople.map((s) => s.name).join(', ') : null,
    assignedTelegramChatId:
      activeSalespeople.length > 0
        ? activeSalespeople.map((s) => s.telegramChatId).join(', ')
        : null,
    deliveryTargets: [],
    source,
    timestamp: parsedDate,
    createdAt: new Date().toISOString(),
  };

  let telegramAttempted = false;
  let telegramSuccess = false;
  let transientTelegramFailure = false;

  if (!parsed.whitelisted || !parsed.creditApproved) {
    tempTx.status = 'Ignored';
    tempTx.statusReason = parsed.filterReason;
    tempTx.assignedSalespersonId = null;
    tempTx.assignedSalespersonName = null;
    tempTx.assignedTelegramChatId = null;
  } else {
    const dbSnapshot = getDb();
    const sharedTelegram = getSharedTelegramConfig(dbSnapshot);
    const ownerProfile = decryptOwnerProfile(owner);
    const htmlReceipt = formatTelegramReceipt(tempTx, ownerProfile?.shopName, deviceTimeZone);
    const delivery = await deliverToActiveSalespeople(
      sharedTelegram.telegramBotToken,
      activeSalespeople,
      htmlReceipt
    );
    tempTx.status = delivery.status;
    tempTx.statusReason = delivery.statusReason;
    tempTx.deliveryTargets = delivery.deliveryTargets;
    telegramAttempted = delivery.telegramAttempted;
    telegramSuccess = delivery.telegramSuccess;
    if (
      delivery.status === 'Failed' &&
      delivery.telegramAttempted &&
      delivery.deliveryTargets.length > 0 &&
      delivery.deliveryTargets.every((t) => !t.ok && isTransientTelegramError(t.error))
    ) {
      transientTelegramFailure = true;
    }
  }

  updateDb((draft) => {
    const targetOwner = findOwnerById(draft, ownerId);
    if (!targetOwner) return;
    if (cleanClientMsgId) {
      const existingIdx = targetOwner.transactions.findIndex(
        (tx) => tx.clientMessageId === cleanClientMsgId
      );
      if (existingIdx >= 0) {
        targetOwner.transactions[existingIdx] = tempTx;
        return;
      }
    }
    targetOwner.transactions.unshift(tempTx);
    if (targetOwner.transactions.length > 250) {
      targetOwner.transactions = targetOwner.transactions.slice(0, 250);
    }
  });

  return {
    transaction: tempTx,
    transientTelegramFailure,
    pipeline: {
      whitelisted: parsed.whitelisted,
      creditApproved: parsed.creditApproved,
      balanceMasked: parsed.balanceMasked,
      extractedAmount: parsed.amountFormatted,
      extractedSender: parsed.customerSender,
      extractedRef: parsed.referenceId,
      telegramAttempted,
      telegramSuccess,
    },
  };
}

function parseWebhookPayload(
  rawBody: unknown,
  contentType: string | undefined
): Record<string, unknown> {
  if (rawBody && typeof rawBody === 'object' && !Buffer.isBuffer(rawBody)) {
    return rawBody as Record<string, unknown>;
  }
  const text = typeof rawBody === 'string' ? rawBody.trim() : '';
  if (!text) return {};

  if (
    contentType?.includes('application/x-www-form-urlencoded') ||
    (!text.startsWith('{') && text.includes('='))
  ) {
    const params = new URLSearchParams(text);
    const out: Record<string, unknown> = {};
    for (const [k, v] of params.entries()) {
      out[k] = v;
    }
    return out;
  }

  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === 'object') return parsed as Record<string, unknown>;
  } catch {
    try {
      const normalized = text
        .replace(/\r\n/g, '\\n')
        .replace(/\n/g, '\\n')
        .replace(/\r/g, '\\n')
        .replace(/\t/g, '\\t');
      const parsed = JSON.parse(normalized);
      if (parsed && typeof parsed === 'object') return parsed as Record<string, unknown>;
    } catch {
      const senderMatch = text.match(/"(?:sender|from|phone)"\s*:\s*"([^"]*)"/i);
      const messageMatch = text.match(
        /"(?:message|body|text|sms|msg)"\s*:\s*"([\s\S]*?)"\s*(?:,|\})/i
      );
      if (senderMatch || messageMatch) {
        return {
          sender: senderMatch?.[1] ?? '',
          message: messageMatch?.[1] ?? '',
        };
      }
    }
  }

  return {};
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);

  app.use('/api/webhook/sms', express.text({ type: '*/*', limit: '100kb' }));
  app.use(express.json({ limit: '100kb' }));
  app.use(express.urlencoded({ extended: false, limit: '100kb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  // Block web browser access to app APIs; allow only the ShopPay Verifier Android app
  // (health check, owner-key-protected SMS webhook, and public Android Studio ZIP template stay reachable).
  app.use('/api', (req: Request, res: Response, next: NextFunction) => {
    if (
      req.path === '/health' ||
      req.path === '/webhook/sms' ||
      req.path === '/android-project.zip'
    ) {
      next();
      return;
    }
    const clientHeader = safeString(req.header('x-shoppay-client'), 40).toLowerCase();
    if (clientHeader !== 'android') {
      res.status(403).json({
        error: 'Browser access is disabled. Please use the ShopPay Verifier Android app.',
      });
      return;
    }
    next();
  });

  // ---------------------------------------------------------------------------
  // 1. Owner Authentication & Encrypted Google Sheet Registration
  // ---------------------------------------------------------------------------
  app.post('/api/auth/register', async (req: Request, res: Response) => {
    const email = safeString(req.body?.email, 160).toLowerCase();
    const phoneNumber = safeString(req.body?.phoneNumber, 40);
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const shopName = safeString(req.body?.shopName, 120);

    if (!isValidEmail(email)) {
      res.status(400).json({ error: 'Enter a valid email address.' });
      return;
    }
    if (!isValidPhone(phoneNumber)) {
      res.status(400).json({ error: 'Enter a valid phone number (7-18 digits).' });
      return;
    }
    if (!shopName || shopName.length < 2) {
      res.status(400).json({ error: 'Shop name is required.' });
      return;
    }
    if (password.length < 8 || password.length > 128) {
      res.status(400).json({ error: 'Password must be between 8 and 128 characters.' });
      return;
    }

    const emailHash = hashEmailLookup(email);
    const db = getDb();
    if (findOwnerByEmailHash(db, emailHash)) {
      res.status(409).json({ error: 'An account with this email is already registered.' });
      return;
    }

    const userId = `usr_${crypto.randomBytes(8).toString('hex')}`;
    const nowIso = new Date().toISOString();
    const passwordHash = hashPassword(password);
    const encryptedProfile = encryptJson<EncryptedOwnerProfilePayload>({
      email,
      phoneNumber,
      shopName,
    });

    const sheetSync = await registerUserInSheet({
      userId,
      emailHash,
      passwordHash,
      encryptedProfile,
      createdAt: nowIso,
    });

    if (sheetSync.rejectedBySheet) {
      res.status(409).json({ error: sheetSync.message || 'Account already exists in Google Sheet.' });
      return;
    }

    const newOwner: StoredOwnerAccount = {
      userId,
      emailHash,
      passwordHash,
      encryptedProfile,
      createdAt: nowIso,
      updatedAt: nowIso,
      settings: createDefaultOwnerSettings(),
      encryptedSalespeople: [],
      transactions: [],
    };

    updateDb((draft) => {
      draft.owners.push(newOwner);
    });

    const token = issueSessionToken(userId);
    res.status(201).json({
      token,
      user: {
        id: userId,
        email,
        phoneNumber,
        shopName,
        createdAt: nowIso,
        updatedAt: nowIso,
      },
      sheetSync: {
        synced: sheetSync.synced,
        message: sheetSync.message,
      },
      persistentEncryptionKey: hasPersistentEncryptionKey(),
    });
  });

  app.post('/api/auth/login', async (req: Request, res: Response) => {
    const email = safeString(req.body?.email, 160).toLowerCase();
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!isValidEmail(email) || !password) {
      res.status(400).json({ error: 'Email and password are required.' });
      return;
    }

    const emailHash = hashEmailLookup(email);
    const db = getDb();
    let owner = findOwnerByEmailHash(db, emailHash);
    let sheetSyncMessage: string | undefined;
    let sheetSynced = false;

    if (!owner) {
      // Pull encrypted owner record from Google Sheet if not cached locally
      const sheetLookup = await getUserByEmailHashFromSheet(emailHash);
      if (sheetLookup.found && sheetLookup.user) {
        const sheetUser = sheetLookup.user;
        if (!verifyPassword(password, sheetUser.passwordHash)) {
          res.status(401).json({ error: 'Invalid email or password.' });
          return;
        }
        const decryptedProfile = decryptJson<EncryptedOwnerProfilePayload>(
          sheetUser.encryptedProfile
        );
        if (!decryptedProfile) {
          res.status(500).json({
            error:
              'Unable to decrypt user profile from Google Sheet. Check that APP_ENCRYPTION_KEY matches the key used at registration.',
          });
          return;
        }

        const [sheetSalespeopleRes, sheetWhitelistRes] = await Promise.all([
          listSalespeopleFromSheet(sheetUser.userId),
          getBankWhitelistFromSheet(sheetUser.userId),
        ]);
        const restoredSalespeople = sheetSalespeopleRes.ok
          ? sheetSalespeopleRes.salespeople
              .filter((sp) => decryptJson<EncryptedSalespersonPayload>(sp.encryptedInfo) !== null)
              .map((sp) => ({
                id: sp.salespersonId,
                encryptedInfo: sp.encryptedInfo,
                isOnDuty: sp.isOnDuty,
                createdAt: sp.createdAt,
                updatedAt: sp.updatedAt,
              }))
          : [];

        const restoredSettings = createDefaultOwnerSettings();
        if (sheetWhitelistRes.ok && sheetWhitelistRes.encryptedWhitelist) {
          const decodedWhitelist = decryptJson<{ bankWhitelist?: unknown }>(
            sheetWhitelistRes.encryptedWhitelist
          );
          if (decodedWhitelist && Array.isArray(decodedWhitelist.bankWhitelist)) {
            restoredSettings.bankWhitelist = decodedWhitelist.bankWhitelist
              .map((item) => safeString(item, 40))
              .filter(Boolean);
          }
        }

        const restoredOwner: StoredOwnerAccount = {
          userId: sheetUser.userId,
          emailHash: sheetUser.emailHash,
          passwordHash: sheetUser.passwordHash,
          encryptedProfile: sheetUser.encryptedProfile,
          createdAt: sheetUser.createdAt,
          updatedAt: sheetUser.updatedAt,
          settings: restoredSettings,
          encryptedSalespeople: restoredSalespeople,
          transactions: [],
        };

        updateDb((draft) => {
          draft.owners.push(restoredOwner);
        });
        owner = restoredOwner;
        sheetSynced = true;
        sheetSyncMessage = 'Loaded encrypted account from Google Sheet';
      } else {
        res.status(401).json({ error: 'Invalid email or password.' });
        return;
      }
    } else {
      if (!verifyPassword(password, owner.passwordHash)) {
        res.status(401).json({ error: 'Invalid email or password.' });
        return;
      }
      const [staffOk, whitelistOk] = await Promise.all([
        refreshOwnerSalespeopleFromSheet(owner.userId),
        refreshOwnerWhitelistFromSheet(owner.userId),
      ]);
      if (staffOk || whitelistOk) {
        owner = findOwnerById(getDb(), owner.userId) || owner;
        sheetSynced = true;
        sheetSyncMessage = 'Synced latest data from Google Sheet';
      }
    }

    const profile = decryptOwnerProfile(owner);
    if (!profile) {
      res.status(500).json({
        error: 'Unable to decrypt account profile. Verify APP_ENCRYPTION_KEY configuration.',
      });
      return;
    }

    const token = issueSessionToken(owner.userId);
    res.json({
      token,
      user: profile,
      sheetSync: {
        synced: sheetSynced,
        message: sheetSyncMessage,
      },
      persistentEncryptionKey: hasPersistentEncryptionKey(),
    });
  });

  app.get('/api/auth/me', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const owner = findOwnerById(getDb(), req.authUserId!);
    if (!owner) {
      res.status(404).json({ error: 'Account not found' });
      return;
    }
    const profile = decryptOwnerProfile(owner);
    if (!profile) {
      res.status(500).json({ error: 'Failed to decrypt account profile' });
      return;
    }
    res.json({
      user: profile,
      persistentEncryptionKey: hasPersistentEncryptionKey(),
    });
  });

  app.put('/api/auth/profile', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const ownerId = req.authUserId!;
    const db = getDb();
    const existing = findOwnerById(db, ownerId);
    if (!existing) {
      res.status(404).json({ error: 'Account not found' });
      return;
    }

    const currentProfile = decryptOwnerProfile(existing);
    if (!currentProfile) {
      res.status(500).json({ error: 'Unable to decrypt existing profile' });
      return;
    }

    const email =
      req.body?.email !== undefined
        ? safeString(req.body.email, 160).toLowerCase()
        : currentProfile.email;
    const phoneNumber =
      req.body?.phoneNumber !== undefined
        ? safeString(req.body.phoneNumber, 40)
        : currentProfile.phoneNumber;
    const shopName =
      req.body?.shopName !== undefined
        ? safeString(req.body.shopName, 120)
        : currentProfile.shopName;
    const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';
    const currentPassword =
      typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';

    if (!isValidEmail(email)) {
      res.status(400).json({ error: 'Enter a valid email address.' });
      return;
    }
    if (!isValidPhone(phoneNumber)) {
      res.status(400).json({ error: 'Enter a valid phone number (7-18 digits).' });
      return;
    }
    if (!shopName || shopName.length < 2) {
      res.status(400).json({ error: 'Shop name is required.' });
      return;
    }

    let nextPasswordHash: string | undefined;
    if (newPassword) {
      if (!verifyPassword(currentPassword, existing.passwordHash)) {
        res.status(403).json({ error: 'Current password is incorrect.' });
        return;
      }
      if (newPassword.length < 8 || newPassword.length > 128) {
        res.status(400).json({ error: 'New password must be between 8 and 128 characters.' });
        return;
      }
      nextPasswordHash = hashPassword(newPassword);
    }

    const nextEmailHash = hashEmailLookup(email);
    const collidingOwner = db.owners.find(
      (o) => o.emailHash === nextEmailHash && o.userId !== ownerId
    );
    if (collidingOwner) {
      res.status(409).json({ error: 'Another account already uses this email address.' });
      return;
    }

    const nowIso = new Date().toISOString();
    const nextEncryptedProfile = encryptJson<EncryptedOwnerProfilePayload>({
      email,
      phoneNumber,
      shopName,
    });

    const sheetSync = await updateUserInSheet({
      userId: ownerId,
      emailHash: nextEmailHash,
      passwordHash: nextPasswordHash || existing.passwordHash,
      encryptedProfile: nextEncryptedProfile,
      updatedAt: nowIso,
    });

    if (sheetSync.rejectedBySheet) {
      res.status(409).json({ error: sheetSync.message || 'Update rejected by Google Sheet' });
      return;
    }

    updateDb((draft) => {
      const target = findOwnerById(draft, ownerId);
      if (!target) return;
      target.emailHash = nextEmailHash;
      if (nextPasswordHash) {
        target.passwordHash = nextPasswordHash;
      }
      target.encryptedProfile = nextEncryptedProfile;
      target.updatedAt = nowIso;
    });

    res.json({
      user: {
        id: ownerId,
        email,
        phoneNumber,
        shopName,
        createdAt: existing.createdAt,
        updatedAt: nowIso,
      },
      sheetSync: {
        synced: sheetSync.synced,
        message: sheetSync.message,
      },
    });
  });

  app.delete('/api/auth/profile', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const ownerId = req.authUserId!;
    const owner = findOwnerById(getDb(), ownerId);
    if (!owner) {
      res.status(404).json({ error: 'Account not found' });
      return;
    }

    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!verifyPassword(password, owner.passwordHash)) {
      res.status(403).json({ error: 'Password confirmation is required to delete your account.' });
      return;
    }

    const sheetSync = await deleteUserInSheet(ownerId);

    updateDb((draft) => {
      draft.owners = draft.owners.filter((o) => o.userId !== ownerId);
    });

    res.json({
      ok: true,
      sheetSync: {
        synced: sheetSync.synced,
        message: sheetSync.message,
      },
    });
  });

  app.get('/api/apps-script-code', requireAuth, (_req: AuthenticatedRequest, res: Response) => {
    const codePath = path.resolve(process.cwd(), 'google-apps-script', 'Code.gs');
    if (!fs.existsSync(codePath)) {
      res.status(404).json({ error: 'Code.gs template not found' });
      return;
    }
    const code = fs.readFileSync(codePath, 'utf-8');
    res.json({ code });
  });

  app.get('/api/android-project.zip', (_req: Request, res: Response) => {
    const projectDir = path.resolve(process.cwd(), 'android-studio-app');
    if (!fs.existsSync(projectDir)) {
      res.status(404).json({ error: 'Android Studio project template not found' });
      return;
    }

    const configuredEnvUrl = safeString(process.env.APP_URL, 300).replace(/\/+$/, '');
    const appOrigin = configuredEnvUrl.startsWith('https://')
      ? configuredEnvUrl
      : 'https://shoppayverifier.ai.studio';

    const entries: ZipEntryInput[] = [];
    const walk = (dir: string, relBase: string) => {
      const items = fs.readdirSync(dir, { withFileTypes: true });
      for (const item of items) {
        if (item.name === '.gradle' || item.name === 'build' || item.name === '.idea') continue;
        const absPath = path.join(dir, item.name);
        const zipRelPath = `${relBase}/${item.name}`;
        if (item.isDirectory()) {
          walk(absPath, zipRelPath);
        } else if (item.isFile()) {
          let content: Buffer | string = fs.readFileSync(absPath);
          if (item.name === 'BridgeConfig.kt') {
            content = content
              .toString('utf8')
              .replace(
                /const val DEFAULT_APP_URL = "[^"]*"/,
                `const val DEFAULT_APP_URL = "${appOrigin}"`
              );
          }
          entries.push({ name: zipRelPath, content });
        }
      }
    };

    walk(projectDir, 'ShopPayVerifier-Android');
    const zipBuffer = buildZipBuffer(entries);

    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', 'attachment; filename="ShopPayVerifier-Android.zip"');
    res.setHeader('Content-Length', String(zipBuffer.length));
    res.send(zipBuffer);
  });

  // ---------------------------------------------------------------------------
  // 2. Incoming Android SMS Forwarder Webhook (routed by owner's unique x-api-key)
  // ---------------------------------------------------------------------------
  app.post('/api/webhook/sms', async (req: Request, res: Response) => {
    const db = getDb();
    const bearerHeader = safeString(req.header('authorization'), 300);
    const bearerToken = bearerHeader.toLowerCase().startsWith('bearer ')
      ? bearerHeader.slice(7).trim()
      : '';
    const apiKeyHeader = safeString(req.header('x-api-key'), 256) || bearerToken;

    const owner = findOwnerByWebhookKey(db, apiKeyHeader);
    if (!owner) {
      res.status(401).json({ error: 'Invalid or missing x-api-key header' });
      return;
    }

    const body = parseWebhookPayload(req.body, req.header('content-type'));
    const sender = safeString(
      body.sender ?? body.from ?? body.phone ?? body.address ?? req.query.sender ?? req.query.from,
      100
    );
    const message = safeString(
      body.message ?? body.body ?? body.text ?? body.sms ?? body.msg ?? req.query.message,
      2000
    );
    const timestamp = safeString(
      body.timestamp ?? body.time ?? body.date ?? req.query.timestamp,
      100
    );

    if (!sender || !message) {
      res.status(400).json({ error: 'Both "sender" and "message" strings are required' });
      return;
    }

    const deviceTimeZone = safeString(
      req.header('x-device-timezone') ?? body.deviceTimezone,
      80
    );
    const clientMessageId = safeString(
      body.clientMessageId ?? body.client_message_id ?? body.id,
      120
    );

    const result = await handleSmsPipelineForOwner(
      owner.userId,
      sender,
      message,
      timestamp,
      'Webhook',
      deviceTimeZone,
      clientMessageId
    );
    if (result.transientTelegramFailure) {
      res.status(503).json({
        ...result,
        error: 'Temporary Telegram delivery failure — please retry',
      });
      return;
    }
    res.status(200).json(result);
  });

  // ---------------------------------------------------------------------------
  // 3. Dashboard SMS Simulator endpoint (Owner-authenticated)
  // ---------------------------------------------------------------------------
  app.post('/api/test-sms', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const sender = safeString(req.body?.sender, 100);
    const message = safeString(req.body?.message, 2000);
    const timestamp = safeString(req.body?.timestamp, 100);

    if (!sender || !message) {
      res.status(400).json({ error: 'Both "sender" and "message" are required' });
      return;
    }

    const result = await handleSmsPipelineForOwner(
      req.authUserId!,
      sender,
      message,
      timestamp,
      'Simulator',
      safeString(req.header('x-device-timezone'), 80)
    );
    res.status(200).json(result);
  });

  // ---------------------------------------------------------------------------
  // 4. Transactions list + summary + multi-recipient resend (Owner-scoped)
  // ---------------------------------------------------------------------------
  app.get('/api/transactions', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const owner = findOwnerById(getDb(), req.authUserId!);
    if (!owner) {
      res.status(404).json({ error: 'Account not found' });
      return;
    }
    res.json({
      transactions: owner.transactions,
      summary: computeSummary(owner, safeString(req.header('x-device-timezone'), 80)),
    });
  });

  app.post(
    '/api/transactions/:id/resend',
    requireAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const ownerId = req.authUserId!;
      const txId = safeString(req.params.id, 64);
      const owner = findOwnerById(getDb(), ownerId);
      if (!owner) {
        res.status(404).json({ error: 'Account not found' });
        return;
      }

      const tx = owner.transactions.find((item) => item.id === txId);
      if (!tx) {
        res.status(404).json({ error: 'Transaction not found' });
        return;
      }

      const activeSalespeople = decryptSalespersonList(owner).filter((s) => s.isOnDuty);
      if (activeSalespeople.length === 0) {
        res.status(400).json({ error: 'No salesperson is currently assigned On Duty' });
        return;
      }

      const dbSnapshot = getDb();
      const sharedTelegram = getSharedTelegramConfig(dbSnapshot);
      if (!sharedTelegram.telegramBotToken) {
        res
          .status(400)
          .json({ error: 'Telegram Bot Token is not configured in Connection & Setup' });
        return;
      }

      const ownerProfile = decryptOwnerProfile(owner);
      const htmlReceipt = formatTelegramReceipt(
        tx,
        ownerProfile?.shopName,
        safeString(req.header('x-device-timezone'), 80)
      );
      const delivery = await deliverToActiveSalespeople(
        sharedTelegram.telegramBotToken,
        activeSalespeople,
        htmlReceipt
      );

      let updatedTx: TransactionLog | null = null;
      updateDb((draft) => {
        const targetOwner = findOwnerById(draft, ownerId);
        if (!targetOwner) return;
        const target = targetOwner.transactions.find((item) => item.id === txId);
        if (target) {
          target.assignedSalespersonId = activeSalespeople.map((s) => s.id).join(', ');
          target.assignedSalespersonName = activeSalespeople.map((s) => s.name).join(', ');
          target.assignedTelegramChatId = activeSalespeople.map((s) => s.telegramChatId).join(', ');
          target.deliveryTargets = delivery.deliveryTargets;
          target.status = delivery.status;
          target.statusReason = delivery.statusReason;
          updatedTx = target;
        }
      });

      if (delivery.status === 'Failed') {
        res.status(502).json({ error: delivery.statusReason, transaction: updatedTx });
        return;
      }

      res.json({ transaction: updatedTx });
    }
  );

  // ---------------------------------------------------------------------------
  // 5. Salespeople CRUD + Multi-Recipient Sync (Encrypted & Synced to Google Sheet)
  // ---------------------------------------------------------------------------
  app.get('/api/salespeople', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const ownerId = req.authUserId!;
    await refreshOwnerSalespeopleFromSheet(ownerId);
    const owner = findOwnerById(getDb(), ownerId);
    if (!owner) {
      res.status(404).json({ error: 'Account not found' });
      return;
    }
    res.json({ salespeople: decryptSalespersonList(owner) });
  });

  app.put('/api/salespeople/sync', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const ownerId = req.authUserId!;
    const incoming = req.body?.salespeople;
    if (!Array.isArray(incoming)) {
      res.status(400).json({ error: '"salespeople" array is required' });
      return;
    }

    if (incoming.length > 100) {
      res.status(400).json({ error: 'Maximum 100 salespeople allowed' });
      return;
    }

    const sanitized: Salesperson[] = [];
    for (const rawItem of incoming) {
      if (!rawItem || typeof rawItem !== 'object') continue;
      const item = rawItem as Record<string, unknown>;
      const name = safeString(item.name, 80);
      const phoneNote = safeString(item.phoneNote, 120);
      const telegramChatId = safeString(item.telegramChatId, 40);
      const id = safeString(item.id, 64) || `sp_${crypto.randomBytes(5).toString('hex')}`;
      const createdAtRaw = safeString(item.createdAt, 64);
      const createdAt =
        createdAtRaw && !Number.isNaN(Date.parse(createdAtRaw))
          ? createdAtRaw
          : new Date().toISOString();

      if (!name || !/^-?\d{5,20}$/.test(telegramChatId)) {
        res.status(400).json({
          error: 'Each salesperson must have a valid name and numeric Telegram Chat ID',
        });
        return;
      }

      sanitized.push({
        id,
        name,
        phoneNote,
        telegramChatId,
        isOnDuty: Boolean(item.isOnDuty),
        createdAt,
      });
    }

    const nowIso = new Date().toISOString();
    const encryptedRecords = sanitized.map((sp) => encryptSalespersonRecord(sp, nowIso));

    updateDb((draft) => {
      const targetOwner = findOwnerById(draft, ownerId);
      if (!targetOwner) return;
      targetOwner.encryptedSalespeople = encryptedRecords;
    });

    const sheetSync = await syncSalespeopleInSheet(
      ownerId,
      encryptedRecords.map((rec) => ({
        salespersonId: rec.id,
        ownerUserId: ownerId,
        encryptedInfo: rec.encryptedInfo,
        isOnDuty: rec.isOnDuty,
        createdAt: rec.createdAt,
        updatedAt: rec.updatedAt,
      }))
    );

    res.json({
      salespeople: sanitized,
      sheetSync: {
        synced: sheetSync.synced,
        message: sheetSync.message,
      },
    });
  });

  app.post('/api/salespeople', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const ownerId = req.authUserId!;
    const name = safeString(req.body?.name, 80);
    const phoneNote = safeString(req.body?.phoneNote, 120);
    const telegramChatId = safeString(req.body?.telegramChatId, 40);
    const isOnDuty = Boolean(req.body?.isOnDuty);

    if (!name || !telegramChatId) {
      res.status(400).json({ error: 'Name and Telegram Chat ID are required' });
      return;
    }

    if (!/^-?\d{5,20}$/.test(telegramChatId)) {
      res.status(400).json({ error: 'Telegram Chat ID must be a numeric ID' });
      return;
    }

    const nowIso = new Date().toISOString();
    const newPerson: Salesperson = {
      id: `sp_${crypto.randomBytes(5).toString('hex')}`,
      name,
      phoneNote,
      telegramChatId,
      isOnDuty,
      createdAt: nowIso,
    };

    const encryptedRec = encryptSalespersonRecord(newPerson, nowIso);
    updateDb((draft) => {
      const targetOwner = findOwnerById(draft, ownerId);
      if (!targetOwner) return;
      targetOwner.encryptedSalespeople.push(encryptedRec);
    });

    const sheetSync = await upsertSalespersonInSheet({
      salespersonId: encryptedRec.id,
      ownerUserId: ownerId,
      encryptedInfo: encryptedRec.encryptedInfo,
      isOnDuty: encryptedRec.isOnDuty,
      createdAt: encryptedRec.createdAt,
      updatedAt: encryptedRec.updatedAt,
    });

    res.status(201).json({
      salesperson: newPerson,
      sheetSync: {
        synced: sheetSync.synced,
        message: sheetSync.message,
      },
    });
  });

  app.put('/api/salespeople/:id', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const ownerId = req.authUserId!;
    const id = safeString(req.params.id, 64);
    const owner = findOwnerById(getDb(), ownerId);
    if (!owner) {
      res.status(404).json({ error: 'Account not found' });
      return;
    }

    const currentList = decryptSalespersonList(owner);
    const existing = currentList.find((s) => s.id === id);
    if (!existing) {
      res.status(404).json({ error: 'Salesperson not found' });
      return;
    }

    const name = req.body?.name !== undefined ? safeString(req.body.name, 80) : existing.name;
    const phoneNote =
      req.body?.phoneNote !== undefined ? safeString(req.body.phoneNote, 120) : existing.phoneNote;
    const telegramChatId =
      req.body?.telegramChatId !== undefined
        ? safeString(req.body.telegramChatId, 40)
        : existing.telegramChatId;
    const isOnDuty =
      req.body?.isOnDuty !== undefined ? Boolean(req.body.isOnDuty) : existing.isOnDuty;

    if (!name || !telegramChatId) {
      res.status(400).json({ error: 'Name and Telegram Chat ID cannot be empty' });
      return;
    }

    if (!/^-?\d{5,20}$/.test(telegramChatId)) {
      res.status(400).json({ error: 'Telegram Chat ID must be a numeric ID' });
      return;
    }

    const nowIso = new Date().toISOString();
    const updatedPerson: Salesperson = {
      ...existing,
      name,
      phoneNote,
      telegramChatId,
      isOnDuty,
    };
    const encryptedRec = encryptSalespersonRecord(updatedPerson, nowIso);

    updateDb((draft) => {
      const targetOwner = findOwnerById(draft, ownerId);
      if (!targetOwner) return;
      const idx = targetOwner.encryptedSalespeople.findIndex((s) => s.id === id);
      if (idx >= 0) {
        targetOwner.encryptedSalespeople[idx] = encryptedRec;
      }
    });

    const sheetSync = await upsertSalespersonInSheet({
      salespersonId: encryptedRec.id,
      ownerUserId: ownerId,
      encryptedInfo: encryptedRec.encryptedInfo,
      isOnDuty: encryptedRec.isOnDuty,
      createdAt: encryptedRec.createdAt,
      updatedAt: encryptedRec.updatedAt,
    });

    res.json({
      salesperson: updatedPerson,
      sheetSync: {
        synced: sheetSync.synced,
        message: sheetSync.message,
      },
    });
  });

  app.delete(
    '/api/salespeople/:id',
    requireAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const ownerId = req.authUserId!;
      const id = safeString(req.params.id, 64);
      const owner = findOwnerById(getDb(), ownerId);
      if (!owner) {
        res.status(404).json({ error: 'Account not found' });
        return;
      }

      const exists = owner.encryptedSalespeople.some((s) => s.id === id);
      if (!exists) {
        res.status(404).json({ error: 'Salesperson not found' });
        return;
      }

      updateDb((draft) => {
        const targetOwner = findOwnerById(draft, ownerId);
        if (!targetOwner) return;
        targetOwner.encryptedSalespeople = targetOwner.encryptedSalespeople.filter(
          (s) => s.id !== id
        );
      });

      const sheetSync = await deleteSalespersonInSheet(id, ownerId);
      res.json({
        ok: true,
        sheetSync: {
          synced: sheetSync.synced,
          message: sheetSync.message,
        },
      });
    }
  );

  // ---------------------------------------------------------------------------
  // 6. Settings CRUD & Shared Telegram Bot test (Owner-scoped rules + shared bot)
  // ---------------------------------------------------------------------------
  app.get('/api/settings', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const ownerId = req.authUserId!;
    await refreshOwnerWhitelistFromSheet(ownerId);
    const db = getDb();
    const owner = findOwnerById(db, ownerId);
    if (!owner) {
      res.status(404).json({ error: 'Account not found' });
      return;
    }
    res.json({ settings: toPublicSettings(owner.settings, db) });
  });

  app.put('/api/settings', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const ownerId = req.authUserId!;
    const body = req.body || {};

    if (body.telegramBotToken !== undefined) {
      const currentShared = getSharedTelegramConfig(getDb());
      if (currentShared.lockedByEnv) {
        res.status(403).json({
          error: 'Telegram Bot Token is managed via server environment secrets (TELEGRAM_BOT_TOKEN).',
        });
        return;
      }
      const tokenStr = safeString(body.telegramBotToken, 120);
      if (tokenStr && !isValidBotTokenFormat(tokenStr)) {
        res.status(400).json({
          error:
            'Invalid Telegram Bot Token format. Expected digits:alphanumeric token from @BotFather.',
        });
        return;
      }
    }

    let updatedSettings = createDefaultOwnerSettings();
    let whitelistUpdated = false;
    const updatedDb = updateDb((draft) => {
      const owner = findOwnerById(draft, ownerId);
      if (!owner) return;

      if (Array.isArray(body.bankWhitelist)) {
        const cleaned = body.bankWhitelist
          .map((item: unknown) => safeString(item, 40))
          .filter(Boolean);
        owner.settings.bankWhitelist = Array.from(new Set(cleaned));
        whitelistUpdated = true;
      }

      if (typeof body.hideAccountBalance === 'boolean') {
        owner.settings.hideAccountBalance = body.hideAccountBalance;
      }

      if (typeof body.ignoreDebitsAndOtps === 'boolean') {
        owner.settings.ignoreDebitsAndOtps = body.ignoreDebitsAndOtps;
      }

      if (body.telegramBotToken !== undefined) {
        const tokenStr = safeString(body.telegramBotToken, 120);
        draft.sharedTelegram.telegramBotToken = tokenStr;
        if (!tokenStr) {
          draft.sharedTelegram.botUsername = null;
        }
      }

      updatedSettings = owner.settings;
    });

    let sheetSync: { synced: boolean; message?: string } | undefined;
    if (whitelistUpdated) {
      const encryptedWhitelist = encryptJson({ bankWhitelist: updatedSettings.bankWhitelist });
      const outcome = await syncBankWhitelistInSheet(
        ownerId,
        encryptedWhitelist,
        new Date().toISOString()
      );
      sheetSync = {
        synced: outcome.synced,
        message: outcome.message,
      };
    }

    res.json({
      settings: toPublicSettings(updatedSettings, updatedDb),
      sheetSync,
    });
  });

  app.post(
    '/api/settings/regenerate-key',
    requireAuth,
    (req: AuthenticatedRequest, res: Response) => {
      const ownerId = req.authUserId!;
      let updatedSettings = createDefaultOwnerSettings();
      const updatedDb = updateDb((draft) => {
        const owner = findOwnerById(draft, ownerId);
        if (!owner) return;
        owner.settings.webhookApiKey = createNewApiKey();
        updatedSettings = owner.settings;
      });
      res.json({ settings: toPublicSettings(updatedSettings, updatedDb) });
    }
  );

  app.post(
    '/api/settings/test-telegram',
    requireAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const ownerId = req.authUserId!;
      const db = getDb();
      const owner = findOwnerById(db, ownerId);
      if (!owner) {
        res.status(404).json({ error: 'Account not found' });
        return;
      }

      const shared = getSharedTelegramConfig(db);
      const candidateToken = safeString(req.body?.telegramBotToken, 120);
      if (candidateToken && shared.lockedByEnv) {
        res.status(403).json({
          error: 'Telegram Bot Token is managed via server environment secrets (TELEGRAM_BOT_TOKEN).',
        });
        return;
      }

      const tokenToTest = candidateToken || shared.telegramBotToken;
      const sendTestPing = Boolean(req.body?.sendTestPing);

      const botCheck = await testTelegramBotToken(tokenToTest);
      if (!botCheck.ok) {
        res.status(400).json({ ok: false, error: botCheck.error });
        return;
      }

      const updatedDb = updateDb((draft) => {
        if (candidateToken && !shared.lockedByEnv) {
          draft.sharedTelegram.telegramBotToken = candidateToken;
        }
        draft.sharedTelegram.botUsername = botCheck.username || null;
      });

      const refreshedOwner = findOwnerById(updatedDb, ownerId)!;
      let pingSent = false;
      let pingError: string | undefined;
      const activeSalespeople = deduplicateRecipients(
        decryptSalespersonList(refreshedOwner).filter((s) => s.isOnDuty)
      );

      if (sendTestPing && activeSalespeople.length > 0) {
        const pingResults = await Promise.all(
          activeSalespeople.map(async (sp) => ({
            name: sp.name,
            ...(await sendTestConnectionMessage(tokenToTest, sp.telegramChatId, sp.name)),
          }))
        );
        const okCount = pingResults.filter((r) => r.ok).length;
        const failedList = pingResults.filter((r) => !r.ok);
        pingSent = okCount > 0;
        if (failedList.length > 0) {
          pingError = failedList.map((f) => `${f.name}: ${f.error || 'Failed'}`).join('; ');
        }
      }

      res.json({
        ok: true,
        username: botCheck.username,
        firstName: botCheck.firstName,
        pingSent,
        pingError,
        pingRecipientCount: activeSalespeople.length,
        settings: toPublicSettings(refreshedOwner.settings, updatedDb),
      });
    }
  );

  // Vite / Static middleware
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('/{*path}', (_req: Request, res: Response) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found. Run npm run build.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`ShopPay Verifier running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});

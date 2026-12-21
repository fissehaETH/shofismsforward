import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  AppSettingsPublic,
  DashboardSummary,
  Salesperson,
  TransactionLog,
  UserProfile,
} from '../src/types.ts';
import { getAppsScriptUrl } from './appsScriptClient.ts';
import { decryptJson, encryptJson, timingSafeMatch } from './cryptoVault.ts';

export interface StoredSettings {
  bankWhitelist: string[];
  hideAccountBalance: boolean;
  ignoreDebitsAndOtps: boolean;
  webhookApiKey: string;
  telegramBotToken?: string;
  botUsername?: string | null;
}

export interface SharedTelegramConfig {
  telegramBotToken: string;
  botUsername: string | null;
}

export interface EncryptedOwnerProfilePayload {
  email: string;
  phoneNumber: string;
  shopName: string;
}

export interface EncryptedSalespersonPayload {
  name: string;
  phoneNote: string;
  telegramChatId: string;
}

export interface StoredEncryptedSalesperson {
  id: string;
  encryptedInfo: string;
  isOnDuty: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface StoredOwnerAccount {
  userId: string;
  emailHash: string;
  passwordHash: string;
  encryptedProfile: string;
  createdAt: string;
  updatedAt: string;
  settings: StoredSettings;
  encryptedSalespeople: StoredEncryptedSalesperson[];
  transactions: TransactionLog[];
}

export interface DatabaseSchema {
  sharedTelegram: SharedTelegramConfig;
  owners: StoredOwnerAccount[];
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_FILE = path.join(DATA_DIR, 'shoppay-db.json');

function generateApiKey(): string {
  return `spv_${crypto.randomBytes(16).toString('hex')}`;
}

export function createDefaultOwnerSettings(): StoredSettings {
  return {
    bankWhitelist: [],
    hideAccountBalance: true,
    ignoreDebitsAndOtps: false,
    webhookApiKey: generateApiKey(),
  };
}

function createEmptyDatabase(): DatabaseSchema {
  return {
    sharedTelegram: {
      telegramBotToken: '',
      botUsername: null,
    },
    owners: [],
  };
}

let cachedDb: DatabaseSchema | null = null;

function persistDb(db: DatabaseSchema): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  const tmpFile = `${DB_FILE}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(db, null, 2), 'utf-8');
  fs.renameSync(tmpFile, DB_FILE);
}

export function getDb(): DatabaseSchema {
  if (cachedDb) return cachedDb;

  if (fs.existsSync(DB_FILE)) {
    try {
      const raw = fs.readFileSync(DB_FILE, 'utf-8');
      const parsed = JSON.parse(raw) as DatabaseSchema;
      if (parsed && Array.isArray(parsed.owners)) {
        if (!parsed.sharedTelegram) {
          const legacyOwnerWithToken = parsed.owners.find((o) =>
            Boolean(o.settings?.telegramBotToken?.trim())
          );
          parsed.sharedTelegram = {
            telegramBotToken: legacyOwnerWithToken?.settings?.telegramBotToken?.trim() || '',
            botUsername: legacyOwnerWithToken?.settings?.botUsername || null,
          };
        }
        for (const owner of parsed.owners) {
          if (owner.settings && typeof owner.settings.hideAccountBalance !== 'boolean') {
            owner.settings.hideAccountBalance = true;
          }
        }
        cachedDb = parsed;
        return cachedDb;
      }
    } catch {
      // Fall through to clean empty DB
    }
  }

  cachedDb = createEmptyDatabase();
  persistDb(cachedDb);
  return cachedDb;
}

export function updateDb(mutator: (db: DatabaseSchema) => void): DatabaseSchema {
  const db = getDb();
  mutator(db);
  persistDb(db);
  return db;
}

export function findOwnerById(db: DatabaseSchema, userId: string): StoredOwnerAccount | undefined {
  return db.owners.find((owner) => owner.userId === userId);
}

export function findOwnerByEmailHash(
  db: DatabaseSchema,
  emailHash: string
): StoredOwnerAccount | undefined {
  return db.owners.find((owner) => owner.emailHash === emailHash);
}

export function findOwnerByWebhookKey(
  db: DatabaseSchema,
  apiKey: string
): StoredOwnerAccount | undefined {
  if (!apiKey) return undefined;
  return db.owners.find((owner) => timingSafeMatch(apiKey, owner.settings.webhookApiKey));
}

export function decryptOwnerProfile(owner: StoredOwnerAccount): UserProfile | null {
  const decoded = decryptJson<EncryptedOwnerProfilePayload>(owner.encryptedProfile);
  if (!decoded) return null;
  return {
    id: owner.userId,
    email: decoded.email,
    phoneNumber: decoded.phoneNumber,
    shopName: decoded.shopName,
    createdAt: owner.createdAt,
    updatedAt: owner.updatedAt,
  };
}

export function encryptSalespersonRecord(
  sp: Salesperson,
  updatedAt = new Date().toISOString()
): StoredEncryptedSalesperson {
  const encryptedInfo = encryptJson<EncryptedSalespersonPayload>({
    name: sp.name,
    phoneNote: sp.phoneNote,
    telegramChatId: sp.telegramChatId,
  });
  return {
    id: sp.id,
    encryptedInfo,
    isOnDuty: sp.isOnDuty,
    createdAt: sp.createdAt,
    updatedAt,
  };
}

export function decryptSalespersonList(owner: StoredOwnerAccount): Salesperson[] {
  const out: Salesperson[] = [];
  for (const item of owner.encryptedSalespeople) {
    const payload = decryptJson<EncryptedSalespersonPayload>(item.encryptedInfo);
    if (!payload) continue;
    out.push({
      id: item.id,
      name: payload.name,
      phoneNote: payload.phoneNote,
      telegramChatId: payload.telegramChatId,
      isOnDuty: item.isOnDuty,
      createdAt: item.createdAt,
    });
  }
  return out;
}

export function maskBotToken(token: string): string {
  const trimmed = token.trim();
  if (!trimmed) return '';
  if (trimmed.length <= 12) return '••••••••••••';
  return `${trimmed.slice(0, 6)}••••••${trimmed.slice(-4)}`;
}

export function getSharedTelegramConfig(db: DatabaseSchema): {
  telegramBotToken: string;
  botUsername: string | null;
  lockedByEnv: boolean;
} {
  const envToken = process.env.TELEGRAM_BOT_TOKEN?.trim() || '';
  if (envToken) {
    return {
      telegramBotToken: envToken,
      botUsername: db.sharedTelegram?.botUsername || null,
      lockedByEnv: true,
    };
  }
  return {
    telegramBotToken: db.sharedTelegram?.telegramBotToken?.trim() || '',
    botUsername: db.sharedTelegram?.botUsername || null,
    lockedByEnv: false,
  };
}

export function toPublicSettings(
  settings: StoredSettings,
  db: DatabaseSchema
): AppSettingsPublic {
  const shared = getSharedTelegramConfig(db);
  return {
    bankWhitelist: settings.bankWhitelist,
    hideAccountBalance: settings.hideAccountBalance,
    ignoreDebitsAndOtps: settings.ignoreDebitsAndOtps,
    webhookApiKey: settings.webhookApiKey,
    hasBotToken: Boolean(shared.telegramBotToken),
    botTokenMasked: maskBotToken(shared.telegramBotToken),
    botUsername: shared.botUsername,
    botTokenLockedByEnv: shared.lockedByEnv,
    appsScriptUrl: getAppsScriptUrl(),
  };
}

function localDayKey(date: Date, timeZone?: string): string {
  const tz = (timeZone || '').trim();
  if (tz) {
    try {
      return new Intl.DateTimeFormat('en-CA', {
        timeZone: tz,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(date);
    } catch {
      // Fallback to server local date
    }
  }
  return new Intl.DateTimeFormat('en-CA', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

export function computeSummary(owner: StoredOwnerAccount, timeZone?: string): DashboardSummary {
  const todayKey = localDayKey(new Date(), timeZone);

  let totalVerifiedToday = 0;
  let verifiedCountToday = 0;
  let sentCount = 0;
  let ignoredCount = 0;
  let failedCount = 0;
  let todaySentCount = 0;
  let todayFailedCount = 0;
  let lastDeliveryAt: string | null = null;
  let lastDeliveryMs = -1;
  let lastFailureAt: string | null = null;
  let lastFailureMs = -1;
  let lastFailureReason: string | null = null;

  for (const tx of owner.transactions) {
    const rawTs = tx.timestamp || tx.createdAt;
    const txMs = Date.parse(rawTs);
    const isToday = !Number.isNaN(txMs) && localDayKey(new Date(txMs), timeZone) === todayKey;

    if (tx.status === 'Sent') {
      sentCount += 1;
      if (isToday) todaySentCount += 1;
      if (!Number.isNaN(txMs) && txMs > lastDeliveryMs) {
        lastDeliveryMs = txMs;
        lastDeliveryAt = rawTs;
      }
    } else if (tx.status === 'Ignored') {
      ignoredCount += 1;
    } else if (tx.status === 'Failed') {
      failedCount += 1;
      if (isToday) todayFailedCount += 1;
      if (!Number.isNaN(txMs) && txMs > lastFailureMs) {
        lastFailureMs = txMs;
        lastFailureAt = rawTs;
        lastFailureReason = tx.statusReason || 'Delivery failed';
      }
    }

    if (tx.status === 'Sent' && tx.amount !== null && isToday) {
      totalVerifiedToday += tx.amount;
      verifiedCountToday += 1;
    }
  }

  const attemptedCount = sentCount + failedCount;
  const deliverySuccessRate =
    attemptedCount > 0 ? Math.round((sentCount / attemptedCount) * 1000) / 10 : null;

  const activeSalespeople = decryptSalespersonList(owner).filter((s) => s.isOnDuty);

  return {
    totalVerifiedToday,
    verifiedCountToday,
    totalCount: owner.transactions.length,
    sentCount,
    ignoredCount,
    failedCount,
    todaySentCount,
    todayFailedCount,
    deliverySuccessRate,
    lastDeliveryAt,
    lastFailureAt,
    lastFailureReason,
    activeSalesperson: activeSalespeople[0] || null,
    activeSalespeople,
  };
}

export function createNewApiKey(): string {
  return generateApiKey();
}

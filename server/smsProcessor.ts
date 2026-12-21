export interface ParsedSmsResult {
  bankSenderId: string;
  bankName: string;
  whitelisted: boolean;
  creditApproved: boolean;
  filterReason: string;
  amount: number | null;
  amountFormatted: string;
  customerSender: string;
  referenceId: string;
  sanitizedMessage: string;
  balanceMasked: boolean;
}

const BANK_NAME_MAP: Record<string, string> = {
  cbe: 'Commercial Bank of Ethiopia',
  '127': 'Telebirr',
  telebirr: 'Telebirr',
  awashbank: 'Awash Bank',
  awash: 'Awash Bank',
  dashenbank: 'Dashen Bank',
  dashen: 'Dashen Bank',
  boa: 'Bank of Abyssinia',
  abyssinia: 'Bank of Abyssinia',
  coopbank: 'Coopbank of Oromia',
  nib: 'Nib International Bank',
  wegagen: 'Wegagen Bank',
  zemen: 'Zemen Bank',
};

export function normalizeBankName(sender: string, message: string): string {
  const cleaned = sender.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
  if (BANK_NAME_MAP[cleaned]) {
    return BANK_NAME_MAP[cleaned];
  }
  const msgLower = message.toLowerCase();
  if (msgLower.includes('telebirr')) return 'Telebirr';
  if (msgLower.includes('commercial bank') || msgLower.includes('cbe')) {
    return 'Commercial Bank of Ethiopia';
  }
  if (msgLower.includes('awash')) return 'Awash Bank';
  if (msgLower.includes('dashen')) return 'Dashen Bank';
  if (msgLower.includes('abyssinia')) return 'Bank of Abyssinia';
  return sender.trim() || 'Unknown Sender';
}

export function isSenderWhitelisted(sender: string, whitelist: string[]): boolean {
  const normalized = sender.trim().toLowerCase();
  if (!normalized) return false;
  return whitelist.some((entry) => entry.trim().toLowerCase() === normalized);
}

const OTP_OR_VERIFICATION_REGEX =
  /\b(?:otp|one[- ]time\s*(?:password|pin|code|passcode)|verification\s*(?:code|pin|otp|link)|auth(?:entication|ori[sz]ation)?\s*code|security\s*code|login\s*code|sign[- ]?in\s*code|confirmation\s*code|reset\s*code|access\s*code|secret\s*code|2fa\s*code|mfa\s*code|passcode|do\s*not\s*share|never\s*share|is\s+your\s+(?:otp|verification|security|login|auth(?:entication)?|confirmation|access|one[- ]time)?\s*(?:code|pin|password)|(?:otp|verification|security|login|auth(?:entication)?|confirmation|access)\s*(?:code|pin)\s*(?:is|:)\s*[a-z0-9-]{4,10})\b/i;

const PROMO_REGEX =
  /\b(win\s+up\s+to|promo(?:tion)?|special\s+offer|discount\s+voucher|subscribe\s+now)\b/i;

const CREDIT_REGEX =
  /\b(credited|received|transferred\s+to\s+(?:your|acct|account)|deposited|incoming\s+transfer|you\s+have\s+received|received\s+(?:etb|birr)|deposit\s+of)\b/i;

const DEBIT_REGEX =
  /\b(debited|withdrawn|sent\s+to|transferred\s+from\s+(?:your|acct|account)|you\s+have\s+transferred|paid\s+to|payment\s+to|airtime\s+purchase|deducted|cash\s*out)\b/i;

export function isOtpOrVerificationMessage(message: string): boolean {
  const clean = message.trim();
  if (!clean) return false;
  if (OTP_OR_VERIFICATION_REGEX.test(clean)) return true;
  // Extra guard: "use code 123456" / "enter code 123456" / "code: 123456" with validity window
  if (/\b(?:use|enter|input)\s+(?:this\s+)?code\s*[:#-]?\s*\d{4,8}\b/i.test(clean)) return true;
  if (/\bcode\s*[:=-]\s*\d{4,8}\b/i.test(clean) && /\b(?:valid|expire|min(?:ute)?s?|sec(?:ond)?s?|verify)\b/i.test(clean)) {
    return true;
  }
  return false;
}

export function checkCreditFilter(
  message: string,
  ignoreDebitsAndOtps: boolean
): { approved: boolean; reason: string } {
  // Always block OTP and verification-code messages regardless of user toggle
  if (isOtpOrVerificationMessage(message)) {
    return {
      approved: false,
      reason: 'Blocked: OTP or verification-code message (always blocked)',
    };
  }

  if (!ignoreDebitsAndOtps) {
    return { approved: true, reason: 'Debit filter disabled (OTPs remain always blocked)' };
  }

  if (PROMO_REGEX.test(message)) {
    return {
      approved: false,
      reason: 'Filtered: Promotional message',
    };
  }

  const hasCredit = CREDIT_REGEX.test(message);
  const hasDebit = DEBIT_REGEX.test(message);

  if (hasCredit && !hasDebit) {
    return { approved: true, reason: 'Confirmed incoming credit/deposit' };
  }

  if (hasCredit && hasDebit) {
    // Handles messages like "ETB 2,000 transferred to your account from..."
    if (/transferred\s+to\s+(?:your|account)/i.test(message) || /\bcredited\b/i.test(message) || /\breceived\b/i.test(message)) {
      return { approved: true, reason: 'Confirmed incoming credit/deposit' };
    }
  }

  if (hasDebit) {
    return {
      approved: false,
      reason: 'Filtered: Outgoing debit, transfer out, or withdrawal',
    };
  }

  return {
    approved: false,
    reason: 'Filtered: Missing incoming credit confirmation keywords',
  };
}

const BALANCE_REGEX =
  /(?:your\s+)?(?:current|available|new|total|closing|account|avl|avail|curr)?\s*bal(?:ance)?\s*(?:is|was|:|=)?\s*(?:(?:ETB|Birr|Br\.?|USD)\s*)?[\d,]+(?:\.\d{1,2})?(?:\s*(?:ETB|Birr|Br\.?|USD))?/gi;

export function sanitizeBalance(
  message: string,
  hideAccountBalance: boolean
): { sanitized: string; balanceMasked: boolean } {
  if (!hideAccountBalance) {
    return { sanitized: message.trim(), balanceMasked: false };
  }

  let masked = false;
  const sanitized = message
    .replace(BALANCE_REGEX, () => {
      masked = true;
      return '[Balance Hidden]';
    })
    .replace(/\s{2,}/g, ' ')
    .trim();

  return { sanitized, balanceMasked: masked };
}

export function extractAmount(message: string): {
  amount: number | null;
  amountFormatted: string;
} {
  // Remove balance phrases first so we never capture the remaining balance as the deposit amount
  const withoutBalance = message.replace(BALANCE_REGEX, ' ');

  const patterns = [
    /(?:credited\s+with|received|transferred(?:\s+to\s+(?:your|account))?|deposited|amount[:\s]*)\s*(?:ETB|Birr|Br\.?)?\s*([\d,]+(?:\.\d{1,2})?)/i,
    /(?:ETB|Birr|Br\.?)\s*([\d,]+(?:\.\d{1,2})?)/i,
    /([\d,]+(?:\.\d{1,2})?)\s*(?:ETB|Birr|Br\.?)/i,
  ];

  for (const pattern of patterns) {
    const match = withoutBalance.match(pattern);
    if (match && match[1]) {
      const numeric = Number.parseFloat(match[1].replace(/,/g, ''));
      if (Number.isFinite(numeric) && numeric > 0) {
        return {
          amount: numeric,
          amountFormatted: `ETB ${numeric.toLocaleString('en-US', {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2,
          })}`,
        };
      }
    }
  }

  return { amount: null, amountFormatted: 'Unparsed' };
}

const GENERIC_SENDER_TOKENS =
  /^(?:your|the|account|acct|cbe|telebirr|boa|awash|dashen|coopbank|nib|wegagen|zemen|bank|customer|mobile|app|wallet|etb|birr|usd|br|cash|sms|alert|info|verified|unknown)$/i;

function cleanCandidateName(raw: string): string {
  return raw
    .trim()
    .replace(/^[(\s,.;:'"-]+|[)\s,.;:'"-]+$/g, '')
    .replace(/\s{2,}/g, ' ');
}

function isValidSenderName(candidate: string): boolean {
  if (candidate.length < 2 || candidate.length > 60) return false;
  // Must contain at least two alphabetic letters
  const letters = candidate.match(/[A-Za-z]/g);
  if (!letters || letters.length < 2) return false;
  if (GENERIC_SENDER_TOKENS.test(candidate)) return false;
  // Skip reference/balance/currency/metadata strings inside parentheses
  if (/^(?:ref|reference|txn|trn|id|receipt|acct|account|acc|etb|birr|br|usd|bal|balance|tel|phone|mob|mobile|no|num|date|time)\b/i.test(candidate)) {
    return false;
  }
  return true;
}

export function extractSenderName(message: string): string {
  // 1. Direct parenthesized sender: "from (Abebe Kebede)", "from 0911223344 (Tigist Alemu)",
  //    "from account 1000****1234 (Dawit Bekele)", "from Telebirr (Yonas Girma)", "by (Mekdes Tadesse)"
  const parenAfterFromPatterns = [
    /(?:from|sender[:\s]+|by)\s*\(([^()]{2,60})\)/i,
    /(?:from|sender[:\s]+|by)\s+(?:(?:account|acct|acc|no\.?|tel|phone)\s+)?[A-Za-z0-9+*._ -]{1,34}?\(([^()]{2,60})\)/i,
  ];

  for (const pattern of parenAfterFromPatterns) {
    const match = message.match(pattern);
    if (match && match[1]) {
      const inside = cleanCandidateName(match[1]);
      if (isValidSenderName(inside)) {
        // Guard against "from Abebe Kebede (251911223344)" or "from Abebe Kebede (CBE)" —
        // if text BEFORE "(" is already a valid non-generic name, prefer the name outside ()!
        const full = match[0];
        const parenStart = full.indexOf('(');
        const beforeParen = full
          .slice(0, parenStart)
          .replace(/^(?:from|sender[:\s]+|by)\s+/i, '');
        const cleanedBefore = cleanCandidateName(beforeParen);
        if (
          cleanedBefore &&
          isValidSenderName(cleanedBefore) &&
          !/^[\d+*._\s-]+$/.test(cleanedBefore) &&
          !/^(?:account|acct|acc|no\.?)\s+[\d+*._\s-]+$/i.test(cleanedBefore)
        ) {
          return cleanedBefore;
        }
        return inside;
      }
    }
  }

  // 2. Standard sender name before delimiters (including before a parenthesized phone/bank/ref)
  const patterns = [
    /(?:from|sender[:\s]+|by)\s+([A-Za-z][A-Za-z0-9\s.'-]{1,48}?)(?=\s*(?:\(|with\s+ref|ref[\s.:]|txn|txnid|transaction|id[:=\s]|on\s+\d|at\s+\d|\.|,|your\s+(?:current|available|new|total)|available\s+bal|current\s+bal|$))/i,
    /(?:from|by)\s+([A-Za-z][A-Za-z\s.'-]{1,48})/i,
  ];

  for (const pattern of patterns) {
    const match = message.match(pattern);
    if (match && match[1]) {
      const cleaned = cleanCandidateName(match[1]);
      if (isValidSenderName(cleaned)) {
        return cleaned;
      }
    }
  }

  // 3. Fallback: parenthesized name anywhere after credit/deposit verbs (e.g. "credited ETB 500 (Abebe Kebede)")
  const fallbackParen = message.match(
    /(?:credited|received|deposited|transferred)[^()]{0,45}\(([^()]{2,60})\)/i
  );
  if (fallbackParen && fallbackParen[1]) {
    const inside = cleanCandidateName(fallbackParen[1]);
    if (isValidSenderName(inside)) {
      return inside;
    }
  }

  return 'Verified Sender';
}

export function extractReferenceId(message: string): string {
  const labeledMatch = message.match(
    /(?:Ref(?:erence)?(?:\s*No\.?|\s*ID)?|Txn\s*ID|Transaction\s*(?:ID|No\.?|Ref)|Receipt\s*(?:No\.?|ID)|id)\s*[:=#]?\s*([A-Z0-9-]{6,24})/i
  );
  if (labeledMatch && labeledMatch[1]) {
    return labeledMatch[1].trim().toUpperCase();
  }

  const tokenMatch = message.match(/\b((?:FT|CI|TXN|TRN|REF|AW|DB|BOA)[A-Z0-9]{5,18})\b/i);
  if (tokenMatch && tokenMatch[1]) {
    return tokenMatch[1].trim().toUpperCase();
  }

  return 'N/A';
}

export function processIncomingSms(
  sender: string,
  message: string,
  options: {
    bankWhitelist: string[];
    hideAccountBalance: boolean;
    ignoreDebitsAndOtps: boolean;
  }
): ParsedSmsResult {
  const cleanSender = sender.trim();
  const cleanMessage = message.trim();
  const bankName = normalizeBankName(cleanSender, cleanMessage);
  const whitelisted = isSenderWhitelisted(cleanSender, options.bankWhitelist);
  const creditCheck = checkCreditFilter(cleanMessage, options.ignoreDebitsAndOtps);
  const otpBlocked = isOtpOrVerificationMessage(cleanMessage);
  const { sanitized, balanceMasked } = otpBlocked
    ? { sanitized: '[OTP / Verification code blocked and redacted]', balanceMasked: false }
    : sanitizeBalance(cleanMessage, options.hideAccountBalance);
  const { amount, amountFormatted } = otpBlocked
    ? { amount: null, amountFormatted: 'Blocked' }
    : extractAmount(cleanMessage);
  const customerSender = otpBlocked ? 'Blocked OTP' : extractSenderName(cleanMessage);
  const referenceId = otpBlocked ? 'REDACTED' : extractReferenceId(cleanMessage);

  return {
    bankSenderId: cleanSender,
    bankName,
    whitelisted,
    creditApproved: creditCheck.approved,
    filterReason: otpBlocked
      ? creditCheck.reason
      : !whitelisted
        ? `Sender "${cleanSender}" is not in allowed bank whitelist`
        : creditCheck.reason,
    amount,
    amountFormatted,
    customerSender,
    referenceId,
    sanitizedMessage: sanitized,
    balanceMasked,
  };
}

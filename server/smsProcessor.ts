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

const OTP_OR_PROMO_REGEX =
  /\b(otp|one[- ]time\s*(?:password|pin|code)|verification\s*code|auth(?:entication)?\s*code|security\s*code|do\s*not\s*share|win\s+up\s+to|promo(?:tion)?|special\s+offer|discount\s+voucher|subscribe\s+now)\b/i;

const CREDIT_REGEX =
  /\b(credited|received|transferred\s+to\s+(?:your|acct|account)|deposited|incoming\s+transfer|you\s+have\s+received|received\s+(?:etb|birr)|deposit\s+of)\b/i;

const DEBIT_REGEX =
  /\b(debited|withdrawn|sent\s+to|transferred\s+from\s+(?:your|acct|account)|you\s+have\s+transferred|paid\s+to|payment\s+to|airtime\s+purchase|deducted|cash\s*out)\b/i;

export function checkCreditFilter(
  message: string,
  ignoreDebitsAndOtps: boolean
): { approved: boolean; reason: string } {
  if (!ignoreDebitsAndOtps) {
    return { approved: true, reason: 'Credit filter disabled' };
  }

  if (OTP_OR_PROMO_REGEX.test(message)) {
    return {
      approved: false,
      reason: 'Filtered: OTP, verification code, or promotional message',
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

export function extractSenderName(message: string): string {
  const patterns = [
    /(?:from|sender[:\s]+|by)\s+([A-Za-z][A-Za-z0-9\s.'-]{1,42}?)(?=\s*(?:\(|with\s+ref|ref[\s.:]|txn|txnid|transaction|id[:=\s]|on\s+\d|at\s+\d|\.|,|your\s+(?:current|available|new|total)|available\s+bal|current\s+bal|$))/i,
    /(?:from|by)\s+([A-Za-z][A-Za-z\s.'-]{1,40})/i,
  ];

  for (const pattern of patterns) {
    const match = message.match(pattern);
    if (match && match[1]) {
      const cleaned = match[1].trim().replace(/[.,;:]+$/, '');
      if (cleaned.length >= 2 && !/^(your|the|account|cbe|telebirr)$/i.test(cleaned)) {
        return cleaned;
      }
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
  const { sanitized, balanceMasked } = sanitizeBalance(
    cleanMessage,
    options.hideAccountBalance
  );
  const { amount, amountFormatted } = extractAmount(cleanMessage);
  const customerSender = extractSenderName(cleanMessage);
  const referenceId = extractReferenceId(cleanMessage);

  return {
    bankSenderId: cleanSender,
    bankName,
    whitelisted,
    creditApproved: creditCheck.approved,
    filterReason: !whitelisted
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

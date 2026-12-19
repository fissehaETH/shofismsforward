import type { TransactionLog } from '../src/types.ts';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function isValidBotTokenFormat(token: string): boolean {
  return /^\d{5,15}:[A-Za-z0-9_-]{20,64}$/.test(token.trim());
}

function safeTimeZone(tz?: string): string | undefined {
  const clean = (tz || '').trim();
  if (!clean) return undefined;
  try {
    Intl.DateTimeFormat(undefined, { timeZone: clean });
    return clean;
  } catch {
    return undefined;
  }
}

export function formatTelegramReceipt(
  tx: TransactionLog,
  shopName?: string,
  deviceTimeZone?: string
): string {
  const rawTs = tx.timestamp || tx.createdAt;
  const dateObj = new Date(rawTs);
  const validTz = safeTimeZone(deviceTimeZone);

  let displayTime = '—';
  if (!Number.isNaN(dateObj.getTime())) {
    if (validTz) {
      displayTime = new Intl.DateTimeFormat(undefined, {
        dateStyle: 'medium',
        timeStyle: 'short',
        timeZone: validTz,
      }).format(dateObj);
    } else {
      const offsetMatch = rawTs.match(/([+-])(\d{2}):?(\d{2})$/);
      if (offsetMatch) {
        const sign = offsetMatch[1] === '+' ? 1 : -1;
        const offsetMinutes =
          sign * (Number.parseInt(offsetMatch[2], 10) * 60 + Number.parseInt(offsetMatch[3], 10));
        const shifted = new Date(dateObj.getTime() + offsetMinutes * 60_000);
        displayTime = new Intl.DateTimeFormat(undefined, {
          dateStyle: 'medium',
          timeStyle: 'short',
          timeZone: 'UTC',
        }).format(shifted);
      } else {
        displayTime = dateObj.toLocaleString(undefined, {
          dateStyle: 'medium',
          timeStyle: 'short',
        });
      }
    }
  }

  const lines = [`<b>ShopPay Verified Payment</b>`];
  if (shopName && shopName.trim()) {
    lines.push(`Shop: <b>${escapeHtml(shopName.trim())}</b>`);
  }
  lines.push(
    `Amount: <b>${escapeHtml(tx.amountFormatted)}</b>`,
    `Bank: ${escapeHtml(tx.bankName)} (${escapeHtml(tx.bankSenderId)})`,
    `From: ${escapeHtml(tx.customerSender)}`,
    `Ref ID: <code>${escapeHtml(tx.referenceId)}</code>`,
    `Time: ${escapeHtml(displayTime)}`,
    ``,
    `<i>Sanitized Alert:</i>`,
    `<code>${escapeHtml(tx.sanitizedMessage)}</code>`
  );

  return lines.join('\n');
}

export async function sendTestConnectionMessage(
  botToken: string,
  chatId: string,
  salespersonName: string
): Promise<{ ok: boolean; error?: string }> {
  const html = `<b>ShopPay Verifier Connected</b>\nTest alert verified for on-duty staff: <b>${escapeHtml(salespersonName)}</b>.`;
  return sendTelegramMessage(botToken, chatId, html);
}

export async function sendTelegramMessage(
  botToken: string,
  chatId: string,
  htmlText: string
): Promise<{ ok: boolean; error?: string }> {
  const cleanToken = botToken.trim();
  const cleanChatId = chatId.trim();

  if (!cleanToken) {
    return { ok: false, error: 'Telegram Bot Token is not configured' };
  }
  if (!isValidBotTokenFormat(cleanToken)) {
    return { ok: false, error: 'Telegram Bot Token format is invalid' };
  }
  if (!cleanChatId) {
    return { ok: false, error: 'Salesperson Telegram Chat ID is missing' };
  }

  try {
    const response = await fetch(`https://api.telegram.org/bot${cleanToken}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: cleanChatId,
        text: htmlText,
        parse_mode: 'HTML',
        disable_web_page_preview: true,
      }),
      signal: AbortSignal.timeout(8000),
    });

    const payload = (await response.json()) as {
      ok?: boolean;
      description?: string;
    };

    if (!response.ok || !payload.ok) {
      return {
        ok: false,
        error: payload.description || `Telegram API returned HTTP ${response.status}`,
      };
    }

    return { ok: true };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Network error reaching Telegram API';
    return { ok: false, error: message };
  }
}

export async function testTelegramBotToken(
  botToken: string
): Promise<{ ok: boolean; username?: string; firstName?: string; error?: string }> {
  const cleanToken = botToken.trim();
  if (!cleanToken) {
    return { ok: false, error: 'Enter a Telegram Bot Token first' };
  }
  if (!isValidBotTokenFormat(cleanToken)) {
    return {
      ok: false,
      error: 'Invalid token format. Expected format like 123456789:ABCdefGHIjklMNO...',
    };
  }

  try {
    const response = await fetch(`https://api.telegram.org/bot${cleanToken}/getMe`, {
      method: 'GET',
      signal: AbortSignal.timeout(8000),
    });

    const payload = (await response.json()) as {
      ok?: boolean;
      description?: string;
      result?: { username?: string; first_name?: string };
    };

    if (!response.ok || !payload.ok || !payload.result) {
      return {
        ok: false,
        error: payload.description || `Telegram API returned HTTP ${response.status}`,
      };
    }

    return {
      ok: true,
      username: payload.result.username,
      firstName: payload.result.first_name,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Network error reaching Telegram API';
    return { ok: false, error: message };
  }
}

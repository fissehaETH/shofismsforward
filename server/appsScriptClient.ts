export const DEFAULT_APPS_SCRIPT_URL =
  'https://script.google.com/macros/s/AKfycbxMURIWz-ArGCwwN2uCypP03wzcDJw-yn1_DCFw275RA7JMlfcUVEw2A2U7hE_RuBdeiw/exec';

export interface SheetSyncOutcome {
  synced: boolean;
  rejectedBySheet?: boolean;
  message?: string;
}

export interface SheetUserRecord {
  userId: string;
  emailHash: string;
  passwordHash: string;
  encryptedProfile: string;
  createdAt: string;
  updatedAt: string;
}

export interface SheetSalespersonRecord {
  salespersonId: string;
  ownerUserId: string;
  encryptedInfo: string;
  isOnDuty: boolean;
  createdAt: string;
  updatedAt: string;
}

export function getAppsScriptUrl(): string {
  const configured = process.env.APPS_SCRIPT_URL?.trim();
  return configured || DEFAULT_APPS_SCRIPT_URL;
}

function validateAppsScriptUrl(rawUrl: string): URL {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'https:') {
    throw new Error('Apps Script URL must use HTTPS');
  }
  if (parsed.hostname !== 'script.google.com') {
    throw new Error('Apps Script URL must point to script.google.com');
  }
  return parsed;
}

async function callAppsScript<T extends { ok: boolean; error?: string }>(
  action: string,
  payload: Record<string, unknown>
): Promise<{
  transportOk: boolean;
  data?: T;
  error?: string;
}> {
  let targetUrl: URL;
  try {
    targetUrl = validateAppsScriptUrl(getAppsScriptUrl());
  } catch (err) {
    return {
      transportOk: false,
      error: err instanceof Error ? err.message : 'Invalid Apps Script URL',
    };
  }

  const sharedSecret = process.env.APPS_SCRIPT_SHARED_SECRET?.trim();
  const bodyPayload: Record<string, unknown> = {
    action,
    ...payload,
  };
  if (sharedSecret) {
    bodyPayload.sharedSecret = sharedSecret;
  }

  try {
    const response = await fetch(targetUrl.toString(), {
      method: 'POST',
      headers: {
        'Content-Type': 'text/plain;charset=utf-8',
      },
      body: JSON.stringify(bodyPayload),
      redirect: 'follow',
      signal: AbortSignal.timeout(10000),
    });

    const text = await response.text();
    const trimmed = text.trim();

    if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) {
      return {
        transportOk: false,
        error:
          'Google Apps Script returned a non-JSON response. Paste the provided Code.gs into your Apps Script project and deploy as a Web App with "Anyone" access.',
      };
    }

    const parsed = JSON.parse(trimmed) as T;
    return {
      transportOk: true,
      data: parsed,
      error: parsed.ok ? undefined : parsed.error || 'Apps Script rejected the operation',
    };
  } catch (err) {
    return {
      transportOk: false,
      error: err instanceof Error ? err.message : 'Unable to reach Google Apps Script URL',
    };
  }
}

export async function registerUserInSheet(params: {
  userId: string;
  emailHash: string;
  passwordHash: string;
  encryptedProfile: string;
  createdAt: string;
}): Promise<SheetSyncOutcome> {
  const res = await callAppsScript<{ ok: boolean; error?: string }>('registerUser', params);
  if (!res.transportOk) {
    return { synced: false, message: res.error };
  }
  if (!res.data?.ok) {
    return {
      synced: false,
      rejectedBySheet: true,
      message: res.error || 'Registration rejected by Google Sheet',
    };
  }
  return { synced: true, message: 'Encrypted owner info saved to Google Sheet' };
}

export async function getUserByEmailHashFromSheet(emailHash: string): Promise<{
  found: boolean;
  user?: SheetUserRecord;
  transportOk: boolean;
  error?: string;
}> {
  const res = await callAppsScript<{ ok: boolean; user?: SheetUserRecord; error?: string }>(
    'getUserByEmailHash',
    { emailHash }
  );
  if (!res.transportOk) {
    return { found: false, transportOk: false, error: res.error };
  }
  if (!res.data?.ok || !res.data.user) {
    return { found: false, transportOk: true, error: res.error };
  }
  return { found: true, transportOk: true, user: res.data.user };
}

export async function getUserByIdFromSheet(userId: string): Promise<{
  found: boolean;
  user?: SheetUserRecord;
  transportOk: boolean;
  error?: string;
}> {
  const res = await callAppsScript<{ ok: boolean; user?: SheetUserRecord; error?: string }>(
    'getUserById',
    { userId }
  );
  if (!res.transportOk) {
    return { found: false, transportOk: false, error: res.error };
  }
  if (!res.data?.ok || !res.data.user) {
    return { found: false, transportOk: true, error: res.error };
  }
  return { found: true, transportOk: true, user: res.data.user };
}

export async function updateUserInSheet(params: {
  userId: string;
  emailHash: string;
  passwordHash?: string;
  encryptedProfile: string;
  updatedAt: string;
}): Promise<SheetSyncOutcome> {
  const res = await callAppsScript<{ ok: boolean; error?: string }>('updateUser', params);
  if (!res.transportOk) {
    return { synced: false, message: res.error };
  }
  if (!res.data?.ok) {
    return {
      synced: false,
      rejectedBySheet: true,
      message: res.error || 'Update rejected by Google Sheet',
    };
  }
  return { synced: true, message: 'Encrypted owner info updated in Google Sheet' };
}

export async function deleteUserInSheet(userId: string): Promise<SheetSyncOutcome> {
  const res = await callAppsScript<{ ok: boolean; error?: string }>('deleteUser', { userId });
  if (!res.transportOk) {
    return { synced: false, message: res.error };
  }
  if (!res.data?.ok) {
    return { synced: false, message: res.error || 'Failed to delete from Google Sheet' };
  }
  return { synced: true, message: 'Owner and staff records deleted from Google Sheet' };
}

export async function listSalespeopleFromSheet(ownerUserId: string): Promise<{
  ok: boolean;
  salespeople: SheetSalespersonRecord[];
  error?: string;
}> {
  const res = await callAppsScript<{
    ok: boolean;
    salespeople?: SheetSalespersonRecord[];
    error?: string;
  }>('listSalespeople', { ownerUserId });

  if (!res.transportOk || !res.data?.ok) {
    return { ok: false, salespeople: [], error: res.error };
  }
  return { ok: true, salespeople: res.data.salespeople || [] };
}

export async function upsertSalespersonInSheet(
  record: SheetSalespersonRecord
): Promise<SheetSyncOutcome> {
  const res = await callAppsScript<{ ok: boolean; error?: string }>(
    'upsertSalesperson',
    record as unknown as Record<string, unknown>
  );
  if (!res.transportOk || !res.data?.ok) {
    return { synced: false, message: res.error };
  }
  return { synced: true, message: 'Encrypted salesperson info saved to Google Sheet' };
}

export async function deleteSalespersonInSheet(
  salespersonId: string,
  ownerUserId: string
): Promise<SheetSyncOutcome> {
  const res = await callAppsScript<{ ok: boolean; error?: string }>('deleteSalesperson', {
    salespersonId,
    ownerUserId,
  });
  if (!res.transportOk || !res.data?.ok) {
    return { synced: false, message: res.error };
  }
  return { synced: true, message: 'Salesperson removed from Google Sheet' };
}

export async function syncSalespeopleInSheet(
  ownerUserId: string,
  salespeople: SheetSalespersonRecord[]
): Promise<SheetSyncOutcome> {
  const res = await callAppsScript<{ ok: boolean; error?: string }>('syncSalespeople', {
    ownerUserId,
    salespeople,
  });
  if (!res.transportOk || !res.data?.ok) {
    return { synced: false, message: res.error };
  }
  return { synced: true, message: 'Encrypted salesperson roster synced to Google Sheet' };
}

export async function syncBankWhitelistInSheet(
  ownerUserId: string,
  encryptedWhitelist: string,
  updatedAt: string
): Promise<SheetSyncOutcome> {
  const res = await callAppsScript<{ ok: boolean; error?: string }>('syncBankWhitelist', {
    ownerUserId,
    encryptedWhitelist,
    updatedAt,
  });
  if (!res.transportOk || !res.data?.ok) {
    return { synced: false, message: res.error };
  }
  return { synced: true, message: 'Encrypted bank whitelist saved to Google Sheet' };
}

export async function getBankWhitelistFromSheet(ownerUserId: string): Promise<{
  ok: boolean;
  encryptedWhitelist?: string;
  error?: string;
}> {
  const res = await callAppsScript<{
    ok: boolean;
    encryptedWhitelist?: string;
    error?: string;
  }>('getBankWhitelist', { ownerUserId });
  if (!res.transportOk || !res.data?.ok) {
    return { ok: false, error: res.error };
  }
  return { ok: true, encryptedWhitelist: res.data.encryptedWhitelist || '' };
}

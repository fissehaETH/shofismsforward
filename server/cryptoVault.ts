import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const EPHEMERAL_ENCRYPTION_KEY = crypto.randomBytes(32);
let cachedPersistentSessionKey: Buffer | null = null;
const SESSION_KEY_FILE = path.resolve(process.cwd(), 'data', '.session-key');

function loadOrCreatePersistentSessionKey(): Buffer {
  if (cachedPersistentSessionKey) return cachedPersistentSessionKey;
  try {
    if (fs.existsSync(SESSION_KEY_FILE)) {
      const hex = fs.readFileSync(SESSION_KEY_FILE, 'utf8').trim();
      if (/^[0-9a-f]{64}$/i.test(hex)) {
        cachedPersistentSessionKey = Buffer.from(hex, 'hex');
        return cachedPersistentSessionKey;
      }
    }
    const dir = path.dirname(SESSION_KEY_FILE);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const generated = crypto.randomBytes(32);
    fs.writeFileSync(SESSION_KEY_FILE, generated.toString('hex'), {
      encoding: 'utf8',
      mode: 0o600,
    });
    cachedPersistentSessionKey = generated;
    return generated;
  } catch {
    cachedPersistentSessionKey = crypto.randomBytes(32);
    return cachedPersistentSessionKey;
  }
}

export function hasPersistentEncryptionKey(): boolean {
  return Boolean(process.env.APP_ENCRYPTION_KEY?.trim());
}

function getEncryptionKey(): Buffer {
  const configured = process.env.APP_ENCRYPTION_KEY?.trim();
  if (configured) {
    return crypto.createHash('sha256').update(configured, 'utf8').digest();
  }
  return EPHEMERAL_ENCRYPTION_KEY;
}

function getSessionSigningKey(): Buffer {
  const configured =
    process.env.SESSION_SECRET?.trim() || process.env.APP_ENCRYPTION_KEY?.trim();
  if (configured) {
    return crypto.createHmac('sha256', 'shoppay-session-v1').update(configured, 'utf8').digest();
  }
  return loadOrCreatePersistentSessionKey();
}

export function encryptJson<T>(payload: T): string {
  const iv = crypto.randomBytes(12);
  const key = getEncryptionKey();
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plaintext = Buffer.from(JSON.stringify(payload), 'utf8');
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `v1:${iv.toString('base64')}:${authTag.toString('base64')}:${encrypted.toString('base64')}`;
}

export function decryptJson<T>(encoded: string): T | null {
  try {
    const parts = encoded.split(':');
    if (parts.length !== 4 || parts[0] !== 'v1') {
      return null;
    }
    const iv = Buffer.from(parts[1], 'base64');
    const authTag = Buffer.from(parts[2], 'base64');
    const ciphertext = Buffer.from(parts[3], 'base64');
    if (iv.length !== 12 || authTag.length !== 16) {
      return null;
    }
    const decipher = crypto.createDecipheriv('aes-256-gcm', getEncryptionKey(), iv);
    decipher.setAuthTag(authTag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return JSON.parse(decrypted.toString('utf8')) as T;
  } catch {
    return null;
  }
}

export function hashEmailLookup(email: string): string {
  const normalized = email.trim().toLowerCase();
  return crypto
    .createHmac('sha256', getEncryptionKey())
    .update(`email:${normalized}`, 'utf8')
    .digest('hex');
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') {
    return false;
  }
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(expectedHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export function timingSafeMatch(provided: string, expected: string): boolean {
  if (!provided || !expected) return false;
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

interface SessionClaims {
  uid: string;
  iat: number;
  nonce: string;
  exp?: number | null;
}

/**
 * Issues a persistent HMAC-signed session token with no automatic expiration.
 * Users remain signed in until they explicitly tap Sign Out (or their account is deleted).
 */
export function issueSessionToken(userId: string): string {
  const claims: SessionClaims = {
    uid: userId,
    iat: Date.now(),
    nonce: crypto.randomBytes(8).toString('hex'),
  };
  const payloadB64 = Buffer.from(JSON.stringify(claims), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSessionSigningKey())
    .update(payloadB64, 'utf8')
    .digest('base64url');
  return `${payloadB64}.${sig}`;
}

export function verifySessionToken(token: string): string | null {
  const trimmed = token.trim();
  const dotIdx = trimmed.indexOf('.');
  if (dotIdx <= 0) return null;

  const payloadB64 = trimmed.slice(0, dotIdx);
  const sigProvided = trimmed.slice(dotIdx + 1);
  if (!payloadB64 || !sigProvided) return null;

  const expectedSig = crypto
    .createHmac('sha256', getSessionSigningKey())
    .update(payloadB64, 'utf8')
    .digest('base64url');

  if (!timingSafeMatch(sigProvided, expectedSig)) {
    return null;
  }

  try {
    const claims = JSON.parse(
      Buffer.from(payloadB64, 'base64url').toString('utf8')
    ) as SessionClaims;
    if (!claims || typeof claims.uid !== 'string' || !claims.uid.trim()) {
      return null;
    }
    return claims.uid;
  } catch {
    return null;
  }
}

import type { Salesperson } from '../types';

const DB_NAME = 'ShopPayDeviceDB';
const DB_VERSION = 2;
const STORE_NAME = 'salespeople_store';

function rosterKeyForUser(userId: string): string {
  return `roster_${userId}`;
}

function lsRosterKey(userId: string): string {
  return `shoppay_local_salespeople_v2_${userId}`;
}

function lsMetaKey(userId: string): string {
  return `shoppay_local_salespeople_meta_v2_${userId}`;
}

interface StoredLocalRoster {
  salespeople: Salesperson[];
  savedAt: string;
  pendingSync?: boolean;
}

function openDatabase(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    return Promise.resolve(null);
  }

  return new Promise((resolve) => {
    try {
      const request = window.indexedDB.open(DB_NAME, DB_VERSION);

      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };

      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function readFromLocalStorage(userId: string): {
  salespeople: Salesperson[];
  savedAt: string | null;
  pendingSync: boolean;
} {
  if (typeof window === 'undefined') {
    return { salespeople: [], savedAt: null, pendingSync: false };
  }
  try {
    const raw = window.localStorage.getItem(lsRosterKey(userId));
    const metaRaw = window.localStorage.getItem(lsMetaKey(userId));
    const meta = metaRaw
      ? (JSON.parse(metaRaw) as { savedAt?: string; pendingSync?: boolean })
      : null;
    const savedAt = meta?.savedAt ?? null;
    const pendingSync = Boolean(meta?.pendingSync);
    if (!raw) return { salespeople: [], savedAt, pendingSync: false };
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed)) {
      return { salespeople: parsed as Salesperson[], savedAt, pendingSync };
    }
  } catch {
    // Ignore malformed localStorage
  }
  return { salespeople: [], savedAt: null, pendingSync: false };
}

function writeToLocalStorage(
  userId: string,
  salespeople: Salesperson[],
  savedAt: string,
  pendingSync: boolean
): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(lsRosterKey(userId), JSON.stringify(salespeople));
    window.localStorage.setItem(lsMetaKey(userId), JSON.stringify({ savedAt, pendingSync }));
  } catch {
    // Ignore storage quota errors
  }
}

export async function readLocalSalespeople(userId: string): Promise<{
  salespeople: Salesperson[];
  savedAt: string | null;
  engine: 'IndexedDB' | 'LocalStorage';
  pendingSync: boolean;
}> {
  const db = await openDatabase();
  if (db) {
    const idbResult = await new Promise<StoredLocalRoster | null>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const store = tx.objectStore(STORE_NAME);
        const req = store.get(rosterKeyForUser(userId));
        req.onsuccess = () => resolve((req.result as StoredLocalRoster | undefined) ?? null);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
    db.close();

    if (idbResult && Array.isArray(idbResult.salespeople)) {
      const pendingSync = Boolean(idbResult.pendingSync);
      if (idbResult.savedAt) {
        writeToLocalStorage(userId, idbResult.salespeople, idbResult.savedAt, pendingSync);
      }
      return {
        salespeople: idbResult.salespeople,
        savedAt: idbResult.savedAt || null,
        engine: 'IndexedDB',
        pendingSync,
      };
    }
  }

  const lsFallback = readFromLocalStorage(userId);
  return {
    salespeople: lsFallback.salespeople,
    savedAt: lsFallback.savedAt,
    engine: 'LocalStorage',
    pendingSync: lsFallback.pendingSync,
  };
}

export async function writeLocalSalespeople(
  userId: string,
  salespeople: Salesperson[],
  pendingSync = false
): Promise<{
  savedAt: string;
  engine: 'IndexedDB' | 'LocalStorage';
}> {
  const savedAt = new Date().toISOString();
  writeToLocalStorage(userId, salespeople, savedAt, pendingSync);

  const db = await openDatabase();
  if (db) {
    const ok = await new Promise<boolean>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        store.put(
          { salespeople, savedAt, pendingSync } satisfies StoredLocalRoster,
          rosterKeyForUser(userId)
        );
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
      } catch {
        resolve(false);
      }
    });
    db.close();
    if (ok) {
      return { savedAt, engine: 'IndexedDB' };
    }
  }

  return { savedAt, engine: 'LocalStorage' };
}

export async function clearLocalSalespeople(userId: string): Promise<void> {
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem(lsRosterKey(userId));
      window.localStorage.removeItem(lsMetaKey(userId));
    } catch {
      // Ignore storage errors
    }
  }

  const db = await openDatabase();
  if (db) {
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        store.delete(rosterKeyForUser(userId));
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
    db.close();
  }
}

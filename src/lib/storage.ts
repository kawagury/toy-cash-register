/**
 * 端末永続化（IndexedDB）と旧 LocalStorage からの移行。
 *
 * - 論理キーは従来どおり `tcr.*.v1`（JSON 文字列を KV で保持）
 * - 起動時に `initStorage()` を await し、メモリへ hydrate してから UI を動かす
 * - 読み書きは同期 API（メモリ）＋非同期で IndexedDB へ永続
 * - IndexedDB が使えない環境では LocalStorage にフォールバック
 */

export const STORAGE_KEYS = {
  master: "tcr.master.v1",
  settings: "tcr.settings.v1",
  history: "tcr.history.v1",
} as const;

export type StorageKey = (typeof STORAGE_KEYS)[keyof typeof STORAGE_KEYS];

const DB_NAME = "toy-cash-register";
const DB_VERSION = 1;
const STORE_NAME = "kv";

/** IndexedDB の容量目安（実装／仕様の説明用。実容量は環境依存でこれより大きいことが多い） */
export const IDB_SOFT_LIMIT_BYTES = 50 * 1024 * 1024;

/** @deprecated 互換エイリアス。新規は IDB_SOFT_LIMIT_BYTES を使う */
export const LOCAL_STORAGE_SOFT_LIMIT_BYTES = IDB_SOFT_LIMIT_BYTES;

type Backend = "idb" | "localStorage";

let backend: Backend = "idb";
let dbPromise: Promise<IDBDatabase> | null = null;
let ready = false;
const memory = new Map<StorageKey, string>();
/** 書き込みを直列化し、閉じる直前の取りこぼしを減らす */
let writeChain: Promise<void> = Promise.resolve();

function allKeys(): StorageKey[] {
  return Object.values(STORAGE_KEYS);
}

function openDatabase(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("indexedDB unavailable"));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onerror = () => {
      reject(req.error ?? new Error("indexedDB open failed"));
    };
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => {
      resolve(req.result);
    };
  });
  return dbPromise;
}

function idbRequest<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("idb request failed"));
  });
}

async function idbGet(db: IDBDatabase, key: StorageKey): Promise<string | null> {
  const tx = db.transaction(STORE_NAME, "readonly");
  const store = tx.objectStore(STORE_NAME);
  const value = await idbRequest(store.get(key));
  return typeof value === "string" ? value : null;
}

async function idbPut(db: IDBDatabase, key: StorageKey, value: string): Promise<void> {
  const tx = db.transaction(STORE_NAME, "readwrite");
  const store = tx.objectStore(STORE_NAME);
  await idbRequest(store.put(value, key));
  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("idb put tx failed"));
    tx.onabort = () => reject(tx.error ?? new Error("idb put aborted"));
  });
}

async function idbDelete(db: IDBDatabase, key: StorageKey): Promise<void> {
  const tx = db.transaction(STORE_NAME, "readwrite");
  const store = tx.objectStore(STORE_NAME);
  await idbRequest(store.delete(key));
  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("idb delete tx failed"));
    tx.onabort = () => reject(tx.error ?? new Error("idb delete aborted"));
  });
}

async function idbClear(db: IDBDatabase): Promise<void> {
  const tx = db.transaction(STORE_NAME, "readwrite");
  const store = tx.objectStore(STORE_NAME);
  await idbRequest(store.clear());
  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("idb clear tx failed"));
    tx.onabort = () => reject(tx.error ?? new Error("idb clear aborted"));
  });
}

function readLegacyLocalStorage(key: StorageKey): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function removeLegacyLocalStorage(key: StorageKey): void {
  try {
    localStorage.removeItem(key);
  } catch {
    /* ignore */
  }
}

/**
 * LocalStorage → IndexedDB。IDB 書き込み成功したキーだけ旧キーを削除。
 * 失敗時は LocalStorage を残し、データ損失を避ける。
 */
async function migrateFromLocalStorage(db: IDBDatabase): Promise<void> {
  const removable: StorageKey[] = [];
  for (const key of allKeys()) {
    const legacy = readLegacyLocalStorage(key);
    if (legacy == null) continue;

    try {
      const existing = await idbGet(db, key);
      if (existing == null) {
        await idbPut(db, key, legacy);
      }
      // IDB に正本がある（新規書き込み成功 or 既存）ので旧キー削除可
      removable.push(key);
    } catch {
      // 失敗時は LocalStorage を残す
    }
  }
  for (const key of removable) {
    removeLegacyLocalStorage(key);
  }
}

async function hydrateFromIdb(db: IDBDatabase): Promise<void> {
  memory.clear();
  for (const key of allKeys()) {
    try {
      const value = await idbGet(db, key);
      if (value != null) {
        memory.set(key, value);
        continue;
      }
    } catch {
      /* fall through to LS */
    }
    const legacy = readLegacyLocalStorage(key);
    if (legacy != null) memory.set(key, legacy);
  }
}

function hydrateFromLocalStorageOnly(): void {
  memory.clear();
  for (const key of allKeys()) {
    const value = readLegacyLocalStorage(key);
    if (value != null) memory.set(key, value);
  }
}

function enqueueWrite(task: () => Promise<void>): void {
  writeChain = writeChain.then(task).catch(() => {
    /* 永続失敗はメモリ上の値を維持。次回起動で再試行機会あり */
  });
}

async function persistKey(key: StorageKey, value: string | null): Promise<void> {
  if (backend === "localStorage") {
    try {
      if (value == null) localStorage.removeItem(key);
      else localStorage.setItem(key, value);
    } catch {
      /* ignore quota etc. */
    }
    return;
  }
  const db = await openDatabase();
  if (value == null) await idbDelete(db, key);
  else await idbPut(db, key, value);
}

/** アプリ起動時に一度だけ呼ぶ。完了まで UI を動かさないこと。 */
export async function initStorage(): Promise<void> {
  if (ready) return;
  try {
    const db = await openDatabase();
    backend = "idb";
    await migrateFromLocalStorage(db);
    await hydrateFromIdb(db);
  } catch {
    backend = "localStorage";
    dbPromise = null;
    hydrateFromLocalStorageOnly();
  }
  ready = true;
}

export function isStorageReady(): boolean {
  return ready;
}

export function getStorageBackend(): Backend {
  return backend;
}

export function getStoredJson(key: StorageKey): string | null {
  if (!ready) return null;
  return memory.get(key) ?? null;
}

export function setStoredJson(key: StorageKey, value: string): void {
  if (!ready) return;
  memory.set(key, value);
  enqueueWrite(() => persistKey(key, value));
}

export function removeStoredJson(key: StorageKey): void {
  if (!ready) return;
  memory.delete(key);
  enqueueWrite(() => persistKey(key, null));
}

export function estimateStoredBytes(keys: StorageKey[] = allKeys()): number {
  let total = 0;
  for (const key of keys) {
    const value = memory.get(key);
    if (value != null) {
      total += (key.length + value.length) * 2;
    }
  }
  return total;
}

export function clearStorageKey(key: StorageKey): void {
  removeStoredJson(key);
}

export function clearAllAppStorage(): void {
  if (!ready) return;
  for (const key of allKeys()) {
    memory.delete(key);
    removeLegacyLocalStorage(key);
  }
  enqueueWrite(async () => {
    if (backend === "localStorage") {
      for (const key of allKeys()) {
        try {
          localStorage.removeItem(key);
        } catch {
          /* ignore */
        }
      }
      return;
    }
    const db = await openDatabase();
    await idbClear(db);
  });
}

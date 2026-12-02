/** LocalStorage キーと容量まわりの共通定義 */

export const STORAGE_KEYS = {
  master: "tcr.master.v1",
  settings: "tcr.settings.v1",
  history: "tcr.history.v1",
} as const;

export type StorageKey = (typeof STORAGE_KEYS)[keyof typeof STORAGE_KEYS];

/** ブラウザ LocalStorage の目安上限（実装／仕様の説明用。実容量は環境依存） */
export const LOCAL_STORAGE_SOFT_LIMIT_BYTES = 5 * 1024 * 1024;

export function estimateStoredBytes(keys: string[] = Object.values(STORAGE_KEYS)): number {
  let total = 0;
  for (const key of keys) {
    const value = localStorage.getItem(key);
    if (value != null) {
      // UTF-16 近似
      total += (key.length + value.length) * 2;
    }
  }
  return total;
}

export function clearStorageKey(key: StorageKey): void {
  localStorage.removeItem(key);
}

export function clearAllAppStorage(): void {
  for (const key of Object.values(STORAGE_KEYS)) {
    localStorage.removeItem(key);
  }
}

import { getStoredJson, removeStoredJson, setStoredJson, STORAGE_KEYS } from "./storage";
import type { CartLine } from "./cart";

export type PaymentMethod = "cash" | "cashless";

export interface PaymentLineSnapshot {
  jan: string;
  name: string;
  unitPrice: number;
  qty: number;
}

export interface PaymentRecord {
  id: string;
  at: string;
  method: PaymentMethod;
  total: number;
  itemCount: number;
  tender?: number;
  change?: number;
  lines: PaymentLineSnapshot[];
}

const MAX_RECORDS = 200;

function loadRaw(): PaymentRecord[] {
  try {
    const raw = getStoredJson(STORAGE_KEYS.history);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as PaymentRecord[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveRaw(records: PaymentRecord[]): void {
  setStoredJson(STORAGE_KEYS.history, JSON.stringify(records));
}

function snapshotLines(lines: CartLine[]): PaymentLineSnapshot[] {
  return lines.map((l) => ({
    jan: l.jan,
    name: l.name,
    unitPrice: l.unitPrice,
    qty: l.qty,
  }));
}

export function listPayments(limit = 50): PaymentRecord[] {
  return loadRaw().slice(0, limit);
}

export function recordPayment(input: {
  method: PaymentMethod;
  total: number;
  itemCount: number;
  lines: CartLine[];
  tender?: number;
  change?: number;
}): PaymentRecord {
  const record: PaymentRecord = {
    id: `pay_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    at: new Date().toISOString(),
    method: input.method,
    total: input.total,
    itemCount: input.itemCount,
    tender: input.tender,
    change: input.change,
    lines: snapshotLines(input.lines),
  };
  const next = [record, ...loadRaw()].slice(0, MAX_RECORDS);
  saveRaw(next);
  return record;
}

export function clearPaymentHistory(): void {
  removeStoredJson(STORAGE_KEYS.history);
}

export function paymentMethodLabel(method: PaymentMethod): string {
  return method === "cash" ? "現金" : "キャッシュレス";
}

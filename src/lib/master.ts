import { DEMO_JANS, normalizeAndValidate } from "./jan";
import { arbitraryPrice, plausiblePrice } from "./price";
import { getStoredJson, removeStoredJson, setStoredJson, STORAGE_KEYS } from "./storage";

export type PriceSource = "external" | "plausible" | "arbitrary" | "manual";
export type ProductSource =
  | "manual"
  | "openfoodfacts"
  | "yahoo"
  | "openlibrary"
  | "googlebooks"
  | "provisional"
  | "demo";

export interface Product {
  jan: string;
  name: string;
  price: number;
  price_source: PriceSource;
  provisional: boolean;
  source: ProductSource;
  updated_at: string;
}

export interface ManualProductInput {
  jan: string;
  name: string;
  price: number;
}

export type ManualSaveResult =
  | { ok: true; product: Product }
  | { ok: false; error: string };

function nowIso(): string {
  return new Date().toISOString();
}

function loadRaw(): Record<string, Product> {
  try {
    const raw = getStoredJson(STORAGE_KEYS.master);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, Product>;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function saveRaw(map: Record<string, Product>): void {
  setStoredJson(STORAGE_KEYS.master, JSON.stringify(map));
}

export function seedDemoProducts(): void {
  const map = loadRaw();
  let changed = false;
  for (const d of DEMO_JANS) {
    if (!map[d.jan]) {
      map[d.jan] = {
        jan: d.jan,
        name: d.name,
        price: d.price,
        price_source: "manual",
        provisional: false,
        source: "demo",
        updated_at: nowIso(),
      };
      changed = true;
    }
  }
  if (changed) saveRaw(map);
}

export function getProduct(jan: string): Product | null {
  const map = loadRaw();
  return map[jan] ?? null;
}

const SAVED_LOOKUP_SOURCES: ReadonlySet<ProductSource> = new Set([
  "yahoo",
  "openfoodfacts",
  "openlibrary",
  "googlebooks",
]);

/** 実名があり、プロキシ不通でも仮商品に戻さない */
export function isLookupReadyProduct(
  product: Product | null | undefined,
): product is Product {
  if (!product || product.provisional) return false;
  const name = product.name.trim();
  return Boolean(name) && name !== "未登録商品";
}

/** 外部照会で保存した名前・価格か（控えめな「保存データ」表示用） */
export function isSavedLookupProduct(
  product: Product | null | undefined,
): boolean {
  return isLookupReadyProduct(product) && SAVED_LOOKUP_SOURCES.has(product.source);
}

export function upsertProduct(product: Product): Product {
  const map = loadRaw();
  const next = { ...product, updated_at: nowIso() };
  map[product.jan] = next;
  saveRaw(map);
  return next;
}

export function createProvisional(jan: string): Product {
  const price = plausiblePrice(jan);
  return upsertProduct({
    jan,
    name: "未登録商品",
    price,
    price_source: "plausible",
    provisional: true,
    source: "provisional",
    updated_at: nowIso(),
  });
}

export function applyEnrichment(
  jan: string,
  patch: { name?: string; price?: number; source?: ProductSource },
): Product | null {
  const current = getProduct(jan) ?? createProvisional(jan);
  const next: Product = { ...current };

  if (patch.name && patch.name.trim()) {
    next.name = patch.name.trim().slice(0, 40);
  }
  if (typeof patch.price === "number" && patch.price > 0) {
    next.price = Math.round(patch.price);
    next.price_source = "external";
  } else if (next.price_source === "plausible" || next.provisional) {
    // 名前だけ来た場合も価格はそれっぽい／適当を維持
    if (!next.price) {
      next.price = arbitraryPrice(jan);
      next.price_source = "arbitrary";
    }
  }
  if (patch.source) next.source = patch.source;
  if (patch.name || patch.price) {
    next.provisional = false;
  }
  return upsertProduct(next);
}

export function listProducts(): Product[] {
  return Object.values(loadRaw()).sort((a, b) =>
    a.updated_at < b.updated_at ? 1 : -1,
  );
}

export function deleteProduct(jan: string): boolean {
  const map = loadRaw();
  if (!map[jan]) return false;
  delete map[jan];
  saveRaw(map);
  return true;
}

export function clearMaster(): void {
  removeStoredJson(STORAGE_KEYS.master);
}

/** 保護者マスタ編集: 追加／上書き（JAN は正規化＋CD 検証） */
export function saveManualProduct(input: ManualProductInput): ManualSaveResult {
  const janResult = normalizeAndValidate(input.jan);
  if (!janResult.ok) {
    const message =
      janResult.reason === "bad_check_digit"
        ? "JAN のチェックディジットが合いません"
        : janResult.reason === "bad_length"
          ? "JAN の桁数が正しくありません"
          : "JAN を正しく入力してください";
    return { ok: false, error: message };
  }

  const name = input.name.trim().slice(0, 40);
  if (!name) {
    return { ok: false, error: "商品名を入力してください" };
  }

  const price = Math.round(Number(input.price));
  if (!Number.isFinite(price) || price < 0) {
    return { ok: false, error: "価格は 0 以上の整数で入力してください" };
  }

  const product = upsertProduct({
    jan: janResult.normalized,
    name,
    price,
    price_source: "manual",
    provisional: false,
    source: "manual",
    updated_at: nowIso(),
  });
  return { ok: true, product };
}

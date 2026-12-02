import { DEMO_JANS } from "./jan";
import { arbitraryPrice, plausiblePrice } from "./price";

export type PriceSource = "external" | "plausible" | "arbitrary" | "manual";
export type ProductSource =
  | "manual"
  | "openfoodfacts"
  | "yahoo"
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

const STORAGE_KEY = "tcr.master.v1";

function nowIso(): string {
  return new Date().toISOString();
}

function loadRaw(): Record<string, Product> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, Product>;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function saveRaw(map: Record<string, Product>): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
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
    name: "わからない商品",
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

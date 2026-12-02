import { applyEnrichment, type Product } from "./master";
import type { AppSettings } from "./settings";

export interface EnrichResult {
  name?: string;
  price?: number;
  source?: "openfoodfacts" | "yahoo";
}

/**
 * 外部商品補助（無料範囲）。
 * - apiBaseUrl あり: 宅内プロキシ（Yahoo 第一・名前＋価格 → OFF 補助）
 * - apiBaseUrl 空: Open Food Facts をブラウザから直接（キー不要・主に食品名）
 * - Amazon / バーコードどころ / モノサーチ自動取得は使わない
 */
export async function enrichProduct(
  jan: string,
  settings: AppSettings,
): Promise<Product | null> {
  if (!settings.enrichmentEnabled) return null;

  let result: EnrichResult | null = null;

  if (settings.apiBaseUrl.trim()) {
    result = await fetchViaProxy(settings.apiBaseUrl.trim(), jan);
  }

  if (!result) {
    result = await fetchOpenFoodFacts(jan);
  }

  if (!result || (!result.name && !result.price)) return null;

  return applyEnrichment(jan, {
    name: result.name,
    price: result.price,
    source: result.source ?? "openfoodfacts",
  });
}

async function fetchViaProxy(
  base: string,
  jan: string,
): Promise<EnrichResult | null> {
  try {
    const url = new URL("/api/lookup", base.endsWith("/") ? base : `${base}/`);
    url.searchParams.set("jan", jan);
    const res = await fetch(url.toString(), {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      name?: string;
      price?: number;
      source?: "openfoodfacts" | "yahoo";
    };
    return {
      name: data.name,
      price: data.price,
      source: data.source,
    };
  } catch {
    return null;
  }
}

async function fetchOpenFoodFacts(jan: string): Promise<EnrichResult | null> {
  try {
    const res = await fetch(
      `https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(jan)}.json`,
      {
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(4000),
      },
    );
    if (!res.ok) return null;
    const data = (await res.json()) as {
      status?: number;
      product?: {
        product_name?: string;
        product_name_ja?: string;
        product_name_en?: string;
      };
    };
    if (data.status !== 1 || !data.product) return null;
    const name =
      data.product.product_name_ja ||
      data.product.product_name ||
      data.product.product_name_en;
    if (!name) return null;
    return { name, source: "openfoodfacts" };
  } catch {
    return null;
  }
}

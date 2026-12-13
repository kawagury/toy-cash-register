import { applyEnrichment, type Product, type ProductSource } from "./master";
import {
  cjkScore,
  formatBookName,
  isIsbn13Book,
  normalizeIsbn,
} from "./isbn";
import type { AppSettings } from "./settings";

/** プロキシは桁揺れ・Yahoo二段・リトライで長くなり得る */
const PROXY_LOOKUP_TIMEOUT_MS = 25_000;
/** ブラウザ直の外部 API */
const DIRECT_LOOKUP_TIMEOUT_MS = 8_000;

export type EnrichSource =
  | "openfoodfacts"
  | "yahoo"
  | "openlibrary"
  | "googlebooks";

export interface EnrichResult {
  name?: string;
  price?: number;
  source?: EnrichSource;
  /** プロキシが価格を仮埋めしたとき true */
  priceEstimated?: boolean;
}

/**
 * 外部商品補助（無料範囲）。
 * - apiBaseUrl あり: 宅内プロキシ（Yahoo 第一・名前＋価格 → ISBN 本 → OFF 補助）
 * - apiBaseUrl 空:
 *   - ISBN（978/979 の13桁）: Open Library → Google Books（いずれもキー不要・名前）
 *   - それ以外: Open Food Facts（キー不要・主に食品名）
 * - Amazon / バーコードどころ / モノサーチ自動取得は使わない
 *
 * Client ID 不要で動く経路:
 * 1) 宅内 API URL 空＋外部DB補助 ON → ISBN は Open Library／Google Books、他は OFF
 * 2) プロキシ起動でも YAHOO_CLIENT_ID 未設定 → プロキシが ISBN／OFF のみ返す（Yahoo スキップ）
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
    result = await fetchDirectFallback(jan);
  }

  if (!result || (!result.name && !result.price)) return null;

  const source = (result.source ?? "openfoodfacts") as ProductSource;
  return applyEnrichment(jan, {
    name: result.name,
    price: result.price,
    source,
  });
}

async function fetchDirectFallback(jan: string): Promise<EnrichResult | null> {
  if (isIsbn13Book(jan)) {
    const book = await fetchBookByIsbn(jan);
    if (book) return book;
    return null;
  }
  return fetchOpenFoodFacts(jan);
}

async function fetchViaProxy(
  base: string,
  jan: string,
): Promise<EnrichResult | null> {
  try {
    // health と同じく相対パス（先頭 / だとベースのパス部分が落ちる）
    const root = base.endsWith("/") ? base : `${base}/`;
    const url = new URL("api/lookup", root);
    url.searchParams.set("jan", jan);
    const res = await fetch(url.toString(), {
      headers: { Accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(PROXY_LOOKUP_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      name?: string;
      price?: number;
      source?: EnrichSource;
      priceEstimated?: boolean;
    };
    const price =
      typeof data.price === "number" && data.price > 0
        ? Math.round(data.price)
        : undefined;
    // 名前または価格のどちらかがあれば適用（仮価格含む）
    if (!data.name && price == null) return null;
    return {
      name: data.name,
      price,
      source: data.source,
      priceEstimated: Boolean(data.priceEstimated),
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
        signal: AbortSignal.timeout(DIRECT_LOOKUP_TIMEOUT_MS),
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

/** Open Library 優先、だめなら Google Books。日本語タイトルがあれば優先採用 */
export async function fetchBookByIsbn(
  isbnOrJan: string,
): Promise<EnrichResult | null> {
  const isbn = normalizeIsbn(isbnOrJan) ?? (isIsbn13Book(isbnOrJan) ? isbnOrJan : null);
  if (!isbn) return null;

  const ol = await fetchOpenLibrary(isbn);
  const gb = ol && cjkScore(ol.name ?? "") > 0 ? null : await fetchGoogleBooks(isbn);

  if (ol && gb) {
    const olScore = cjkScore(ol.name ?? "");
    const gbScore = cjkScore(gb.name ?? "");
    return gbScore > olScore ? gb : ol;
  }
  return ol ?? gb;
}

async function fetchOpenLibrary(isbn: string): Promise<EnrichResult | null> {
  try {
    // search.json は CORS 向き（/isbn/{id}.json は 302 リダイレクト）
    const url = new URL("https://openlibrary.org/search.json");
    url.searchParams.set("isbn", isbn);
    url.searchParams.set("fields", "title,author_name");
    url.searchParams.set("limit", "1");
    const res = await fetch(url.toString(), {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(DIRECT_LOOKUP_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      docs?: Array<{ title?: string; author_name?: string[] }>;
    };
    const doc = data.docs?.[0];
    if (!doc?.title) return null;
    const name = formatBookName(doc.title, doc.author_name);
    if (!name) return null;
    return { name, source: "openlibrary" };
  } catch {
    return null;
  }
}

async function fetchGoogleBooks(isbn: string): Promise<EnrichResult | null> {
  try {
    // API キー不要（匿名枠・レート制限あり）。キーは使わない
    const url = new URL("https://www.googleapis.com/books/v1/volumes");
    url.searchParams.set("q", `isbn:${isbn}`);
    url.searchParams.set("maxResults", "1");
    const res = await fetch(url.toString(), {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(DIRECT_LOOKUP_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      items?: Array<{
        volumeInfo?: {
          title?: string;
          authors?: string[];
        };
      }>;
    };
    const info = data.items?.[0]?.volumeInfo;
    if (!info?.title) return null;
    const name = formatBookName(info.title, info.authors);
    if (!name) return null;
    return { name, source: "googlebooks" };
  } catch {
    return null;
  }
}

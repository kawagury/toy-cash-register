#!/usr/bin/env node
/**
 * ToyCashRegister 宅内 lookup プロキシ
 * - Yahoo!ショッピング商品検索 v3（YAHOO_CLIENT_ID があるとき・価格付き）
 *   - jan_code → 空なら query=JAN 再検索、桁揺れ・タイムアウト時1回リトライ
 * - ISBN（978/979）: Open Library → Google Books（キー不要・名前）
 * - Open Food Facts（名前補助・非 ISBN）
 * - 価格が取れない場合は仮価格（既定 100 円・priceEstimated）
 * Secrets は環境変数のみ。GitHub / Pages には置かない。
 *
 * Client ID 不要: YAHOO_CLIENT_ID 未設定でも ISBN／OFF は応答する。
 */

import http from "node:http";
import { URL } from "node:url";

const PORT = Number(process.env.PORT || 8787);
const YAHOO_CLIENT_ID = process.env.YAHOO_CLIENT_ID || "";
const CORS_ORIGIN = process.env.CORS_ORIGIN || "*";
const LOOKUP_TIMEOUT_MS = Number(process.env.LOOKUP_TIMEOUT_SEC || 8) * 1000;
const YAHOO_TIMEOUT_MS = Number(
  process.env.YAHOO_TIMEOUT_SEC || process.env.LOOKUP_TIMEOUT_SEC || 8,
) * 1000;
const ESTIMATED_PRICE_YEN = Math.max(
  1,
  Number(process.env.ESTIMATED_PRICE_YEN || 100) || 100,
);

const JAN_RE = /^\d{8}$|^\d{12}$|^\d{13}$/;

/** 数字だけ残し、GTIN-14（先頭0）は EAN-13 へ揃える */
function normalizeJanDigits(raw) {
  const jan = String(raw || "").replace(/\D/g, "");
  if (jan.length === 14 && jan.startsWith("0")) return jan.slice(1);
  return jan;
}

function sendJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": CORS_ORIGIN,
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Allow-Headers": "Accept, Content-Type",
    "Cache-Control": "no-store",
  });
  res.end(payload);
}

function isIsbn13Book(jan) {
  return /^97[89]\d{10}$/.test(jan);
}

function janVariants(jan) {
  /** 桁揺れ候補（入力そのもの → 12↔13 先頭0） */
  const out = [];
  const seen = new Set();
  const add = (value) => {
    if (value && !seen.has(value) && JAN_RE.test(value)) {
      seen.add(value);
      out.push(value);
    }
  };
  add(jan);
  if (jan.length === 13 && jan.startsWith("0")) add(jan.slice(1));
  if (jan.length === 12) add(`0${jan}`);
  return out;
}

function cjkScore(text) {
  return (String(text).match(/[\u3040-\u30ff\u3400-\u9fff]/g) || []).length;
}

function formatBookName(title, authors) {
  const t = String(title || "")
    .replace(/\s+/g, " ")
    .trim();
  if (!t) return "";
  const author = Array.isArray(authors)
    ? authors.map((a) => String(a || "").trim()).find(Boolean)
    : "";
  if (author) {
    const combined = `${t}（${author}）`;
    if (combined.length <= 40) return combined;
  }
  return t.slice(0, 40);
}

function isTimeoutError(err) {
  if (!err) return false;
  if (err.name === "TimeoutError" || err.name === "AbortError") return true;
  const msg = String(err.message || err);
  return /timed? ?out|aborted/i.test(msg);
}

async function fetchJson(url, timeoutMs, { retries = 0 } = {}) {
  const attempts = Math.max(0, retries) + 1;
  for (let i = 0; i < attempts; i++) {
    try {
      const res = await fetch(url, {
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) return null;
      return await res.json();
    } catch (err) {
      if (isTimeoutError(err) && i + 1 < attempts) continue;
      if (isTimeoutError(err)) return null;
      return null;
    }
  }
  return null;
}

function withEstimatedPrice(result) {
  if (!result) return null;
  const priceN = Number(result.price);
  if (Number.isFinite(priceN) && priceN > 0) {
    return { ...result, price: Math.round(priceN) };
  }
  return {
    ...result,
    price: ESTIMATED_PRICE_YEN,
    priceEstimated: true,
  };
}

function parseYahooHits(data) {
  const hits = Array.isArray(data?.hits) ? data.hits : [];
  if (hits.length === 0) return null;

  const names = [];
  const priced = [];
  for (const h of hits) {
    const name = String(h?.name || "")
      .replace(/\s+/g, " ")
      .trim();
    if (!name) continue;
    names.push(name);
    const price = Number(h?.price);
    if (Number.isFinite(price) && price > 0) {
      priced.push({ name, price });
    }
  }

  if (priced.length > 0) {
    priced.sort((a, b) => a.price - b.price);
    const mid = priced[Math.floor(priced.length / 2)];
    return {
      name: mid.name.slice(0, 40),
      price: Math.round(mid.price),
      source: "yahoo",
    };
  }
  if (names.length > 0) {
    return { name: names[0].slice(0, 40), source: "yahoo" };
  }
  return null;
}

async function lookupYahooOnce(jan, mode) {
  if (!YAHOO_CLIENT_ID) return null;
  const url = new URL(
    "https://shopping.yahooapis.jp/ShoppingWebService/V3/itemSearch",
  );
  url.searchParams.set("appid", YAHOO_CLIENT_ID);
  url.searchParams.set("results", "5");
  if (mode === "jan_code") {
    url.searchParams.set("jan_code", jan);
  } else {
    url.searchParams.set("query", jan);
  }
  const data = await fetchJson(url, YAHOO_TIMEOUT_MS, { retries: 1 });
  return parseYahooHits(data);
}

async function lookupYahoo(jan) {
  if (!YAHOO_CLIENT_ID) return null;
  const variants = janVariants(jan);
  for (const mode of ["jan_code", "query"]) {
    for (const candidate of variants) {
      try {
        const hit = await lookupYahooOnce(candidate, mode);
        if (hit) return withEstimatedPrice(hit);
      } catch {
        // 次候補へ
      }
    }
  }
  return null;
}

async function lookupOpenLibrary(isbn) {
  const url = new URL("https://openlibrary.org/search.json");
  url.searchParams.set("isbn", isbn);
  url.searchParams.set("fields", "title,author_name");
  url.searchParams.set("limit", "1");
  const data = await fetchJson(url, LOOKUP_TIMEOUT_MS);
  const doc = Array.isArray(data?.docs) ? data.docs[0] : null;
  if (!doc?.title) return null;
  const name = formatBookName(doc.title, doc.author_name);
  if (!name) return null;
  return { name, source: "openlibrary" };
}

async function lookupGoogleBooks(isbn) {
  const url = new URL("https://www.googleapis.com/books/v1/volumes");
  url.searchParams.set("q", `isbn:${isbn}`);
  url.searchParams.set("maxResults", "1");
  const data = await fetchJson(url, LOOKUP_TIMEOUT_MS);
  const info = Array.isArray(data?.items) ? data.items[0]?.volumeInfo : null;
  if (!info?.title) return null;
  const name = formatBookName(info.title, info.authors);
  if (!name) return null;
  return { name, source: "googlebooks" };
}

async function lookupBook(isbn) {
  let ol = null;
  try {
    ol = await lookupOpenLibrary(isbn);
  } catch {
    // continue
  }
  let gb = null;
  if (!(ol && cjkScore(ol.name) > 0)) {
    try {
      gb = await lookupGoogleBooks(isbn);
    } catch {
      // continue
    }
  }
  if (ol && gb) {
    return withEstimatedPrice(
      cjkScore(gb.name) > cjkScore(ol.name) ? gb : ol,
    );
  }
  return withEstimatedPrice(ol || gb);
}

async function lookupOff(jan) {
  const data = await fetchJson(
    `https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(jan)}.json`,
    LOOKUP_TIMEOUT_MS,
  );
  if (data?.status !== 1 || !data.product) return null;
  const name =
    data.product.product_name_ja ||
    data.product.product_name ||
    data.product.product_name_en;
  if (!name) return null;
  return withEstimatedPrice({
    name: String(name).slice(0, 40),
    source: "openfoodfacts",
  });
}

async function handleLookup(jan) {
  try {
    const yahoo = await lookupYahoo(jan);
    if (yahoo) return yahoo;
  } catch {
    // continue
  }

  const variants = janVariants(jan);
  for (const candidate of variants) {
    if (isIsbn13Book(candidate)) {
      try {
        const book = await lookupBook(candidate);
        if (book) return book;
      } catch {
        // continue
      }
      continue;
    }
    try {
      const off = await lookupOff(candidate);
      if (off) return off;
    } catch {
      // continue
    }
  }
  return null;
}

const server = http.createServer(async (req, res) => {
  if (req.method === "OPTIONS") {
    sendJson(res, 204, {});
    return;
  }

  const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);

  if (req.method === "GET" && url.pathname === "/health") {
    sendJson(res, 200, {
      ok: true,
      yahoo: Boolean(YAHOO_CLIENT_ID),
      books: true,
    });
    return;
  }

  if (req.method === "GET" && url.pathname === "/api/lookup") {
    const jan = normalizeJanDigits(url.searchParams.get("jan") || "");
    if (!JAN_RE.test(jan)) {
      sendJson(res, 400, { error: "invalid_jan" });
      return;
    }
    const result = await handleLookup(jan);
    if (!result) {
      sendJson(res, 404, {
        error: "not_found",
        message:
          "該当する商品が見つかりませんでした（プロキシ自体は正常です）",
      });
      return;
    }
    sendJson(res, 200, result);
    return;
  }

  if (req.method === "GET" && (url.pathname === "/" || url.pathname === "")) {
    sendJson(res, 200, {
      service: "toy-cash-register-docker-proxy",
      ok: true,
      endpoints: {
        health: "GET /health",
        lookup: "GET /api/lookup?jan=...",
      },
      note:
        "商品が見つからない lookup は 404 を返します（プロキシ異常ではありません）。起動確認は /health を使ってください。",
    });
    return;
  }

  sendJson(res, 404, {
    error: "not_found",
    message: "未知のパスです。GET / または GET /health を確認してください。",
  });
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(
    `[tcr-proxy] listening on :${PORT} yahoo=${Boolean(YAHOO_CLIENT_ID)} books=true ` +
      `timeout=${LOOKUP_TIMEOUT_MS / 1000}s estimated¥=${ESTIMATED_PRICE_YEN}`,
  );
});

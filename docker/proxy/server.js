#!/usr/bin/env node
/**
 * ToyCashRegister 宅内 lookup プロキシ
 * - Yahoo!ショッピング商品検索 v3（YAHOO_CLIENT_ID があるとき・価格付き）
 * - ISBN（978/979）: Open Library → Google Books（キー不要・名前）
 * - Open Food Facts（名前補助・非 ISBN）
 * Secrets は環境変数のみ。GitHub / Pages には置かない。
 *
 * Client ID 不要: YAHOO_CLIENT_ID 未設定でも ISBN／OFF は応答する。
 */

import http from "node:http";
import { URL } from "node:url";

const PORT = Number(process.env.PORT || 8787);
const YAHOO_CLIENT_ID = process.env.YAHOO_CLIENT_ID || "";
const CORS_ORIGIN = process.env.CORS_ORIGIN || "*";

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

async function lookupYahoo(jan) {
  if (!YAHOO_CLIENT_ID) return null;
  const url = new URL(
    "https://shopping.yahooapis.jp/ShoppingWebService/V3/itemSearch",
  );
  url.searchParams.set("appid", YAHOO_CLIENT_ID);
  url.searchParams.set("jan_code", jan);
  url.searchParams.set("results", "5");
  const res = await fetch(url, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(4000),
  });
  if (!res.ok) return null;
  const data = await res.json();
  const hits = Array.isArray(data.hits) ? data.hits : [];
  if (hits.length === 0) return null;

  const priced = hits
    .map((h) => ({
      name: String(h.name || "").replace(/\s+/g, " ").trim(),
      price: Number(h.price),
    }))
    .filter((h) => h.name && Number.isFinite(h.price) && h.price > 0)
    .sort((a, b) => a.price - b.price);

  if (priced.length === 0) return null;
  const mid = priced[Math.floor(priced.length / 2)];
  const name = mid.name.slice(0, 40);
  return { name, price: Math.round(mid.price), source: "yahoo" };
}

async function lookupOpenLibrary(isbn) {
  const url = new URL("https://openlibrary.org/search.json");
  url.searchParams.set("isbn", isbn);
  url.searchParams.set("fields", "title,author_name");
  url.searchParams.set("limit", "1");
  const res = await fetch(url, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(4000),
  });
  if (!res.ok) return null;
  const data = await res.json();
  const doc = Array.isArray(data.docs) ? data.docs[0] : null;
  if (!doc?.title) return null;
  const name = formatBookName(doc.title, doc.author_name);
  if (!name) return null;
  return { name, source: "openlibrary" };
}

async function lookupGoogleBooks(isbn) {
  const url = new URL("https://www.googleapis.com/books/v1/volumes");
  url.searchParams.set("q", `isbn:${isbn}`);
  url.searchParams.set("maxResults", "1");
  const res = await fetch(url, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(4000),
  });
  if (!res.ok) return null;
  const data = await res.json();
  const info = Array.isArray(data.items) ? data.items[0]?.volumeInfo : null;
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
    return cjkScore(gb.name) > cjkScore(ol.name) ? gb : ol;
  }
  return ol || gb;
}

async function lookupOff(jan) {
  const res = await fetch(
    `https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(jan)}.json`,
    {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(4000),
    },
  );
  if (!res.ok) return null;
  const data = await res.json();
  if (data.status !== 1 || !data.product) return null;
  const name =
    data.product.product_name_ja ||
    data.product.product_name ||
    data.product.product_name_en;
  if (!name) return null;
  return { name: String(name).slice(0, 40), source: "openfoodfacts" };
}

async function handleLookup(jan) {
  try {
    const yahoo = await lookupYahoo(jan);
    if (yahoo) return yahoo;
  } catch {
    // continue
  }
  if (isIsbn13Book(jan)) {
    try {
      const book = await lookupBook(jan);
      if (book) return book;
    } catch {
      // continue
    }
    return null;
  }
  try {
    const off = await lookupOff(jan);
    if (off) return off;
  } catch {
    // continue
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
    const jan = (url.searchParams.get("jan") || "").replace(/\D/g, "");
    if (!/^\d{8}$|^\d{12}$|^\d{13}$/.test(jan)) {
      sendJson(res, 400, { error: "invalid_jan" });
      return;
    }
    const result = await handleLookup(jan);
    if (!result) {
      sendJson(res, 404, { error: "not_found" });
      return;
    }
    sendJson(res, 200, result);
    return;
  }

  sendJson(res, 404, { error: "not_found" });
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(
    `[tcr-proxy] listening on :${PORT} yahoo=${Boolean(YAHOO_CLIENT_ID)} books=true`,
  );
});

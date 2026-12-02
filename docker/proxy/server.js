#!/usr/bin/env node
/**
 * ToyCashRegister 宅内 lookup プロキシ
 * - Yahoo!ショッピング商品検索 v3（YAHOO_CLIENT_ID 必須で価格付き）
 * - Open Food Facts（名前補助）
 * Secrets は環境変数のみ。GitHub / Pages には置かない。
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

  // 極端な最安/最高を避け、中央寄りの価格を採用
  const priced = hits
    .map((h) => ({
      name: String(h.name || "").replace(/\s+/g, " ").trim(),
      price: Number(h.price),
    }))
    .filter((h) => h.name && Number.isFinite(h.price) && h.price > 0)
    .sort((a, b) => a.price - b.price);

  if (priced.length === 0) return null;
  const mid = priced[Math.floor(priced.length / 2)];
  // 出品タイトルは長いので短く切る
  const name = mid.name.slice(0, 40);
  return { name, price: Math.round(mid.price), source: "yahoo" };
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
  // Yahoo 優先（価格付き）、だめなら OFF
  try {
    const yahoo = await lookupYahoo(jan);
    if (yahoo) return yahoo;
  } catch {
    // continue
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
  console.log(`[tcr-proxy] listening on :${PORT} yahoo=${Boolean(YAHOO_CLIENT_ID)}`);
});

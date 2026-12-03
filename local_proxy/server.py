#!/usr/bin/env python3
"""
ToyCashRegister ローカル lookup プロキシ（標準ライブラリのみ）

docker/proxy と同 API:
  GET /health
  GET /api/lookup?jan=...

優先順位:
  1. Yahoo（Client ID があるとき・名前＋価格）
  2. ISBN（978/979）なら Open Library → Google Books（キー不要）
  3. 非 ISBN なら Open Food Facts

Client ID の優先順位:
  1. 環境変数 YAHOO_CLIENT_ID
  2. ローカル設定ファイル（既定: local_proxy/config.local.json ※gitignore）
  3. 起動時の対話入力（空 Enter なら Yahoo なし＝書籍／OFF のみ）
"""

from __future__ import annotations

import json
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

PORT = int(os.environ.get("PORT", "8787"))
HOST = os.environ.get("HOST", "127.0.0.1")
CORS_ORIGIN = os.environ.get("CORS_ORIGIN", "*")
YAHOO_TIMEOUT_SEC = 4.0
LOOKUP_TIMEOUT_SEC = 4.0

PACKAGE_DIR = Path(__file__).resolve().parent
DEFAULT_CONFIG_PATH = PACKAGE_DIR / "config.local.json"
JAN_RE = re.compile(r"^\d{8}$|^\d{12}$|^\d{13}$")
ISBN13_BOOK_RE = re.compile(r"^97[89]\d{10}$")
CJK_RE = re.compile(r"[\u3040-\u30ff\u3400-\u9fff]")

_yahoo_client_id = ""


def _load_config_file(path: Path) -> dict[str, Any]:
    if not path.is_file():
        return {}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except (OSError, json.JSONDecodeError) as exc:
        print(f"[tcr-proxy] config read failed ({path}): {exc}", file=sys.stderr)
        return {}


def resolve_yahoo_client_id(
    *,
    config_path: Path = DEFAULT_CONFIG_PATH,
    interactive: bool = True,
) -> str:
    env_id = (os.environ.get("YAHOO_CLIENT_ID") or "").strip()
    if env_id:
        return env_id

    cfg = _load_config_file(config_path)
    file_id = str(cfg.get("yahoo_client_id") or cfg.get("YAHOO_CLIENT_ID") or "").strip()
    if file_id:
        return file_id

    if interactive and sys.stdin.isatty():
        try:
            entered = input(
                "Yahoo Client ID（空 Enter でスキップ＝書籍API／Open Food Facts のみ）: "
            ).strip()
        except EOFError:
            entered = ""
        return entered

    return ""


def _http_get_json(url: str, timeout: float) -> Any | None:
    req = urllib.request.Request(url, headers={"Accept": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as res:
            if res.status != 200:
                return None
            return json.loads(res.read().decode("utf-8"))
    except (urllib.error.URLError, urllib.error.HTTPError, TimeoutError, json.JSONDecodeError, OSError):
        return None


def _cjk_score(text: str) -> int:
    return len(CJK_RE.findall(text or ""))


def _format_book_name(title: str, authors: list[str] | None) -> str:
    t = re.sub(r"\s+", " ", str(title or "")).strip()
    if not t:
        return ""
    author = ""
    if authors:
        for a in authors:
            a = str(a or "").strip()
            if a:
                author = a
                break
    if author:
        combined = f"{t}（{author}）"
        if len(combined) <= 40:
            return combined
    return t[:40]


def lookup_yahoo(jan: str, client_id: str) -> dict[str, Any] | None:
    if not client_id:
        return None
    params = urllib.parse.urlencode(
        {
            "appid": client_id,
            "jan_code": jan,
            "results": "5",
        }
    )
    url = (
        "https://shopping.yahooapis.jp/ShoppingWebService/V3/itemSearch"
        f"?{params}"
    )
    data = _http_get_json(url, YAHOO_TIMEOUT_SEC)
    if not isinstance(data, dict):
        return None
    hits = data.get("hits")
    if not isinstance(hits, list) or not hits:
        return None

    priced: list[dict[str, Any]] = []
    for hit in hits:
        if not isinstance(hit, dict):
            continue
        name = re.sub(r"\s+", " ", str(hit.get("name") or "")).strip()
        try:
            price = float(hit.get("price"))
        except (TypeError, ValueError):
            continue
        if name and price > 0:
            priced.append({"name": name, "price": price})

    if not priced:
        return None
    priced.sort(key=lambda h: h["price"])
    mid = priced[len(priced) // 2]
    return {
        "name": mid["name"][:40],
        "price": int(round(mid["price"])),
        "source": "yahoo",
    }


def lookup_open_library(isbn: str) -> dict[str, Any] | None:
    params = urllib.parse.urlencode(
        {"isbn": isbn, "fields": "title,author_name", "limit": "1"}
    )
    data = _http_get_json(
        f"https://openlibrary.org/search.json?{params}", LOOKUP_TIMEOUT_SEC
    )
    if not isinstance(data, dict):
        return None
    docs = data.get("docs")
    if not isinstance(docs, list) or not docs:
        return None
    doc = docs[0]
    if not isinstance(doc, dict):
        return None
    title = doc.get("title")
    if not title:
        return None
    authors = doc.get("author_name")
    author_list = authors if isinstance(authors, list) else None
    name = _format_book_name(str(title), author_list)
    if not name:
        return None
    return {"name": name, "source": "openlibrary"}


def lookup_google_books(isbn: str) -> dict[str, Any] | None:
    params = urllib.parse.urlencode({"q": f"isbn:{isbn}", "maxResults": "1"})
    data = _http_get_json(
        f"https://www.googleapis.com/books/v1/volumes?{params}", LOOKUP_TIMEOUT_SEC
    )
    if not isinstance(data, dict):
        return None
    items = data.get("items")
    if not isinstance(items, list) or not items:
        return None
    volume = items[0]
    if not isinstance(volume, dict):
        return None
    info = volume.get("volumeInfo")
    if not isinstance(info, dict):
        return None
    title = info.get("title")
    if not title:
        return None
    authors = info.get("authors")
    author_list = authors if isinstance(authors, list) else None
    name = _format_book_name(str(title), author_list)
    if not name:
        return None
    return {"name": name, "source": "googlebooks"}


def lookup_book(isbn: str) -> dict[str, Any] | None:
    ol = lookup_open_library(isbn)
    gb = None
    if not (ol and _cjk_score(str(ol.get("name") or "")) > 0):
        gb = lookup_google_books(isbn)
    if ol and gb:
        if _cjk_score(str(gb.get("name") or "")) > _cjk_score(str(ol.get("name") or "")):
            return gb
        return ol
    return ol or gb


def lookup_off(jan: str) -> dict[str, Any] | None:
    url = f"https://world.openfoodfacts.org/api/v2/product/{urllib.parse.quote(jan)}.json"
    data = _http_get_json(url, LOOKUP_TIMEOUT_SEC)
    if not isinstance(data, dict) or data.get("status") != 1:
        return None
    product = data.get("product")
    if not isinstance(product, dict):
        return None
    name = (
        product.get("product_name_ja")
        or product.get("product_name")
        or product.get("product_name_en")
    )
    if not name:
        return None
    return {"name": str(name)[:40], "source": "openfoodfacts"}


def handle_lookup(jan: str, client_id: str) -> dict[str, Any] | None:
    try:
        yahoo = lookup_yahoo(jan, client_id)
        if yahoo:
            return yahoo
    except Exception:
        pass

    if ISBN13_BOOK_RE.match(jan):
        try:
            book = lookup_book(jan)
            if book:
                return book
        except Exception:
            pass
        return None

    try:
        off = lookup_off(jan)
        if off:
            return off
    except Exception:
        pass
    return None


class ProxyHandler(BaseHTTPRequestHandler):
    server_version = "TcrLocalProxy/0.7"

    def log_message(self, fmt: str, *args: Any) -> None:
        sys.stderr.write("%s - %s\n" % (self.address_string(), fmt % args))

    def _send_json(self, status: int, body: dict[str, Any]) -> None:
        payload = json.dumps(body, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Access-Control-Allow-Origin", CORS_ORIGIN)
        self.send_header("Access-Control-Allow-Methods", "GET, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Accept, Content-Type")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(payload)

    def do_OPTIONS(self) -> None:  # noqa: N802
        self._send_json(204, {})

    def do_GET(self) -> None:  # noqa: N802
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path or "/"
        qs = urllib.parse.parse_qs(parsed.query)

        if path in ("/", ""):
            # ブラウザでベース URL を開いたときに「壊れている」と誤解されないよう案内を返す
            self._send_json(
                200,
                {
                    "service": "toy-cash-register-local-proxy",
                    "ok": True,
                    "endpoints": {
                        "health": "GET /health",
                        "lookup": "GET /api/lookup?jan=...",
                    },
                    "note": (
                        "商品が見つからない lookup は 404 を返します"
                        "（プロキシ異常ではありません）。"
                        "起動確認は /health を使ってください。"
                    ),
                },
            )
            return

        if path == "/health":
            self._send_json(
                200,
                {
                    "ok": True,
                    "yahoo": bool(_yahoo_client_id),
                    "books": True,
                },
            )
            return

        if path == "/api/lookup":
            raw = (qs.get("jan") or [""])[0]
            jan = re.sub(r"\D", "", raw)
            if not JAN_RE.match(jan):
                self._send_json(400, {"error": "invalid_jan"})
                return
            result = handle_lookup(jan, _yahoo_client_id)
            if not result:
                self._send_json(
                    404,
                    {
                        "error": "not_found",
                        "message": (
                            "該当する商品が見つかりませんでした"
                            "（プロキシ自体は正常です）"
                        ),
                    },
                )
                return
            self._send_json(200, result)
            return

        self._send_json(
            404,
            {
                "error": "not_found",
                "message": "未知のパスです。GET / または GET /health を確認してください。",
            },
        )


def main(argv: list[str] | None = None) -> None:
    global _yahoo_client_id
    argv = list(sys.argv[1:] if argv is None else argv)

    config_path = DEFAULT_CONFIG_PATH
    host = HOST
    port = PORT
    interactive = True

    i = 0
    while i < len(argv):
        arg = argv[i]
        if arg in ("-h", "--help"):
            print(
                "Usage: python -m local_proxy [--host HOST] [--port PORT] "
                "[--config PATH] [--no-prompt]\n"
                "Env: YAHOO_CLIENT_ID, PORT, HOST, CORS_ORIGIN"
            )
            return
        if arg == "--host" and i + 1 < len(argv):
            host = argv[i + 1]
            i += 2
            continue
        if arg == "--port" and i + 1 < len(argv):
            port = int(argv[i + 1])
            i += 2
            continue
        if arg == "--config" and i + 1 < len(argv):
            config_path = Path(argv[i + 1])
            i += 2
            continue
        if arg == "--no-prompt":
            interactive = False
            i += 1
            continue
        print(f"Unknown argument: {arg}", file=sys.stderr)
        sys.exit(2)

    _yahoo_client_id = resolve_yahoo_client_id(
        config_path=config_path,
        interactive=interactive,
    )

    httpd = ThreadingHTTPServer((host, port), ProxyHandler)
    print(
        f"[tcr-proxy] listening on http://{host}:{port}/ "
        f"yahoo={bool(_yahoo_client_id)} books=true",
        flush=True,
    )
    if not _yahoo_client_id:
        print(
            "[tcr-proxy] YAHOO_CLIENT_ID 未設定 — 書籍API（ISBN）／Open Food Facts のみ応答します",
            flush=True,
        )
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\n[tcr-proxy] stopped", flush=True)
    finally:
        httpd.server_close()


if __name__ == "__main__":
    main()

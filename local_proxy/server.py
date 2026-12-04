#!/usr/bin/env python3
"""
ToyCashRegister ローカル lookup プロキシ

docker/proxy と同 API:
  GET /health
  GET /api/lookup?jan=...
  POST /api/pad          パッド→本体メッセージ投稿（別 Chromium キオスク連携）
  GET  /api/pad?since=N  長ポーリングで新着取得
  POST /api/system/close-kiosk   キオスク Chromium を終了（localhost のみ）
  POST /api/system/shutdown      OS シャットダウン（localhost のみ）

優先順位:
  1. Yahoo（Client ID があるとき・名前＋価格）
     - jan_code → 空なら query=JAN 再検索
     - 桁揺れ候補・タイムアウト時1回リトライ
  2. ISBN（978/979）なら Open Library → Google Books（キー不要）
  3. 非 ISBN なら Open Food Facts
  価格が取れない場合は仮価格（既定 100 円・priceEstimated）

依存:
  - 本体は標準ライブラリのみ
  - Windows では Yahoo API の TLS 検証に失敗しやすいため、
    `pip install certifi`（local_proxy/requirements.txt）を推奨

Client ID の優先順位:
  1. 環境変数 YAHOO_CLIENT_ID
  2. ローカル設定ファイル（既定: local_proxy/config.local.json ※gitignore）
  3. 起動時の対話入力（空 Enter なら Yahoo なし＝書籍／OFF のみ）
"""

from __future__ import annotations

import json
import os
import re
import ssl
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import deque
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Literal

PORT = int(os.environ.get("PORT", "8787"))
HOST = os.environ.get("HOST", "127.0.0.1")
CORS_ORIGIN = os.environ.get("CORS_ORIGIN", "*")
# 外部 API 1 回あたりの待ち時間（秒）
LOOKUP_TIMEOUT_SEC = float(os.environ.get("LOOKUP_TIMEOUT_SEC", "8"))
YAHOO_TIMEOUT_SEC = float(os.environ.get("YAHOO_TIMEOUT_SEC", str(LOOKUP_TIMEOUT_SEC)))
# 名前のみヒット時の仮価格（円）
ESTIMATED_PRICE_YEN = int(os.environ.get("ESTIMATED_PRICE_YEN", "100"))

PACKAGE_DIR = Path(__file__).resolve().parent
DEFAULT_CONFIG_PATH = PACKAGE_DIR / "config.local.json"
JAN_RE = re.compile(r"^\d{8}$|^\d{12}$|^\d{13}$")
ISBN13_BOOK_RE = re.compile(r"^97[89]\d{10}$")
CJK_RE = re.compile(r"[\u3040-\u30ff\u3400-\u9fff]")

YahooMode = Literal["jan_code", "query"]

_yahoo_client_id = ""
_ssl_warned = False
_using_certifi = False

# 本体／パッドが別 Chromium プロファイルでもキーを中継するための簡易バス
_pad_lock = threading.Lock()
_pad_cv = threading.Condition(_pad_lock)
_pad_seq = 0
_pad_msgs: deque[tuple[int, dict[str, Any]]] = deque(maxlen=200)
PAD_POLL_TIMEOUT_SEC = float(os.environ.get("PAD_POLL_TIMEOUT_SEC", "25"))
# 管理画面からのキオスク終了／シャットダウン（localhost のみ）。0 で無効
ALLOW_SYSTEM_CONTROL = os.environ.get("TCR_ALLOW_SYSTEM_CONTROL", "1").strip() not in (
    "0",
    "false",
    "no",
    "off",
)


def pad_publish(msg: dict[str, Any]) -> int:
    """パッドメッセージを載せ、購読側を起こす。戻り値はシーケンス番号。"""
    global _pad_seq
    with _pad_cv:
        _pad_seq += 1
        _pad_msgs.append((_pad_seq, msg))
        _pad_cv.notify_all()
        return _pad_seq


def pad_poll(since: int, timeout_sec: float) -> tuple[int, list[dict[str, Any]]]:
    """since より新しいメッセージを待つ。タイムアウト時は空配列。"""
    deadline = time.monotonic() + max(0.0, timeout_sec)
    with _pad_cv:
        while True:
            out: list[dict[str, Any]] = []
            for seq, m in _pad_msgs:
                if seq > since:
                    item = dict(m)
                    item["_seq"] = seq
                    out.append(item)
            if out:
                return _pad_seq, out
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                return _pad_seq, []
            _pad_cv.wait(timeout=remaining)


def _is_loopback_host(host: str) -> bool:
    h = (host or "").strip().lower()
    if h.startswith("::ffff:"):
        h = h[7:]
    return h in ("127.0.0.1", "::1", "localhost")


def schedule_close_kiosk() -> str:
    """レスポンス返却後に Chromium キオスクを終了する。"""

    def _run() -> None:
        time.sleep(0.5)
        if sys.platform == "win32":
            for image in ("chrome.exe", "chromium.exe", "msedge.exe"):
                subprocess.run(
                    ["taskkill", "/F", "/IM", image],
                    check=False,
                    capture_output=True,
                )
            return
        # プロファイル名で絞り、通常ブラウザを巻き込みにくくする
        patterns = (
            "chromium-kiosk",
            "chromium-pad",
            "chromium.*--kiosk",
            "chromium-browser.*--kiosk",
        )
        for pat in patterns:
            subprocess.run(["pkill", "-f", pat], check=False, capture_output=True)
        # 残る場合の保険（Pi キオスク専用機想定）
        subprocess.run(["pkill", "-f", "chromium"], check=False, capture_output=True)

    threading.Thread(target=_run, daemon=True, name="tcr-close-kiosk").start()
    return "closing"


def schedule_shutdown() -> str:
    """レスポンス返却後に電源オフを試みる（失敗しても例外は外へ出さない）。"""

    def _run() -> None:
        time.sleep(0.8)
        if sys.platform == "win32":
            subprocess.run(
                ["shutdown", "/s", "/t", "0"],
                check=False,
                capture_output=True,
            )
            return
        candidates = (
            ["systemctl", "poweroff"],
            ["sudo", "-n", "systemctl", "poweroff"],
            ["shutdown", "-h", "now"],
            ["sudo", "-n", "shutdown", "-h", "now"],
            ["/sbin/poweroff"],
            ["sudo", "-n", "/sbin/poweroff"],
        )
        for cmd in candidates:
            try:
                proc = subprocess.run(cmd, check=False, capture_output=True, timeout=5)
                if proc.returncode == 0:
                    print(f"[tcr-proxy] shutdown via {' '.join(cmd)}", flush=True)
                    return
            except (OSError, subprocess.TimeoutExpired) as exc:
                print(f"[tcr-proxy] shutdown try failed ({cmd}): {exc}", file=sys.stderr)
        print(
            "[tcr-proxy] shutdown に失敗しました。"
            " パスワード無しの systemctl poweroff を許可するか、"
            " 手動で電源オフしてください。",
            file=sys.stderr,
            flush=True,
        )

    threading.Thread(target=_run, daemon=True, name="tcr-shutdown").start()
    return "shutting_down"


def normalize_jan_digits(raw: str) -> str:
    """数字だけ残し、GTIN-14（先頭0）は EAN-13 へ揃える。"""
    jan = re.sub(r"\D", "", raw)
    if len(jan) == 14 and jan.startswith("0"):
        return jan[1:]
    return jan


def _ssl_context() -> ssl.SSLContext:
    """HTTPS 用コンテキスト。可能なら certifi の CA 束を使う（Windows 向け）。"""
    global _using_certifi
    try:
        import certifi  # type: ignore[import-not-found]

        _using_certifi = True
        return ssl.create_default_context(cafile=certifi.where())
    except Exception:
        _using_certifi = False
        return ssl.create_default_context()


_SSL_CONTEXT = _ssl_context()


def _warn_ssl_once(exc: BaseException) -> None:
    """Yahoo 等が SSL で落ちたとき、404 と誤認されないよう一度だけ案内する。"""
    global _ssl_warned
    if _ssl_warned:
        return
    text = f"{type(exc).__name__}: {exc}"
    if "CERTIFICATE" not in text.upper() and "SSL" not in text.upper():
        return
    _ssl_warned = True
    print(
        "[tcr-proxy] SSL 証明書の検証に失敗しました。"
        " Yahoo 問い合わせが空振り（404）になります。"
        " Windows では次を実行してプロキシを再起動してください:"
        " pip install certifi",
        file=sys.stderr,
        flush=True,
    )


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


def jan_variants(jan: str) -> list[str]:
    """桁揺れ候補（入力そのもの → 12↔13 先頭0）。"""
    out: list[str] = []
    seen: set[str] = set()

    def add(value: str) -> None:
        if value and value not in seen and JAN_RE.match(value):
            seen.add(value)
            out.append(value)

    add(jan)
    if len(jan) == 13 and jan.startswith("0"):
        add(jan[1:])
    if len(jan) == 12:
        add("0" + jan)
    return out


def _http_get_json(url: str, timeout: float) -> Any | None:
    """成功時は JSON。タイムアウトは TimeoutError、その他失敗は None。"""
    req = urllib.request.Request(url, headers={"Accept": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=timeout, context=_SSL_CONTEXT) as res:
            if res.status != 200:
                return None
            return json.loads(res.read().decode("utf-8"))
    except TimeoutError:
        raise
    except (urllib.error.URLError, urllib.error.HTTPError, json.JSONDecodeError, OSError) as exc:
        # urlopen がラップしたタイムアウトも拾う
        if isinstance(exc, urllib.error.URLError) and isinstance(exc.reason, TimeoutError):
            raise TimeoutError from exc
        cause = getattr(exc, "__cause__", None) or getattr(exc, "reason", None)
        if isinstance(cause, TimeoutError):
            raise TimeoutError from exc
        # Python によっては socket.timeout
        if exc.__class__.__name__ == "timeout" or "timed out" in str(exc).lower():
            raise TimeoutError from exc
        _warn_ssl_once(exc)
        if isinstance(cause, BaseException):
            _warn_ssl_once(cause)
        return None


def _http_get_json_retry(
    url: str,
    timeout: float,
    *,
    retries: int = 0,
) -> Any | None:
    """タイムアウト時のみ retries 回まで再試行。"""
    attempts = max(0, retries) + 1
    for i in range(attempts):
        try:
            return _http_get_json(url, timeout)
        except TimeoutError:
            if i + 1 >= attempts:
                return None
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


def _with_estimated_price(result: dict[str, Any] | None) -> dict[str, Any] | None:
    """価格が無い／0 なら仮価格を埋める。"""
    if not result:
        return None
    price = result.get("price")
    try:
        price_n = float(price) if price is not None else 0.0
    except (TypeError, ValueError):
        price_n = 0.0
    if price_n > 0:
        out = dict(result)
        out["price"] = int(round(price_n))
        return out
    out = dict(result)
    out["price"] = max(1, ESTIMATED_PRICE_YEN)
    out["priceEstimated"] = True
    return out


def _parse_yahoo_hits(data: Any) -> dict[str, Any] | None:
    if not isinstance(data, dict):
        return None
    hits = data.get("hits")
    if not isinstance(hits, list) or not hits:
        return None

    priced: list[dict[str, Any]] = []
    names: list[str] = []
    for hit in hits:
        if not isinstance(hit, dict):
            continue
        name = re.sub(r"\s+", " ", str(hit.get("name") or "")).strip()
        if not name:
            continue
        names.append(name)
        try:
            price = float(hit.get("price"))
        except (TypeError, ValueError):
            continue
        if price > 0:
            priced.append({"name": name, "price": price})

    if priced:
        priced.sort(key=lambda h: h["price"])
        mid = priced[len(priced) // 2]
        return {
            "name": mid["name"][:40],
            "price": int(round(mid["price"])),
            "source": "yahoo",
        }

    if names:
        return {
            "name": names[0][:40],
            "source": "yahoo",
        }
    return None


def lookup_yahoo_once(
    jan: str,
    client_id: str,
    *,
    mode: YahooMode,
) -> dict[str, Any] | None:
    if not client_id:
        return None
    params: dict[str, str] = {
        "appid": client_id,
        "results": "5",
    }
    if mode == "jan_code":
        params["jan_code"] = jan
    else:
        params["query"] = jan
    url = (
        "https://shopping.yahooapis.jp/ShoppingWebService/V3/itemSearch"
        f"?{urllib.parse.urlencode(params)}"
    )
    # タイムアウト時のみ 1 回リトライ
    data = _http_get_json_retry(url, YAHOO_TIMEOUT_SEC, retries=1)
    return _parse_yahoo_hits(data)


def lookup_yahoo(jan: str, client_id: str) -> dict[str, Any] | None:
    """jan_code → query の二段、各モードで桁揺れ候補を試す。"""
    if not client_id:
        return None
    variants = jan_variants(jan)
    for mode in ("jan_code", "query"):
        for candidate in variants:
            try:
                hit = lookup_yahoo_once(candidate, client_id, mode=mode)  # type: ignore[arg-type]
            except Exception:
                hit = None
            if hit:
                return _with_estimated_price(hit)
    return None


def lookup_open_library(isbn: str) -> dict[str, Any] | None:
    params = urllib.parse.urlencode(
        {"isbn": isbn, "fields": "title,author_name", "limit": "1"}
    )
    try:
        data = _http_get_json(
            f"https://openlibrary.org/search.json?{params}", LOOKUP_TIMEOUT_SEC
        )
    except TimeoutError:
        return None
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
    try:
        data = _http_get_json(
            f"https://www.googleapis.com/books/v1/volumes?{params}", LOOKUP_TIMEOUT_SEC
        )
    except TimeoutError:
        return None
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
            return _with_estimated_price(gb)
        return _with_estimated_price(ol)
    return _with_estimated_price(ol or gb)


def lookup_off(jan: str) -> dict[str, Any] | None:
    url = f"https://world.openfoodfacts.org/api/v2/product/{urllib.parse.quote(jan)}.json"
    try:
        data = _http_get_json(url, LOOKUP_TIMEOUT_SEC)
    except TimeoutError:
        return None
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
    return _with_estimated_price({"name": str(name)[:40], "source": "openfoodfacts"})


def handle_lookup(jan: str, client_id: str) -> dict[str, Any] | None:
    try:
        yahoo = lookup_yahoo(jan, client_id)
        if yahoo:
            return yahoo
    except Exception:
        pass

    variants = jan_variants(jan)
    for candidate in variants:
        if ISBN13_BOOK_RE.match(candidate):
            try:
                book = lookup_book(candidate)
                if book:
                    return book
            except Exception:
                pass
            # ISBN 系は OFF を試さず次候補／終了へ
            continue
        try:
            off = lookup_off(candidate)
            if off:
                return off
        except Exception:
            pass
    return None


class ProxyHandler(BaseHTTPRequestHandler):
    server_version = "TcrLocalProxy/0.9"

    def log_message(self, fmt: str, *args: Any) -> None:
        sys.stderr.write("%s - %s\n" % (self.address_string(), fmt % args))

    def _send_json(self, status: int, body: dict[str, Any]) -> None:
        payload = json.dumps(body, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Access-Control-Allow-Origin", CORS_ORIGIN)
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Accept, Content-Type")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(payload)

    def do_OPTIONS(self) -> None:  # noqa: N802
        self._send_json(204, {})

    def _read_json_body(self, max_len: int = 16_384) -> dict[str, Any] | None:
        length = int(self.headers.get("Content-Length") or "0")
        if length < 0 or length > max_len:
            return None
        if length == 0:
            return {}
        try:
            raw = self.rfile.read(length)
            data = json.loads(raw.decode("utf-8"))
        except (OSError, UnicodeDecodeError, json.JSONDecodeError):
            return None
        return data if isinstance(data, dict) else None

    def do_POST(self) -> None:  # noqa: N802
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path or "/"

        if path in ("/api/system/close-kiosk", "/api/system/shutdown"):
            if not ALLOW_SYSTEM_CONTROL:
                self._send_json(
                    403,
                    {
                        "error": "disabled",
                        "message": "TCR_ALLOW_SYSTEM_CONTROL=0 のため無効です。",
                    },
                )
                return
            if not _is_loopback_host(self.client_address[0]):
                self._send_json(
                    403,
                    {
                        "error": "forbidden",
                        "message": "localhost からのみ実行できます。",
                    },
                )
                return
            # body は任意（空でも可）
            _ = self._read_json_body()
            if path.endswith("close-kiosk"):
                status = schedule_close_kiosk()
                self._send_json(200, {"ok": True, "action": "close-kiosk", "status": status})
                return
            status = schedule_shutdown()
            self._send_json(200, {"ok": True, "action": "shutdown", "status": status})
            return

        if path != "/api/pad":
            self._send_json(
                404,
                {
                    "error": "not_found",
                    "message": (
                        "未知のパスです。POST /api/pad または "
                        "POST /api/system/close-kiosk|shutdown を確認してください。"
                    ),
                },
            )
            return
        data = self._read_json_body()
        if data is None:
            self._send_json(400, {"error": "invalid_json"})
            return
        if not data:
            self._send_json(400, {"error": "invalid_body"})
            return
        # 最低限の形だけ見る（本体／パッド側で詳細検証）
        if data.get("v") != 1 or not isinstance(data.get("type"), str):
            self._send_json(400, {"error": "invalid_pad_message"})
            return
        seq = pad_publish(data)
        self._send_json(200, {"ok": True, "seq": seq})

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
                        "pad_post": "POST /api/pad",
                        "pad_poll": "GET /api/pad?since=0",
                        "close_kiosk": "POST /api/system/close-kiosk",
                        "shutdown": "POST /api/system/shutdown",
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
                    "certifi": _using_certifi,
                    "pad": True,
                    "systemControl": ALLOW_SYSTEM_CONTROL,
                },
            )
            return

        if path == "/api/pad":
            try:
                since = int((qs.get("since") or ["0"])[0])
            except ValueError:
                since = 0
            try:
                timeout = float((qs.get("timeout") or [str(PAD_POLL_TIMEOUT_SEC)])[0])
            except ValueError:
                timeout = PAD_POLL_TIMEOUT_SEC
            timeout = min(max(timeout, 0.0), 30.0)
            latest, messages = pad_poll(since, timeout)
            self._send_json(
                200,
                {"ok": True, "since": latest, "messages": messages},
            )
            return

        if path == "/api/lookup":
            raw = (qs.get("jan") or [""])[0]
            jan = normalize_jan_digits(raw)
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
                "Env: YAHOO_CLIENT_ID, PORT, HOST, CORS_ORIGIN, "
                "LOOKUP_TIMEOUT_SEC, YAHOO_TIMEOUT_SEC, ESTIMATED_PRICE_YEN, "
                "TCR_ALLOW_SYSTEM_CONTROL, PAD_POLL_TIMEOUT_SEC\n"
                "Windows 推奨: pip install -r local_proxy/requirements.txt"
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
        f"yahoo={bool(_yahoo_client_id)} books=true "
        f"certifi={_using_certifi} "
        f"timeout={LOOKUP_TIMEOUT_SEC}s estimated¥={ESTIMATED_PRICE_YEN}",
        flush=True,
    )
    if not _yahoo_client_id:
        print(
            "[tcr-proxy] YAHOO_CLIENT_ID 未設定 — 書籍API（ISBN）／Open Food Facts のみ応答します",
            flush=True,
        )
    if _yahoo_client_id and not _using_certifi:
        print(
            "[tcr-proxy] certifi 未導入 — Windows では Yahoo HTTPS が "
            "CERTIFICATE_VERIFY_FAILED になり 404 に見えることがあります。"
            " pip install -r local_proxy/requirements.txt を推奨",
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

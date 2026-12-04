# ローカルプロキシエージェント

宅内に Docker / Portainer を常駐させず、**プレイ端末（または保護者 PC）でダウンロード実行**する薄い Python プロキシです。  
`docker/proxy` と **同じ HTTP API** なので、レジ設定の「宅内APIのURL」はそのまま使えます。

依存は **Python 3.10+**。ロジック本体は標準ライブラリのみ。  
**Windows / Raspberry Pi** では Yahoo API の TLS 検証トラブル保険として `certifi`（`requirements.txt`）を推奨します。

## Raspberry Pi OS / Debian 系（`externally-managed-environment`）

Bookworm 以降はシステム Python への `pip install` が禁止されています。**venv を使ってください**（`--break-system-packages` は使わない）。

```bash
# 初回のみ（venv が無いとき）
sudo apt install -y python3-venv python3-pip

cd /path/to/toy-cash-register   # リポジトリルート
python3 -m venv .venv-proxy
.venv-proxy/bin/pip install -r local_proxy/requirements.txt
export YAHOO_CLIENT_ID=あなたのClientID
.venv-proxy/bin/python -m local_proxy
```

2回目以降:

```bash
export YAHOO_CLIENT_ID=あなたのClientID
.venv-proxy/bin/python -m local_proxy
```

## 起動（Windows / Mac）

リポジトリを clone／展開したうえで、**リポジトリルート**から:

```bash
# Windows 推奨（初回）
python -m pip install -r local_proxy/requirements.txt

# Client ID を環境変数で渡す（推奨・対話なし）
export YAHOO_CLIENT_ID=あなたのClientID   # Windows PowerShell: $env:YAHOO_CLIENT_ID='...'
python -m local_proxy                     # Mac は python3 -m local_proxy
```

または設定ファイル:

```bash
cp local_proxy/config.local.example.json local_proxy/config.local.json
# config.local.json の yahoo_client_id を編集（このファイルは gitignore）
python -m local_proxy
```

または起動時に対話入力（空 Enter で Yahoo スキップ＝**書籍 API／Open Food Facts のみ**・Client ID 不要）:

```bash
python -m local_proxy
```

既定の待受: `http://127.0.0.1:8787/`

オプション:

```bash
python -m local_proxy --host 0.0.0.0 --port 8787
python -m local_proxy --config /path/to/config.local.json --no-prompt
# Pi の venv 例:
# .venv-proxy/bin/python -m local_proxy --host 0.0.0.0 --port 8787
```

## レジ側の設定

1. 管理メニュー（`,`）→ **設定** の **ローカルプロキシ** セクション  
2. 短縮手順・ZIP／clone・起動コマンドのコピー、**起動確認（/health）** が使える  
3. 起動確認が成功すると、宅内API URL（確認先）を保存し **外部DB補助** を ON にする  
   - 同じマシンのブラウザ: 既定 `http://127.0.0.1:8787/`  
   - 別端末（例: Pi キオスク → 保護者 PC のプロキシ）: `http://<PCのLAN IP>:8787/`（その場合は `--host 0.0.0.0`）  
4. ブラウザからは OS インストーラの自動実行はできない（手作業でこのプロキシを起動）

## API（docker プロキシ互換）

- `GET /` → 案内 JSON（`ok: true`）。ブラウザでベース URL を開いた確認用
- `GET /health` → `{"ok":true,...,"pad":true,"systemControl":true|false}`（管理メニューの起動確認）
- `GET /api/lookup?jan=4901234567894` → Yahoo（任意・`jan_code`→`query`・桁揺れ・タイムアウト時リトライ）→ ISBN なら Open Library／Google Books → それ以外は OFF
- `POST /api/pad` / `GET /api/pad?since=0` → 本体と操作パッドが別 Chromium のときキー中継（2画面キオスク用）
- `POST /api/system/close-kiosk` → キオスク Chromium 終了（**localhost のみ**）
- `POST /api/system/shutdown` → OS シャットダウン（**localhost のみ**。失敗時は sudo 無し poweroff を確認）
- 価格が取れないヒットは既定 **100 円** を埋め `priceEstimated: true`（`ESTIMATED_PRICE_YEN` で変更可）
- 例: `?jan=9784101001517` → `{"name":"...","price":100,"priceEstimated":true,"source":"openlibrary"}` など（キー不要）
- **lookup の 404** は「その JAN の商品が見つからない」ときです。プロキシ起動失敗ではありません（アプリ側は仮商品のまま続行し、必要ならブラウザ直の ISBN／OFF へフォールバック）

## 環境変数（任意）

| 変数 | 既定 | 意味 |
| --- | --- | --- |
| `YAHOO_CLIENT_ID` | （空） | Yahoo 商品検索用 Client ID |
| `LOOKUP_TIMEOUT_SEC` | `8` | 外部 API 1 回あたりの待ち秒 |
| `YAHOO_TIMEOUT_SEC` | （LOOKUP と同じ） | Yahoo だけ別タイムアウトにしたいとき |
| `ESTIMATED_PRICE_YEN` | `100` | 名前のみヒット時の仮価格 |
| `TCR_ALLOW_SYSTEM_CONTROL` | `1` | `0` で close-kiosk／shutdown を無効化 |

## 秘密情報

- **Client ID をリポジトリにコミットしない**
- `local_proxy/config.local.json` と `.env` は gitignore 済み
- 例ファイル `config.local.example.json` だけを共有する

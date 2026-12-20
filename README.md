# ToyCashRegister

小学校低学年向けのおもちゃキャッシュレジスターです。USB バーコードスキャナで本物の JAN を読み取り、商品名・合計を大きく表示し、現金／キャッシュレス（デモ）まで遊べます。画面文言はレジらしい語彙に寄せています。

- **対象**: 幼児〜小学校低学年のおままごと（実店舗の会計・決済ではありません）
- **表示**: 縦置きモニタ前提（WIDE XGA〜FHD portrait）。タッチなし（本体）。任意で Pi 横の小型液晶パッド
- **入力**: スキャナ（HID）／キーボード／操作 QR／別ウィンドウ操作パッド（ハイライト枠ナビ）。**入力モード**（自動／PC／スマホ）をフッタまたは管理設定で切替。スマホモードは本体カメラでバーコード／操作コード読取＋タップ想定（操作パッドなし）。キャッシュレスの「カメラで読み取り」（客がレジ QR を読む）とは別機能
- **公開**: GitHub Pages 静的 UI 優先。Yahoo Client ID が要る enrichment は **ローカル Python プロキシ** または宅内 Docker プロキシ
- **ホーム画面アイコン**: `public/icons/`（オリジナル素材。権利メモは同フォルダの README）
- **永続化**: サーバー DB なし。商品・会計履歴・設定はブラウザ **IndexedDB**（旧 LocalStorage から初回自動移行）
- **Pi 専用パッケージ**: **保留**（Web／Pages 中心）

## バージョン

現行: **0.21.12**（画面フッターの `v…` と `package.json` の `version` を一致させます）。
変更の都度 semver を上げてください。

## 主な機能

| 機能 | 内容 |
| --- | --- |
| スキャン登録 | JAN-13 / EAN-8 / UPC-A / ISBN（978・979・ISBN-10）。チェックディジット不一致はエラー（受付拒否）。起動直後やフォーカス外れでもスキャナ桁を落とさない |
| 仮商品 | 未登録でも即カート。裏で外部 DB 補助（可能なら）。初回照会が失敗したら同じ JAN を自動再試行し、取れたら名前・価格を更新 |
| 照会キャッシュ | 一度名前が付いた JAN は端末マスタを再利用。プロキシ不通でも仮商品に戻さず、JAN 横に控えめな「保存データ」を出す。プロキシが生きていれば裏で静かに再照会する。初回の未登録 JAN は従来どおり照会が必要 |
| カート | 点数表示。「お会計」ボタン（または `A`）で支払へ。通常操作では取消・クリアなし。店員解除後に Esc で行選択取消、`C` で全クリア（確認あり） |
| 現金 | お預かり入力（数字入力は部分更新でちらつき抑制）→ 確定後はありがとう画面におつりを表示 |
| キャッシュレス | 「スマホ画面を読み取り」（旧CPM・スキャナで客のコード）／「カメラで読み取り」（旧MPM・画面コードを客が読む）→決済待ち（実決済なし）。選択肢は大きなボタン見た目 |
| 起動準備ゲート | 起動直後は全画面で宅内プロキシを確認。`/health` に加え、既知コードの `/api/lookup` が **200＋商品名** になるまで待つ（404 だけでは完了にしない。Yahoo ありは JAN の 200 を必須）。PC／キオスクはパッドの `pad-ready` を受けたあと、受信が続くことも確認する。成功まで操作ブロック。照会は約60秒、パッド込みは約90秒でタイムアウトし仮遊び／再確認へ。管理（`,`）は準備中も可 |
| 待ち受け | 「レジ袋を購入する」「マイバッグをセットしました」を左右に並べた大きめボタンで開始。レジ袋購入時のみ袋代金を先にカート追加（単価は管理設定・既定3円）。セルフレジ時のみ袋／マイバッグ案内＋簡易CSSアニメ、通常は短い案内 |
| 会計後 | 「ありがとうございました」画面（約15秒。現金時はおつりも同画面）。タイムアウト／スキャン／「つぎの会計へ」ボタンで待受へ（スマホはタップ必須） |
| 中断 | 各画面から待ち受けへ（`X` / `TCR:CMD:ABORT`／パッド）。確認「会計を中断しますか？」→はい／いいえ |
| 店員呼出 | **セルフレジ時のみ**各画面に表示。効果音→呼出中→`STAFF:ACK` または管理キーで解除 |
| 店員解除後の取消 | Esc で行選択オーバーレイ（パッド対応・1点ずつ）。全クリアは解除後の `C` のみ |
| 管理メニュー | 設定・ローカルプロキシ案内／起動確認・商品マスタ編集・会計履歴（`,` キー） |
| ふりがな | 子供向け画面・操作印刷シートの漢字に一律 ruby（カタカナのみは不要）。本文とルビの色は背景に合わせて統一。管理メニューはなし |
| 操作コード印刷 | `/op-qr.html` に全操作を QR＋Code128 で掲載。ブラウザ印刷／PDF 保存可 |
| 操作パッド | `/pad.html` 別ウィンドウ（テンキー／↑↓←→／Enter／Esc）。**800×480** 三分割（テンキーと方向は同幅）。フォーカスがパッドにあっても数字・ショートカット・スキャナ入力を本体へ転送。待ち受け／スキャン等の初期ハイライトは進む系ボタン。スキャン画面は手打ち途中の JAN を「入力中」表示。起動時に `pad-ready` を送り、本体が受け取ったあと受信が続くことを準備完了条件にする（PC／キオスク）。**proxy確認はパッド自身が `/health` を叩き結果表示**したうえで本体にも依頼（未起動時の空振り感を減らす）。**スマホ入力モードでは非表示**（PC／Pi 向け） |
| 入力モード | 自動（幅・タッチ判定）／PC 固定／スマホ固定。IndexedDB の設定に永続。PC=HID スキャナ focus＋パッド可。スマホ=パッドなし・スキャナ常時フォーカスなし |
| 本体カメラ読取 | スマホモードで「バーコードをカメラで読む」。BarcodeDetector 優先、未対応時は ZXing フォールバック。結果は HID と同じ `onScanLine`。HTTPS／許可 UX。成功後はストリーム停止 |
| スマホソフトキー | スマホモードのみ下部に戻る／中断／店員／効果音／設定など。確認ダイアログは大きなはい／いいえ。現金は画面内テンキー。管理メニューは「戻る」ボタン必須（Esc 非依存）。PC／Pi の HID・パッド・キー案内は従来どおり |
| スキャン入力安定化 | `,`（設定）は端切れバッファより優先してクリア＋遷移。プロキシ再接続／商品名取得の裏更新は手打ち途中の全 remount を避ける。設定出入りで draft をクリア |
| 効果音 | Web Audio 合成（ライセンス安全）。読み上げは初期 OFF |
| オフライン | 登録／仮登録済み、および一度照会できた商品はネットなしで名前・価格を出せる |
| 外部 enrichment | **Yahoo 第一**（プロキシ・Client ID）／**ISBN は Open Library・Google Books**（キー不要）／**OFF 補助**（キー不要） |

## IndexedDB（永続化）

サーバー側 DB は使いません。データはこの端末のブラウザ **IndexedDB**（DB 名 `toy-cash-register`／ストア `kv`）にだけ残ります。外部ライブラリは使わず、ネイティブ IndexedDB のみです。

| 論理キー | 内容 |
| --- | --- |
| `tcr.master.v1` | 商品マスタ（JAN・名前・価格など） |
| `tcr.settings.v1` | 管理者設定（効果音／読み上げ／enrichment／宅内 API URL／セルフレジ／レジ袋単価／入力モード希望） |
| `tcr.history.v1` | 決済・会計の簡易履歴（直近最大 200 件） |

**旧 LocalStorage からの移行**: 初回起動で同じキーを読み取り、IndexedDB へ書き込み成功したものだけ旧キーを削除します。失敗時は LocalStorage を残し、データ損失しません。IndexedDB が使えない環境では LocalStorage にフォールバックします。

制約（短く）:

- **容量**: ブラウザ依存。LocalStorage より余裕があり、目安は数十 MB 級（環境により異なる）
- **クリア**: 管理メニューから「履歴を消す」「端末の保存データを全消去」。ブラウザのサイトデータ削除でも消える
- **共有されない**: 別ブラウザ／シークレット／別端末／本番とローカル開発のオリジン違いではデータが分かれる

## 起動方法（ローカル）

必要: Node.js 22 推奨

```bash
npm install
npm run dev
```

ブラウザで表示された URL（例: `http://127.0.0.1:5173/toy-cash-register/`）を開きます。

本番相当の静的ビルド:

```bash
npm run build
npm run preview
```

`VITE_BASE` で公開パスを変えられます（デフォルトは GitHub Pages 向け `/toy-cash-register/`）。

```bash
VITE_BASE=/ npm run dev    # ルート配信で試すとき
```

## GitHub Pages

1. リポジトリ Settings → Pages → Source を **GitHub Actions** にする
2. `main` への push で `.github/workflows/pages.yml` がデプロイ
3. URL 例: `https://kawagury.github.io/toy-cash-register/`

初回は Actions の Pages デプロイ許可が必要な場合があります。

## Raspberry Pi キオスク想定

専用パッケージは保留です。Pages（または宅内静的配信）を Chromium キオスクで開き、同じ Pi で local_proxy を常駐させます。

**ブラウザだけでは自動起動を設定できません。** 管理メニュー「Raspberry Pi 自動起動」からコマンドをコピーするか、リポジトリで次を1回実行します。

```bash
cd ~/toy-cash-register   # 展開先に合わせる
# 任意: cp local_proxy/config.local.example.json local_proxy/config.local.json  # Client ID
bash scripts/pi-autostart/install.sh
# 再起動 → proxy（systemd --user）＋ Chromium キオスク（autostart）
```

解除: `bash scripts/pi-autostart/uninstall.sh`

手作業の要点:

1. リポジトリ取得・venv／Client ID（上記スクリプトが venv も用意）
2. OS／ディスプレイ設定でモニタを **portrait 回転**（スクリプトでは触らない）
3. デスクトップ自動ログイン推奨（キオスクはログイン後に起動）
4. USB HID スキャナとキーボードを接続
5. 管理メニューで起動確認（`/health`＋lookup）

キオスク URL を変える例: `TCR_APP_URL=http://127.0.0.1:4173/toy-cash-register/ bash scripts/pi-autostart/install.sh`

### 2画面（本体＋操作パッド）

未指定時の割当:

1. **Pi 典型**: `HDMI-*`＝本体、`DSI-*`＝パッド（タッチサブ）
2. それ以外: 面積が大きい方＝本体

2枚時はパッドも自動起動。配置は **v0.18.22（正しく表示できた方式）に戻しています**:

- HDMI＝本体 / DSI＝パッドを固定
- 2画面時は Chromium を `ozone=x11` にし、`xdotool`／`wmctrl` でウィンドウをピン留め
- DSI の一時 OFF（blank）は使わない（パッドがメインに吸われる原因だったため）

`sudo apt install -y xdotool wmctrl` 推奨。`install.sh` は proxy を restart し `/health` も確認します。

```bash
# Pi（HDMI＝本体 / DSI＝パッド）
TCR_KIOSK_OUTPUT=HDMI-A-2 TCR_PAD_OUTPUT=DSI-1 bash scripts/pi-autostart/install.sh

# 逆なら
TCR_KIOSK_SWAP=1 bash scripts/pi-autostart/install.sh
```

別 Chromium 同士のキー中継は local_proxy の `/api/pad`。設定は `~/.config/toy-cash-register/kiosk.env`。

#### 白画面／配置ずれ／proxy 未接続のとき

```bash
sudo apt install -y xdotool wmctrl
pkill -f chromium || true
# プロファイル消去は設定（宅内API URL）も消える。必要なときだけ
# rm -rf ~/.config/toy-cash-register/chromium-kiosk ~/.config/toy-cash-register/chromium-pad
cd ~/toy-cash-register
git pull
TCR_KIOSK_OUTPUT=HDMI-A-2 TCR_PAD_OUTPUT=DSI-1 \
  bash scripts/pi-autostart/install.sh
# proxy: curl -s http://127.0.0.1:8787/health
# ログに "ozone forced to x11" が出ること: ~/.config/toy-cash-register/kiosk.log
# 管理メニューで「起動確認」も可
```

#### 「Unlock keyring」が出るとき

自動ログイン環境で Chromium が鍵束の解除を待つと、キオスク裏で止まって **白画面に見える** ことがあります。起動スクリプトは `--password-store=basic --use-mock-keyring` で回避します（再 `install.sh` が必要）。  
それでも出る場合は、OS の「パスワードと鍵」でログイン鍵束のパスワードを空にする（自動ログインユーザー向け）か、表示された解除ダイアログで一度解除してください。

#### キオスクの終了／シャットダウン

| やり方 | 操作 |
| --- | --- |
| 操作コード | `TCR:CMD:SHUTDOWN`（TOP／待ち受け含む各画面で確認ダイアログ。店員解除は不要。Enter／再読取ではい・Esc でいいえ。失敗はダイアログ内表示。localhost proxy 必須） |
| 管理メニュー | 「キオスクを閉じる」「シャットダウン」（`,` で管理へ。localhost proxy 必須） |
| キーボード | `Alt`+`F4`（フォーカス中のキオスクを閉じる。dual なら本体とパッドそれぞれ） |
| ターミナル／SSH | `pkill -f chromium`（本体＋パッドまとめて終了） |
| 自動起動を止める | `bash scripts/pi-autostart/uninstall.sh` |

再ログイン／再起動後にまたキオスクが要る場合は uninstall 不要です。  
シャットダウン失敗時は Pi で `sudo -n systemctl poweroff` が通るか確認。無効化: `TCR_ALLOW_SYSTEM_CONTROL=0`。

## キー／操作コード（スキャナ HID）

| キー | 操作コード（QR／Code128） | 動作 |
| --- | --- | --- |
| `Enter`（待ち受け） | `TCR:CMD:START` | 会計開始（レジ袋／マイバッグのどちらでも可） |
| `Y` / `N` | `TCR:CMD:MEMBER:YES` / `NO` | ポイントカード あり／なし |
| （バーコード+Enter） | — | 商品追加（レジ）／ポイントカード読取（スキャン画面）。スキャン画面の取消ボタンはスキップして商品へ |
| `A` | `TCR:CMD:CHECKOUT` | お会計 |
| `Esc` | `TCR:CMD:UNDO` | 戻る／店員解除後は行選択取消 |
| `C` | `TCR:CMD:CLEAR` | 全クリア（店員解除後・確認あり） |
| `M` | `TCR:CMD:PAY:CASH` | 現金 |
| `Q` | `TCR:CMD:PAY:QR` | キャッシュレス（方式選択へ） |
| `1`（方式選択） | `TCR:CMD:PAY:CPM` | スマホ画面を読み取り（客のコードをスキャナで読む） |
| （読取） | `TCR:CMD:PAY:CPM:OK` | スマホ画面読み取り待ちで、客の決済コードの代わり（デモ印刷用） |
| `2`（方式選択） | `TCR:CMD:PAY:MPM` | カメラで読み取り（画面にコード表示→客のカメラ） |
| `Enter` | `TCR:CMD:CONFIRM` | お預かり確定／カメラ読取「読み取りました」／ありがとう画面の解除 |
| `S` | `TCR:CMD:SOUND` | 効果音 ON/OFF |
| （コード／パッド） | `TCR:CMD:PROXY:CHECK` | 宅内プロキシ起動確認（接続復旧。パッドの「proxy確認」からも可） |
| `,` | `TCR:CMD:SETTINGS` | 管理メニュー（セルフレジでは店員アシスト解除にもなる） |
| `X` | `TCR:CMD:ABORT` | 中断（確認ダイアログ→はい／いいえ） |
| （コード） | `TCR:CMD:SHUTDOWN` | シャットダウン（TOP可。確認→Enter／再読取ではい・Esc でいいえ。失敗はダイアログ内。localhost proxy 必須） |
| `H` | `TCR:CMD:STAFF:CALL` | 店員を呼ぶ（セルフレジ時のみ） |
| （店員） | `TCR:CMD:STAFF:ACK` | 店員呼出の解除（以降、行選択取消・クリア可） |
| `0`–`9` | `TCR:CMD:DIGIT:0` … `9` | お預かり数字 |
| `Backspace` | `TCR:CMD:BACKSPACE` | お預かり1文字消す |

印刷用: デプロイ後の `/op-qr.html`（ローカルなら `public/op-qr.html`）。管理メニューの「操作コードを印刷（QR／バーコード）」から開けます。専用 PDF 生成はせず、ブラウザの印刷ダイアログで PDF 保存できます。

## 外部 DB 補助（enrichment）

方針（無料範囲）:

| 優先 | ソース | キー | 得られるもの | 備考 |
| --- | --- | --- | --- | --- |
| 第一 | Yahoo!ショッピング商品検索 v3 | **YJDN Client ID**（プロキシ側のみ） | 名前＋価格 | `jan_code` → 空なら `query=JAN`。桁揺れ・長めタイムアウト・リトライ。価格無しは仮価格（既定 100 円） |
| 書籍 | Open Library → Google Books | **不要** | 本の名前（ISBN 978/979・ISBN-10） | Pages から直接可。価格無しは仮価格 |
| 補助 | Open Food Facts | **不要** | 主に食品名 | Pages から直接可。価格無しは仮価格 |
| 非採用 | Amazon Creators API | — | — | 趣味用途の常時 lookup に不向き |
| 非採用 | バーコードどころ／モノサーチ自動取得 | — | — | 生成専用／公式 API なし |

### Client ID 不要で動く経路（明示）

| 経路 | 設定 | 動くこと |
| --- | --- | --- |
| **A. Pages のみ** | 外部DB補助 ON・**宅内API URL は空** | ISBN → Open Library／Google Books。その他 JAN → Open Food Facts |
| **B. プロキシ（Yahoo なし）** | プロキシ起動・`YAHOO_CLIENT_ID` **未設定** | プロキシが ISBN／OFF のみ返す（Yahoo スキップ） |
| **C. プロキシ（Yahoo あり）** | Client ID 設定済み | Yahoo（`jan_code`→`query`・桁揺れ）→ だめなら ISBN／OFF。価格無しは仮価格 |

A / B は **YJDN Client ID なし**で enrichment できます。C だけ Client ID が必要です。

プロキシの置き方:

| 方式 | 向いている場合 |
| --- | --- |
| **ローカル Python プロキシ**（推奨・常駐サーバー不要） | 遊ぶときだけ起動したい。Docker／Portainer を置きたくない |
| **宅内 Docker + Portainer** | 宅内に常時動かしたい。複数端末から同じプロキシを共有したい |

どちらも API は同じです（`GET /health` / `GET /api/lookup?jan=…`）。`/health` は `books: true` を返します。

### キーなしですぐ試す（書籍 ISBN・食品）

1. 管理メニュー（`,`）で **外部DB補助** を ON
2. **宅内APIのURL は空のまま**
3. 未登録コードをスキャン  
   - **978／979 の13桁**（または ISBN-10）→ 本の名前が後から付くことがある  
   - 食品 JAN → Open Food Facts で名前が付くことがある  
   - 失敗しても仮商品のまま遊べる

レート制限あり。大量一括取得はしないでください。書籍データは Open Library／Google Books、食品は Open Food Facts（ODbL）。

### Yahoo を有効にする（名前＋価格・推奨）

Client ID は **絶対にコミットしない**（環境変数／`config.local.json`／Portainer のみ）。

#### 1. YJDN で Client ID を取る

1. [Yahoo!デベロッパーネットワーク](https://developer.yahoo.co.jp/) に Yahoo! JAPAN ID でログイン
2. アプリケーションを新規登録（ショッピング商品検索 API v3 を利用するアプリ）
3. 発行された **Client ID（アプリケーション ID）** を控える  
   ドキュメント: [商品検索 API v3](https://developer.yahoo.co.jp/webapi/shopping/v3/itemsearch.html)

#### 2. 環境変数をセットする

リポジトリ直下の `.env.example` を参考に、**ホスト側**で:

```bash
export YAHOO_CLIENT_ID=ここにClientID（リポジトリには書かない）
```

または `docker/.env`（gitignore 済み想定）に `YAHOO_CLIENT_ID=...` を置く。

#### 3a. ローカル Python プロキシ（ダウンロード実行・推奨）

必要: **Python 3.10+**（本体は標準ライブラリ。Windows / Pi は `certifi` 推奨）。Windows / macOS / Linux（Raspberry Pi 含む）。

**Raspberry Pi OS / Debian** では `pip install` が `externally-managed-environment` で拒否されます。venv を使います:

```bash
# 初回のみ
sudo apt install -y python3-venv python3-pip
python3 -m venv .venv-proxy
.venv-proxy/bin/pip install -r local_proxy/requirements.txt
export YAHOO_CLIENT_ID=あなたのClientID
.venv-proxy/bin/python -m local_proxy
```

Windows / Mac 例:

```bash
# Windows 推奨（Yahoo HTTPS の証明書検証用・初回）
python -m pip install -r local_proxy/requirements.txt

# 推奨: 環境変数で Client ID を渡す
export YAHOO_CLIENT_ID=あなたのClientID
# Windows (cmd): set YAHOO_CLIENT_ID=あなたのClientID
# Windows (PowerShell): $env:YAHOO_CLIENT_ID="あなたのClientID"
python -m local_proxy
```

`/health` の `yahoo:true` でも、SSL 失敗時は lookup が 404 に見えます。起動ログ／管理画面の `certifi=true` を確認してください。管理メニューで OS を「Raspberry Pi OS」にすると venv 付き起動コマンドがコピーできます。

設定ファイルでも可（gitignore 済み・コミットしない）:

```bash
cp local_proxy/config.local.example.json local_proxy/config.local.json
# yahoo_client_id を編集してから:
python -m local_proxy
```

起動時に対話で Client ID を聞かれます（空 Enter で Yahoo スキップ＝OFF のみ）。

既定の待受: **`http://127.0.0.1:8787/`**

別端末のレジから使う場合:

```bash
python -m local_proxy --host 0.0.0.0 --port 8787
```

詳細は [`local_proxy/README.md`](local_proxy/README.md)。

#### 3b. 宅内 Docker／Portainer でプロキシを起動

CLI 例:

```bash
docker compose -f docker/docker-compose.yml up -d --build
```

Portainer 例:

1. Stacks → Add stack（または既存スタック編集）
2. `docker/docker-compose.yml` の内容を貼る／Git から読む
3. 環境変数 `YAHOO_CLIENT_ID` を Portainer の Environment / Secrets に設定（画面やログに平文で晒しすぎない）
4. Deploy。ホストの `8787` がプロキシ（LAN から到達できるようファイアウォールを確認）

ヘルスチェック: `GET http://<宅内IP>:8787/health` → `{"ok":true,"yahoo":true}` なら Client ID 認識済み。

API:

- `GET /health`
- `GET /api/lookup?jan=4901234567894`（Yahoo `jan_code`→`query` → だめなら ISBN／OFF。価格無しは `priceEstimated`）

#### 4. アプリ設定でプロキシ URL を指す

1. レジ画面で `,` → 設定
2. **ローカルプロキシ** セクションの短縮手順・ZIP／clone・起動コマンドを参照（コピーボタンあり）
3. プロキシ起動後、**起動確認（/health）** を押す（表示は実疎通結果のみ。ブラウザキャッシュは使わない）  
   - アプリ起動時は全画面ゲートで health のあと、既知コード lookup が 200＋商品名になるまで確認（成功まで操作ブロック）。PC／キオスクではパッド ready の継続受信も待つ。失敗時は仮商品プレイ可に切り替え、背面リトライも継続
   - 成功時: 宅内API URL を確認先（既定 `http://127.0.0.1:8787/`）へ保存し、**外部DB補助** を ON
   - 手動でも可: **既定URLを保存して補助ON**、または URL を直接入力
   - 管理の「接続成功」はエンドポイント到達（health＋lookup の 200/404）。起動ゲートの完了は、それに加えて既知コード照会の 200 成功を見る
4. 別マシン／Pi → 保護者 PC のプロキシ: `http://192.168.1.10:8787/` など（末尾 `/` ありでもなしでも可。プロキシは `--host 0.0.0.0`）
5. 未登録 JAN をスキャン → 裏で名前／価格が更新される。初回失敗時は同じ JAN を自動再試行する

**画面でできること**: 手順案内・リンク・コピー・`/health` 確認・URL 保存／外部DB補助 ON。  
**できないこと**: OS インストーラの自動実行や、ブラウザ内だけで Client ID を秘匿した Yahoo 呼び出し（ブラウザ権限外）。

Pages のオリジンから宅内 IP へ届くこと（同一 LAN・HTTP 混在の注意）。届かない場合は Pi などプレイ端末から宅内 URL で静的配信する運用も可。

### クレジット表示

- Yahoo を使うとき（宅内 API URL 設定時）: 画面下部に **「Webサービス by Yahoo! JAPAN」**（規定クレジット・API ドキュメントへのリンク付き）
- Open Food Facts を使うとき: 画面下部に出典（ODbL）の短い表記
- クレジット画像／文言の改変はしないでください  
  参考: [Yahoo! JAPAN Webサービス クレジット表示](https://developer.yahoo.co.jp/attribution/)

**秘密情報**: `YAHOO_CLIENT_ID` や `local_proxy/config.local.json` はリポジトリにコミットしないでください。

## デモ用 JAN

初回起動時に端末ストレージへデモ商品をシードします（実在商品の保証はありません。チェックディジットは有効）。

- `4901234567894` … おもちゃばこ（デモ）
- `4901777018891` … お茶（デモ）
- `4902102072618` … おかし（デモ）

手動テスト例: 無効 CD の `4901234567890` はエラーになること。

## バージョン更新手順

アプリの semver はルートの `package.json` の `version` です。  
ビルド時に画面フッターへ `v0.15.0` のように埋め込まれます（dev／静的ビルドとも同じ）。

1. `package.json` の `"version"` を上げる。セマンティックバージョニングに従う
2. 必要なら `npm install` で `package-lock.json` の `version` も揃える
3. コミットして `main` へマージ → Pages デプロイ後、画面下に新しい `v…` が表示される

メジャー／マイナー／パッチの目安: 壊れる変更 → major、機能追加 → minor、修正のみ → patch。

## ディレクトリ

```
src/           静的フロント（Vite + TypeScript）
public/        操作コード印刷ページなど
local_proxy/   ローカル Python lookup プロキシ（任意・常駐サーバー不要）
docker/        宅内 Docker lookup プロキシ（任意・Portainer 想定）
.github/       Pages デプロイ / CI
```

## ライセンス

MIT（効果音は Web Audio 合成のため追加アセットライセンスなし）  
外部商品データ利用時は各サービスの利用規約・クレジットに従ってください。

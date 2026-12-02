# ToyCashRegister

子供向けのおもちゃキャッシュレジスターです。USB バーコードスキャナで本物の JAN を読み取り、商品名・合計を大きく表示し、現金ごっこ／キャッシュレスごっこまで遊べます。

- **対象**: 幼児〜小学校低学年のおままごと（実店舗の会計・決済ではありません）
- **表示**: 縦置きモニタ前提（WIDE XGA〜FHD portrait）。タッチなし
- **入力**: スキャナ（HID）／キーボード／操作 QR
- **公開**: GitHub Pages 静的 UI 優先。秘密情報が要る enrichment は宅内 Docker プロキシ
- **永続化**: サーバー DB なし。商品・会計履歴・設定はブラウザ **LocalStorage**
- **Pi 専用パッケージ**: **保留**（Web／Pages 中心）

## バージョン

現行: **0.2.0**（画面フッターの `v…` と `package.json` の `version` を一致させます）。  
変更の都度 semver を上げてください。

## 主な機能

| 機能 | 内容 |
| --- | --- |
| スキャン登録 | JAN-13 / EAN-8 / UPC-A。チェックディジット不一致はエラー（受付拒否） |
| 仮商品 | 未登録でも即カート。裏で外部 DB 補助（可能なら） |
| カート | 点数・直前取消・全クリア（キーまたは操作 QR） |
| 現金ごっこ | 預かり入力 → おつり表示 |
| キャッシュレスごっこ | 汎用デモ QR → 約 1.5 秒の処理演出 → 完了（実決済なし） |
| 保護者メニュー | 設定・商品マスタ編集・会計履歴（`,` キー） |
| 操作 QR 印刷 | `/op-qr.html` をブラウザ印刷（PDF 保存可） |
| 効果音 | Web Audio 合成（ライセンス安全）。読み上げは初期 OFF |
| オフライン | 登録／仮登録済みはネットなしで動作 |

## LocalStorage

サーバー側 DB は使いません。データはこの端末のブラウザにだけ残ります。

| キー | 内容 |
| --- | --- |
| `tcr.master.v1` | 商品マスタ（JAN・名前・価格など） |
| `tcr.settings.v1` | 管理者設定（効果音／読み上げ／enrichment／宅内 API URL） |
| `tcr.history.v1` | 決済・会計の簡易履歴（直近最大 200 件） |

制約（短く）:

- **容量**: ブラウザ依存。目安はオリジンあたり約 5MB
- **クリア**: 保護者メニューから「履歴を消す」「LocalStorageを全消去」。ブラウザのサイトデータ削除でも消える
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

専用パッケージは保留です。Pages（または宅内静的配信）を Chromium キオスクで開きます。

1. Chromium をキオスクで Pages URL（または宅内静的サーバ）を開く
2. OS／ディスプレイ設定でモニタを **portrait 回転**
3. USB HID スキャナとキーボードを接続
4. フォーカスはアプリ側でスキャン入力へ自動復帰

例（参考）:

```bash
chromium-browser --kiosk --app=https://kawagury.github.io/toy-cash-register/
```

## キー／操作 QR

| キー | 操作 QR | 動作 |
| --- | --- | --- |
| （バーコード+Enter） | — | 商品追加 |
| `A` | `TCR:CMD:CHECKOUT` | お会計 |
| `Esc` | `TCR:CMD:UNDO` | 戻る／直前1点取消 |
| `C` | `TCR:CMD:CLEAR` | 全クリア（確認あり） |
| `M` | `TCR:CMD:PAY:CASH` | 現金ごっこ |
| `Q` | `TCR:CMD:PAY:QR` | キャッシュレスごっこ |
| `Enter` | `TCR:CMD:CONFIRM` | 預かり確定など |
| `S` | — | 効果音 ON/OFF |
| `,` | — | 保護者メニュー |

印刷用: デプロイ後の `/op-qr.html`（ローカルなら `public/op-qr.html`）。保護者メニューの「操作QRを印刷」からも開けます。専用 PDF 生成はせず、ブラウザの印刷ダイアログで PDF 保存できます。

## 外部 DB 補助（任意・宅内 Docker）

Pages 単体でも Open Food Facts（食品名・キー不要）への補助 lookup を試します。  
Yahoo!ショッピング（名前＋価格）を使う場合は **Client ID を GitHub に置かず**、宅内プロキシ経由にします。

```bash
export YAHOO_CLIENT_ID=あなたのClientID
docker compose -f docker/docker-compose.yml up -d --build
```

レジの設定（`,` キー）で「宅内APIのURL」に例: `http://192.168.1.10:8787/` を入れる。

API:

- `GET /health`
- `GET /api/lookup?jan=4901234567894`

## デモ用 JAN

初回起動時に端末ストレージへデモ商品をシードします（実在商品の保証はありません。チェックディジットは有効）。

- `4901234567894` … おもちゃばこ（デモ）
- `4901777018891` … お茶（デモ）
- `4902102072618` … おかし（デモ）

手動テスト例: 無効 CD の `4901234567890` はエラーになること。

## バージョン更新手順

アプリの semver はルートの `package.json` の `version` です。  
ビルド時に画面フッターへ `v0.2.0` のように埋め込まれます（dev／静的ビルドとも同じ）。

1. `package.json` の `"version"` を上げる。セマンティックバージョニングに従う
2. 必要なら `npm install` で `package-lock.json` の `version` も揃える
3. コミットして `main` へマージ → Pages デプロイ後、画面下に新しい `v…` が表示される

メジャー／マイナー／パッチの目安: 壊れる変更 → major、機能追加 → minor、修正のみ → patch。

## ディレクトリ

```
src/           静的フロント（Vite + TypeScript）
public/        操作QR印刷ページなど
docker/        宅内 lookup プロキシ（任意）
.github/       Pages デプロイ / CI
```

## ライセンス

MIT（効果音は Web Audio 合成のため追加アセットライセンスなし）

import "./styles/main.css";
import QRCode from "qrcode";
import {
  addProduct,
  cartTotals,
  clearCart,
  emptyCart,
  formatYen,
  undoLast,
  updateLineProduct,
  type CartState,
} from "./lib/cart";
import {
  isCommandPayload,
  parseCommand,
  type AppCommand,
} from "./lib/commands";
import { enrichProduct } from "./lib/enrich";
import { normalizeAndValidate } from "./lib/jan";
import {
  createProvisional,
  deleteProduct,
  getProduct,
  listProducts,
  saveManualProduct,
  seedDemoProducts,
  type Product,
} from "./lib/master";
import {
  clearPaymentHistory,
  listPayments,
  paymentMethodLabel,
  recordPayment,
  type PaymentRecord,
} from "./lib/history";
import {
  loadSettings,
  saveSettings,
  type AppSettings,
} from "./lib/settings";
import {
  checkProxyHealth,
  copyText,
  DEFAULT_LOCAL_PROXY_URL,
  PROXY_SETUP_SNIPPET,
  PROXY_START_CMD,
  REPO_CLONE_CMD,
  REPO_PAGE_URL,
  REPO_ZIP_URL,
} from "./lib/proxyGuide";
import {
  clearAllAppStorage,
  estimateStoredBytes,
  LOCAL_STORAGE_SOFT_LIMIT_BYTES,
} from "./lib/storage";
import {
  playCheckout,
  playError,
  playSuccess,
  speak,
  unlockAudio,
} from "./lib/audio";

type AdminTab = "settings" | "master" | "history";

type Screen =
  | { id: "register" }
  | { id: "error"; message: string }
  | { id: "pay-select" }
  | {
      id: "cash";
      tender: string;
      change: number | null;
      /** 会計開始時の合計（清算後も表示用に保持） */
      total: number;
    }
  | { id: "qr"; phase: "show" | "processing" | "done"; qrDataUrl: string }
  | { id: "admin"; tab: AdminTab }
  | { id: "confirm-clear" };

interface AppState {
  cart: CartState;
  lastProduct: Product | null;
  flash: "ok" | "error" | null;
  screen: Screen;
  settings: AppSettings;
  statusNote: string;
  masterEditJan: string | null;
  masterMessage: string;
  /** ローカルプロキシ案内のヘルス／コピー結果メッセージ */
  proxyGuideMessage: string;
  proxyGuideBusy: boolean;
}

const root = document.querySelector<HTMLDivElement>("#app")!;
seedDemoProducts();

const state: AppState = {
  cart: emptyCart(),
  lastProduct: null,
  flash: null,
  screen: { id: "register" },
  settings: loadSettings(),
  statusNote: "バーコードをスキャンしてね",
  masterEditJan: null,
  masterMessage: "",
  proxyGuideMessage: "",
  proxyGuideBusy: false,
};

let errorTimer: number | null = null;
let scanTimer: number | null = null;
let hiddenInput: HTMLInputElement | null = null;
/** 会計完了後の遅延リセットを無効化するための世代番号 */
let checkoutEpoch = 0;
/** エラー閉じ直後の Esc キーリピートで取消しないための猶予 */
let ignoreUndoUntil = 0;

function withSound(fn: () => void): void {
  if (state.settings.soundEnabled) fn();
}

function setScreen(screen: Screen): void {
  state.screen = screen;
  render();
  focusScan();
}

function bumpFlash(kind: "ok" | "error"): void {
  state.flash = kind;
  render();
  window.setTimeout(() => {
    state.flash = null;
    render();
  }, 450);
}

function isAdminScreen(): boolean {
  return state.screen.id === "admin";
}

function focusScan(): void {
  if (isAdminScreen()) return;
  requestAnimationFrame(() => {
    hiddenInput?.focus({ preventScroll: true });
  });
}

function goRegister(): void {
  state.screen = { id: "register" };
  state.masterEditJan = null;
  state.masterMessage = "";
  render();
  focusScan();
}

function openAdmin(tab: AdminTab = "settings"): void {
  state.masterMessage = "";
  setScreen({ id: "admin", tab });
}

function handleProductScan(raw: string): void {
  const result = normalizeAndValidate(raw);
  if (!result.ok) {
    const message =
      result.reason === "bad_check_digit"
        ? "このバーコードはよめなかったよ（チェックが合わない）"
        : result.reason === "bad_length"
          ? "このバーコードはよめなかったよ（けたすうがちがう）"
          : "このバーコードはよめなかったよ";
    withSound(playError);
    bumpFlash("error");
    if (errorTimer) window.clearTimeout(errorTimer);
    setScreen({ id: "error", message });
    errorTimer = window.setTimeout(() => {
      if (state.screen.id === "error") goRegister();
    }, 2200);
    return;
  }

  let product = getProduct(result.normalized);
  if (!product) {
    product = createProvisional(result.normalized);
    state.statusNote = "わからない商品を仮とうろくしたよ";
  } else {
    state.statusNote = product.provisional
      ? "仮の商品だよ"
      : "商品をとうろくしたよ";
  }

  state.cart = addProduct(state.cart, product);
  state.lastProduct = product;
  withSound(playSuccess);
  speak(product.name, state.settings.speechEnabled);
  bumpFlash("ok");
  if (state.screen.id !== "register") goRegister();
  else render();

  // 裏で enrichment（失敗しても遊び継続）
  void enrichProduct(result.normalized, state.settings).then((updated) => {
    if (!updated) return;
    state.cart = updateLineProduct(state.cart, updated);
    if (state.lastProduct?.jan === updated.jan) {
      state.lastProduct = updated;
      state.statusNote = "名前／ねだんをみつけたよ";
    }
    render();
  });
}

function dismissError(): void {
  if (errorTimer) {
    window.clearTimeout(errorTimer);
    errorTimer = null;
  }
  if (state.screen.id === "error") {
    ignoreUndoUntil = performance.now() + 1200;
    goRegister();
  }
}

function dispatchCommand(cmd: AppCommand): void {
  const screen = state.screen;

  switch (cmd) {
    case "CHECKOUT": {
      if (screen.id === "error") {
        dismissError();
      }
      if (state.screen.id === "register") {
        if (cartTotals(state.cart).itemCount === 0) {
          state.statusNote = "商品がまだないよ";
          render();
          return;
        }
        setScreen({ id: "pay-select" });
      }
      return;
    }
    case "UNDO": {
      // エラー表示中の Esc は「もどる」のみ（カート取消しない）
      if (screen.id === "error") {
        dismissError();
        return;
      }
      // エラーを閉じた直後のキーリピートで取消に進まない
      if (performance.now() < ignoreUndoUntil) {
        return;
      }
      if (screen.id === "confirm-clear") {
        goRegister();
        return;
      }
      if (
        screen.id === "pay-select" ||
        screen.id === "cash" ||
        screen.id === "qr" ||
        screen.id === "admin"
      ) {
        checkoutEpoch += 1; // 進行中の会計タイマーを無効化
        goRegister();
        return;
      }
      state.cart = undoLast(state.cart);
      state.statusNote = "ひとつ取り消したよ";
      render();
      return;
    }
    case "CLEAR": {
      if (screen.id === "confirm-clear") {
        state.cart = clearCart();
        state.lastProduct = null;
        state.statusNote = "カートを空にしたよ";
        goRegister();
        return;
      }
      if (screen.id === "register") {
        if (state.cart.lines.length === 0) return;
        setScreen({ id: "confirm-clear" });
      }
      return;
    }
    case "PAY:CASH": {
      if (screen.id === "pay-select") {
        setScreen({
          id: "cash",
          tender: "",
          change: null,
          total: cartTotals(state.cart).total,
        });
      }
      return;
    }
    case "PAY:QR": {
      if (screen.id === "pay-select") {
        void startQrPay();
      }
      return;
    }
    case "CONFIRM": {
      if (screen.id === "cash") {
        confirmCash();
      } else if (screen.id === "confirm-clear") {
        state.cart = clearCart();
        state.lastProduct = null;
        state.statusNote = "カートを空にしたよ";
        goRegister();
      }
      return;
    }
    case "SETTINGS": {
      openAdmin("settings");
      return;
    }
    case "SOUND": {
      state.settings.soundEnabled = !state.settings.soundEnabled;
      saveSettings(state.settings);
      state.statusNote = state.settings.soundEnabled
        ? "効果音オン"
        : "効果音オフ";
      if (state.settings.soundEnabled) playSuccess();
      render();
      return;
    }
  }
}

async function startQrPay(): Promise<void> {
  const epoch = ++checkoutEpoch;
  const totals = cartTotals(state.cart);
  const cartSnapshot = state.cart.lines.map((l) => ({ ...l }));
  const payload = `TCR:PAY:DEMO:${Date.now()}`;
  const qrDataUrl = await QRCode.toDataURL(payload, {
    errorCorrectionLevel: "M",
    margin: 1,
    width: 512,
    color: { dark: "#0f4435", light: "#ffffff" },
  });
  setScreen({ id: "qr", phase: "show", qrDataUrl });
  // 見せてから 1〜2 秒の処理演出
  window.setTimeout(() => {
    if (epoch !== checkoutEpoch || state.screen.id !== "qr") return;
    setScreen({ id: "qr", phase: "processing", qrDataUrl });
    window.setTimeout(() => {
      if (epoch !== checkoutEpoch || state.screen.id !== "qr") return;
      withSound(playCheckout);
      recordPayment({
        method: "cashless",
        total: totals.total,
        itemCount: totals.itemCount,
        lines: cartSnapshot,
      });
      state.cart = clearCart();
      state.lastProduct = null;
      state.statusNote = "キャッシュレスごっこ完了！";
      setScreen({ id: "qr", phase: "done", qrDataUrl });
      window.setTimeout(() => {
        if (epoch !== checkoutEpoch) return;
        if (state.screen.id === "qr") goRegister();
      }, 1600);
    }, 1500);
  }, 700);
}

function confirmCash(): void {
  if (state.screen.id !== "cash") return;
  const total = state.screen.total;
  const tenderNum = Number(state.screen.tender || "0");
  if (!Number.isFinite(tenderNum) || tenderNum < total) {
    state.statusNote = "あずかり金額が足りないよ";
    withSound(playError);
    render();
    return;
  }
  const change = tenderNum - total;
  const epoch = ++checkoutEpoch;
  const totals = cartTotals(state.cart);
  const cartSnapshot = state.cart.lines.map((l) => ({ ...l }));
  recordPayment({
    method: "cash",
    total,
    itemCount: totals.itemCount,
    lines: cartSnapshot,
    tender: tenderNum,
    change,
  });
  // おつり表示時点でカートは清算済みにする（遅延クリアが次の取引を消さない）
  state.cart = clearCart();
  state.lastProduct = null;
  setScreen({
    id: "cash",
    tender: String(tenderNum),
    change,
    total,
  });
  withSound(playCheckout);
  speak(`おつりは ${change} 円です`, state.settings.speechEnabled);
  window.setTimeout(() => {
    if (epoch !== checkoutEpoch) return;
    state.statusNote = "ありがとう！またあそぼう";
    if (state.screen.id === "cash") goRegister();
  }, 2200);
}

function onScanLine(text: string): void {
  const value = text.trim();
  if (!value) return;
  void unlockAudio();

  if (isCommandPayload(value)) {
    const cmd = parseCommand(value);
    if (cmd) dispatchCommand(cmd);
    else {
      state.statusNote = "知らない操作QRだよ";
      render();
    }
    return;
  }

  // 会計画面の数字入力はキー側で処理。スキャナの商品はレジ画面で受け付ける。
  if (state.screen.id === "register" || state.screen.id === "error") {
    handleProductScan(value);
  }
}

function onKeyDown(e: KeyboardEvent): void {
  // 設定フォーム入力中はショートカットを抑止
  const target = e.target as HTMLElement | null;
  if (
    target &&
    (target.tagName === "INPUT" ||
      target.tagName === "TEXTAREA" ||
      target.tagName === "SELECT" ||
      target.tagName === "BUTTON") &&
    target !== hiddenInput
  ) {
    if (e.key === "Escape") {
      e.preventDefault();
      goRegister();
    }
    return;
  }

  void unlockAudio();

  if (e.key === "Escape") {
    e.preventDefault();
    // OS のキーリピートで「もどる」直後に取消が走らないようにする
    if (e.repeat) return;
    dispatchCommand("UNDO");
    return;
  }

  if (e.key === "Enter") {
    // スキャン確定は input の keydown / change で処理
    if (state.screen.id === "cash" || state.screen.id === "confirm-clear") {
      e.preventDefault();
      dispatchCommand("CONFIRM");
    }
    return;
  }

  const key = e.key.length === 1 ? e.key.toUpperCase() : e.key;

  if (state.screen.id === "cash") {
    if (state.screen.change !== null) {
      // おつり表示中は金額編集しない
      return;
    }
    if (/^\d$/.test(e.key)) {
      e.preventDefault();
      const tender = (state.screen.tender + e.key).slice(0, 8);
      setScreen({
        id: "cash",
        tender,
        change: null,
        total: state.screen.total,
      });
      return;
    }
    if (e.key === "Backspace") {
      e.preventDefault();
      setScreen({
        id: "cash",
        tender: state.screen.tender.slice(0, -1),
        change: null,
        total: state.screen.total,
      });
      return;
    }
  }

  if (key === "A") {
    e.preventDefault();
    dispatchCommand("CHECKOUT");
    return;
  }
  if (key === "C") {
    e.preventDefault();
    dispatchCommand("CLEAR");
    return;
  }
  if (key === "M") {
    e.preventDefault();
    dispatchCommand("PAY:CASH");
    return;
  }
  if (key === "Q") {
    e.preventDefault();
    dispatchCommand("PAY:QR");
    return;
  }
  if (key === "S") {
    e.preventDefault();
    dispatchCommand("SOUND");
    return;
  }
  if (key === "," || key === ".") {
    // 保護者: カンマで設定
    if (e.shiftKey || key === ",") {
      e.preventDefault();
      dispatchCommand("SETTINGS");
    }
  }
}

function renderLines(): string {
  if (state.cart.lines.length === 0) {
    return `<p class="lead">まだ商品がないよ。スキャンしてね。</p>`;
  }
  const rows = state.cart.lines
    .slice(0, 8)
    .map((l) => {
      const sub = l.unitPrice * l.qty;
      return `<tr>
        <td class="name">${escapeHtml(l.name)}${l.provisional ? " *" : ""}</td>
        <td class="num">${l.qty}</td>
        <td class="num">${formatYen(l.unitPrice)}</td>
        <td class="num">${formatYen(sub)}</td>
      </tr>`;
    })
    .join("");
  return `<table>
    <thead><tr><th>商品</th><th>点</th><th>単価</th><th>小計</th></tr></thead>
    <tbody>${rows}</tbody>
  </table>`;
}

function formatHistoryTime(iso: string): string {
  try {
    return new Intl.DateTimeFormat("ja-JP", {
      timeZone: "Asia/Tokyo",
      month: "numeric",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

function opQrHref(): string {
  // Vite base 配下の public 資産
  const base = import.meta.env.BASE_URL || "/";
  return `${base}op-qr.html`;
}

function renderAdminTabs(active: AdminTab): string {
  const tabs: { id: AdminTab; label: string }[] = [
    { id: "settings", label: "設定" },
    { id: "master", label: "商品マスタ" },
    { id: "history", label: "会計履歴" },
  ];
  return `<div class="admin-tabs" role="tablist">
    ${tabs
      .map(
        (t) =>
          `<button type="button" class="admin-tab ${t.id === active ? "active" : ""}" data-admin-tab="${t.id}">${t.label}</button>`,
      )
      .join("")}
  </div>`;
}

function renderSettingsTab(): string {
  const st = state.settings;
  const used = estimateStoredBytes();
  const usedKb = Math.max(1, Math.round(used / 1024));
  const limitMb = Math.round(LOCAL_STORAGE_SOFT_LIMIT_BYTES / (1024 * 1024));
  const healthTarget = st.apiBaseUrl.trim() || DEFAULT_LOCAL_PROXY_URL;
  return `
    ${renderAdminTabs("settings")}
    <form class="settings-form" id="settings-form">
      <label class="check"><input type="checkbox" name="sound" ${st.soundEnabled ? "checked" : ""}/> 効果音</label>
      <label class="check"><input type="checkbox" name="speech" ${st.speechEnabled ? "checked" : ""}/> 読み上げ（初期OFF）</label>
      <label class="check"><input type="checkbox" name="enrich" ${st.enrichmentEnabled ? "checked" : ""}/> 外部DB補助</label>
      <label>宅内APIのURL（Yahooプロキシ。空ならOFFのみ・キー不要）
        <input type="url" name="api" id="settings-api-url" placeholder="${escapeAttr(DEFAULT_LOCAL_PROXY_URL)}" value="${escapeAttr(st.apiBaseUrl)}" />
      </label>
    </form>
    <p class="lead muted">補助の優先: 宅内URLあり → Yahoo（名前＋価格）第一／だめなら Open Food Facts。URL空 → Open Food Facts のみ（キー不要・主に食品名）。Client ID はアプリに入れず宅内プロキシの環境変数へ。</p>

    <section class="proxy-guide" aria-labelledby="proxy-guide-title">
      <h3 id="proxy-guide-title">ローカルプロキシ</h3>
      <p class="lead muted">ブラウザだけでは Client ID を安全に保持して Yahoo を呼べません。同じ PC／Pi で Python プロキシを起動し、この画面から接続確認します。</p>
      <p class="proxy-limit"><strong>できないこと:</strong> OS インストーラの自動実行や、ブラウザから Client ID を秘匿したまま Yahoo を直接呼ぶこと（ブラウザの権限外です）。ターミナルでの起動は手作業が必要です。</p>

      <ol class="proxy-steps">
        <li><strong>取得</strong>（Mac / Windows / Pi 共通）: ZIP 展開、または clone</li>
        <li><strong>Client ID</strong>（YJDN）を環境変数か <code>local_proxy/config.local.json</code> に入れる（コミット禁止）</li>
        <li>リポジトリルートで <code>python3 -m local_proxy</code>（既定 <code>${escapeHtml(DEFAULT_LOCAL_PROXY_URL)}</code>）</li>
        <li>下の起動確認 → 成功したら宅内API URL を提案／保存し、外部DB補助を ON</li>
      </ol>

      <div class="admin-actions">
        <a class="btn link" href="${escapeAttr(REPO_ZIP_URL)}" target="_blank" rel="noopener">ZIPをダウンロード</a>
        <a class="btn link" href="${escapeAttr(REPO_PAGE_URL)}" target="_blank" rel="noopener">GitHubを開く</a>
        <button type="button" class="btn" id="btn-copy-clone" data-copy="${escapeAttr(REPO_CLONE_CMD)}">cloneコマンドをコピー</button>
        <button type="button" class="btn" id="btn-copy-setup" data-copy-setup>手順をコピー</button>
      </div>

      <pre class="proxy-code" id="proxy-start-snippet">${escapeHtml(PROXY_START_CMD)}</pre>
      <div class="admin-actions">
        <button type="button" class="btn" id="btn-copy-start" data-copy-start>起動コマンドをコピー</button>
      </div>

      <p class="lead muted">Client ID の入れ方: <code>export YAHOO_CLIENT_ID=…</code>（Win: <code>set</code> / PowerShell <code>$env:</code>）、または example をコピーした <code>config.local.json</code>。空のまま起動すると Open Food Facts のみ。</p>

      <div class="proxy-health">
        <p class="lead muted">確認先: <code>${escapeHtml(healthTarget)}</code> の <code>/health</code></p>
        <div class="admin-actions">
          <button type="button" class="btn primary" id="btn-proxy-health" ${state.proxyGuideBusy ? "disabled" : ""}>${state.proxyGuideBusy ? "確認中…" : "起動確認（/health）"}</button>
          <button type="button" class="btn" id="btn-proxy-apply-default">既定URLを保存して補助ON</button>
        </div>
        ${
          state.proxyGuideMessage
            ? `<p class="form-msg proxy-guide-msg" role="status">${escapeHtml(state.proxyGuideMessage)}</p>`
            : ""
        }
      </div>
    </section>

    <div class="admin-actions">
      <a class="btn link" href="${escapeAttr(opQrHref())}" target="_blank" rel="noopener">操作QRを印刷</a>
      <button type="button" class="btn danger" id="btn-clear-all-storage">LocalStorageを全消去</button>
    </div>
    <p class="lead muted">保存量の目安: 約 ${usedKb} KB（上限の目安 ${limitMb} MB・ブラウザ依存）。この端末／このオリジンのみ。別ブラウザやシークレットでは共有されません。</p>
    <p class="lead">Esc でもどる</p>
  `;
}

/** Yahoo / OFF 利用時の規定クレジット（改変しない） */
function renderAttribution(): string {
  if (!state.settings.enrichmentEnabled) return "";
  const hasProxy = Boolean(state.settings.apiBaseUrl.trim());
  const parts: string[] = [];
  if (hasProxy) {
    parts.push(
      `<a class="attr-link" href="https://developer.yahoo.co.jp/about" target="_blank" rel="noopener noreferrer">Webサービス by Yahoo! JAPAN</a>` +
        ` <a class="attr-link muted" href="https://developer.yahoo.co.jp/webapi/shopping/v3/itemsearch.html" target="_blank" rel="noopener noreferrer">商品検索API</a>`,
    );
  }
  parts.push(
    `<a class="attr-link muted" href="https://world.openfoodfacts.org/" target="_blank" rel="noopener noreferrer">Open Food Facts</a>` +
      ` <span class="muted">(ODbL)</span>`,
  );
  return `<p class="api-attribution" aria-label="外部データクレジット">${parts.join(" · ")}</p>`;
}

function renderMasterTab(): string {
  const products = listProducts();
  const editing = state.masterEditJan
    ? products.find((p) => p.jan === state.masterEditJan) ?? null
    : null;
  const rows =
    products.length === 0
      ? `<p class="lead">まだ商品がありません。</p>`
      : `<ul class="master-list">
      ${products
        .map((p) => {
          const active = p.jan === state.masterEditJan ? "active" : "";
          return `<li class="master-item ${active}">
            <button type="button" class="master-pick" data-edit-jan="${escapeAttr(p.jan)}">
              <strong>${escapeHtml(p.name)}</strong>
              <span>${escapeHtml(p.jan)} · ${formatYen(p.price)}${p.provisional ? " · 仮" : ""}</span>
            </button>
            <button type="button" class="btn tiny danger" data-delete-jan="${escapeAttr(p.jan)}">削除</button>
          </li>`;
        })
        .join("")}
    </ul>`;

  return `
    ${renderAdminTabs("master")}
    <form class="settings-form master-form" id="master-form">
      <label>JAN
        <input type="text" name="jan" inputmode="numeric" autocomplete="off" placeholder="4901234567894" value="${escapeAttr(editing?.jan ?? "")}" ${editing ? "readonly" : ""} />
      </label>
      <label>商品名
        <input type="text" name="name" maxlength="40" placeholder="おもちゃばこ" value="${escapeAttr(editing?.name ?? "")}" />
      </label>
      <label>価格（円）
        <input type="number" name="price" min="0" step="1" placeholder="100" value="${editing ? String(editing.price) : ""}" />
      </label>
      <div class="admin-actions">
        <button type="submit" class="btn primary">${editing ? "更新する" : "追加する"}</button>
        ${editing ? `<button type="button" class="btn" id="btn-master-new">新規入力</button>` : ""}
      </div>
      ${state.masterMessage ? `<p class="form-msg">${escapeHtml(state.masterMessage)}</p>` : ""}
    </form>
    ${rows}
    <p class="lead">Esc でもどる</p>
  `;
}

function renderHistoryTab(): string {
  const payments = listPayments(40);
  const rows =
    payments.length === 0
      ? `<p class="lead">まだ会計履歴がありません。</p>`
      : `<ul class="history-list">
      ${payments
        .map((p) => renderHistoryItem(p))
        .join("")}
    </ul>`;
  return `
    ${renderAdminTabs("history")}
    <div class="admin-actions">
      <button type="button" class="btn danger" id="btn-clear-history" ${payments.length === 0 ? "disabled" : ""}>履歴を消す</button>
    </div>
    ${rows}
    <p class="lead">Esc でもどる</p>
  `;
}

function renderHistoryItem(p: PaymentRecord): string {
  const lines = p.lines
    .slice(0, 4)
    .map((l) => `${escapeHtml(l.name)}×${l.qty}`)
    .join("、");
  const more = p.lines.length > 4 ? "…" : "";
  return `<li class="history-item">
    <div class="history-head">
      <strong>${escapeHtml(paymentMethodLabel(p.method))}</strong>
      <span>${escapeHtml(formatHistoryTime(p.at))}</span>
    </div>
    <div class="history-meta">
      <span>${formatYen(p.total)}</span>
      <span>${p.itemCount}てん</span>
      ${
        p.method === "cash" && p.tender != null
          ? `<span>あずかり ${formatYen(p.tender)} / おつり ${formatYen(p.change ?? 0)}</span>`
          : ""
      }
    </div>
    <div class="history-lines">${lines}${more}</div>
  </li>`;
}

function renderOverlay(): string {
  const s = state.screen;
  if (s.id === "register") return "";

  if (s.id === "error") {
    return `<div class="overlay"><div class="panel error-panel">
      <h2>よめなかったよ</h2>
      <p class="big">${escapeHtml(s.message)}</p>
      <p class="lead">Esc でもどる</p>
    </div></div>`;
  }

  if (s.id === "pay-select") {
    const { total } = cartTotals(state.cart);
    return `<div class="overlay"><div class="panel">
      <h2>お会計</h2>
      <p class="big">${formatYen(total)}</p>
      <p class="lead">払い方を選んでね</p>
      <div class="choices">
        <div class="choice"><strong>現金ごっこ</strong><span>キー <kbd>M</kbd> / 操作QR</span></div>
        <div class="choice"><strong>キャッシュレスごっこ</strong><span>キー <kbd>Q</kbd> / 操作QR</span></div>
      </div>
      <p class="lead">Esc でもどる</p>
    </div></div>`;
  }

  if (s.id === "cash") {
    const tender = s.tender ? Number(s.tender) : 0;
    return `<div class="overlay"><div class="panel">
      <h2>現金ごっこ</h2>
      <div class="cash-math">
        <div class="row"><span>合計</span><strong>${formatYen(s.total)}</strong></div>
        <div class="row"><span>あずかり</span><strong>${s.tender ? formatYen(tender) : "—"}</strong></div>
        ${
          s.change !== null
            ? `<div class="row change"><span>おつり</span><span>${formatYen(s.change)}</span></div>`
            : ""
        }
      </div>
      <div class="tender-display">${escapeHtml(s.tender || "0")}</div>
      <p class="lead">数字キーであずかり金額 → Enter で確定</p>
    </div></div>`;
  }

  if (s.id === "qr") {
    const phaseLabel =
      s.phase === "show"
        ? "このコードをかざすイメージ"
        : s.phase === "processing"
          ? "しょりちゅう…"
          : "かんりょう！";
    return `<div class="overlay"><div class="panel">
      <h2>キャッシュレスごっこ</h2>
      <div class="qr-wrap">
        <div class="qr-frame"><img alt="お支払い用のデモQR" src="${s.qrDataUrl}" /></div>
        <div class="qr-caption">${phaseLabel}</div>
        ${s.phase === "processing" ? `<div class="progress"><i></i></div>` : ""}
        <p class="status-msg">※じっさいの決済はしません</p>
      </div>
    </div></div>`;
  }

  if (s.id === "confirm-clear") {
    return `<div class="overlay"><div class="panel">
      <h2>ぜんぶ消す？</h2>
      <p class="lead">もういちど <kbd>C</kbd> または Enter / 操作QRで消す。Esc でキャンセル。</p>
    </div></div>`;
  }

  if (s.id === "admin") {
    const body =
      s.tab === "master"
        ? renderMasterTab()
        : s.tab === "history"
          ? renderHistoryTab()
          : renderSettingsTab();
    return `<div class="overlay"><div class="panel admin-panel">
      <h2>保護者メニュー</h2>
      ${body}
    </div></div>`;
  }

  return "";
}

function render(): void {
  const { total, itemCount } = cartTotals(state.cart);
  const product = state.lastProduct;
  const flashClass =
    state.flash === "ok" ? "flash" : state.flash === "error" ? "flash-error" : "";

  root.innerHTML = `
    <div class="shell">
      <div class="brand">
        <span>ToyCashRegister</span>
        <small>${escapeHtml(state.statusNote)}</small>
      </div>
      <section class="totals ${flashClass}">
        <div class="row">
          <span class="label">ごうけい</span>
          <span class="total-value">${formatYen(total)}</span>
        </div>
        <div class="row">
          <span class="label">てんすう</span>
          <span class="count-value">${itemCount}てん</span>
        </div>
      </section>
      <section class="hero ${flashClass}">
        <div class="eyebrow">さいごにスキャンした商品</div>
        <div class="product-name">${product ? escapeHtml(product.name) : "スキャンしてね"}</div>
        ${
          product
            ? `<div class="product-meta">
                <span>たんか <strong>${formatYen(product.price)}</strong></span>
                <span>JAN ${escapeHtml(product.jan)}</span>
                ${product.provisional ? `<span class="badge">かりしょうひん</span>` : ""}
              </div>`
            : `<div class="product-meta"><span>バーコードスキャナかキーボードでどうぞ</span></div>`
        }
      </section>
      <section class="lines">${renderLines()}</section>
      <div class="hintbar">
        <span><kbd>A</kbd> 会計</span>
        <span><kbd>Esc</kbd> 取消</span>
        <span><kbd>C</kbd> 全クリア</span>
        <span><kbd>S</kbd> 音</span>
        <span><kbd>,</kbd> 設定</span>
      </div>
      <footer class="app-footer">
        ${renderAttribution()}
        <p class="app-version" aria-label="アプリのバージョン">v${escapeHtml(__APP_VERSION__)}</p>
      </footer>
      <input class="scan-input" id="scan-input" autocomplete="off" autocapitalize="off" spellcheck="false" />
      ${renderOverlay()}
    </div>
  `;

  hiddenInput = root.querySelector("#scan-input");
  wireScanInput();
  wireAdminUi();
  focusScan();
}

function wireScanInput(): void {
  if (!hiddenInput) return;
  hiddenInput.onblur = () => {
    // 設定フォーム操作中以外はフォーカス復帰
    if (isAdminScreen()) return;
    window.setTimeout(focusScan, 0);
  };
  hiddenInput.onkeydown = (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      const v = hiddenInput?.value ?? "";
      if (hiddenInput) hiddenInput.value = "";
      onScanLine(v);
    }
  };
  // Enter なし機種向けの自動確定は誤爆しやすいので行わない。
  // 長時間放置された未確定入力だけクリアする。
  hiddenInput.oninput = () => {
    if (scanTimer) window.clearTimeout(scanTimer);
    scanTimer = window.setTimeout(() => {
      if (hiddenInput && document.activeElement === hiddenInput) {
        hiddenInput.value = "";
      }
    }, 1500);
  };
}

function wireAdminUi(): void {
  if (state.screen.id !== "admin") return;

  root.querySelectorAll<HTMLButtonElement>("[data-admin-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const tab = btn.dataset.adminTab as AdminTab;
      state.masterMessage = "";
      setScreen({ id: "admin", tab });
    });
  });

  const settingsForm = root.querySelector<HTMLFormElement>("#settings-form");
  if (settingsForm) {
    const persist = () => {
      const fd = new FormData(settingsForm);
      state.settings = {
        soundEnabled: fd.get("sound") === "on",
        speechEnabled: fd.get("speech") === "on",
        enrichmentEnabled: fd.get("enrich") === "on",
        apiBaseUrl: String(fd.get("api") ?? "").trim(),
      };
      saveSettings(state.settings);
    };
    settingsForm.addEventListener("change", persist);
    settingsForm.addEventListener("input", persist);
  }

  root.querySelector("#btn-clear-all-storage")?.addEventListener("click", () => {
    if (
      !window.confirm(
        "商品マスタ・設定・会計履歴をすべて消します。よろしいですか？",
      )
    ) {
      return;
    }
    clearAllAppStorage();
    seedDemoProducts();
    state.settings = loadSettings();
    state.masterEditJan = null;
    state.masterMessage = "LocalStorage を消してデモ商品を入れ直しました";
    state.proxyGuideMessage = "";
    state.statusNote = "データを消したよ";
    setScreen({ id: "admin", tab: "settings" });
  });

  wireProxyGuideUi();

  const masterForm = root.querySelector<HTMLFormElement>("#master-form");
  if (masterForm) {
    masterForm.addEventListener("submit", (e) => {
      e.preventDefault();
      const fd = new FormData(masterForm);
      const result = saveManualProduct({
        jan: String(fd.get("jan") ?? ""),
        name: String(fd.get("name") ?? ""),
        price: Number(fd.get("price")),
      });
      if (!result.ok) {
        state.masterMessage = result.error;
        render();
        return;
      }
      state.masterEditJan = result.product.jan;
      state.masterMessage = "保存しました";
      state.statusNote = "商品マスタを更新したよ";
      withSound(playSuccess);
      render();
    });
  }

  root.querySelector("#btn-master-new")?.addEventListener("click", () => {
    state.masterEditJan = null;
    state.masterMessage = "";
    render();
  });

  root.querySelectorAll<HTMLButtonElement>("[data-edit-jan]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.masterEditJan = btn.dataset.editJan ?? null;
      state.masterMessage = "";
      render();
    });
  });

  root.querySelectorAll<HTMLButtonElement>("[data-delete-jan]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const jan = btn.dataset.deleteJan;
      if (!jan) return;
      const product = getProduct(jan);
      if (
        !window.confirm(
          `${product?.name ?? jan}（${jan}）を削除しますか？`,
        )
      ) {
        return;
      }
      deleteProduct(jan);
      if (state.masterEditJan === jan) state.masterEditJan = null;
      state.masterMessage = "削除しました";
      state.statusNote = "商品を消したよ";
      render();
    });
  });

  root.querySelector("#btn-clear-history")?.addEventListener("click", () => {
    if (!window.confirm("会計履歴をすべて消しますか？")) return;
    clearPaymentHistory();
    state.statusNote = "履歴を消したよ";
    render();
  });
}

function applyLocalProxySettings(url: string): void {
  state.settings = {
    ...state.settings,
    enrichmentEnabled: true,
    apiBaseUrl: url.replace(/\/?$/, "/"),
  };
  saveSettings(state.settings);
}

function wireProxyGuideUi(): void {
  if (state.screen.id !== "admin" || state.screen.tab !== "settings") return;

  const flashCopy = async (text: string, okMsg: string) => {
    const ok = await copyText(text);
    state.proxyGuideMessage = ok ? okMsg : "コピーできませんでした（手動で選択してください）";
    render();
  };

  root.querySelector("#btn-copy-setup")?.addEventListener("click", () => {
    void flashCopy(PROXY_SETUP_SNIPPET, "手順テキストをコピーしました");
  });

  root.querySelector("#btn-copy-start")?.addEventListener("click", () => {
    void flashCopy(PROXY_START_CMD, "起動コマンドをコピーしました");
  });

  root.querySelectorAll<HTMLButtonElement>("[data-copy]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const text = btn.dataset.copy ?? "";
      void flashCopy(text, "コピーしました");
    });
  });

  root.querySelector("#btn-proxy-apply-default")?.addEventListener("click", () => {
    applyLocalProxySettings(DEFAULT_LOCAL_PROXY_URL);
    state.proxyGuideMessage = `宅内API URL を ${DEFAULT_LOCAL_PROXY_URL} に保存し、外部DB補助を ON にしました（起動確認は別ボタン）`;
    state.statusNote = "プロキシURLを保存したよ";
    render();
  });

  root.querySelector("#btn-proxy-health")?.addEventListener("click", () => {
    void (async () => {
      state.proxyGuideBusy = true;
      state.proxyGuideMessage = "起動確認中…";
      render();
      const result = await checkProxyHealth(state.settings.apiBaseUrl);
      state.proxyGuideBusy = false;
      if (result.ok) {
        applyLocalProxySettings(result.checkedUrl);
        const yahooNote = result.yahoo
          ? "Yahoo Client ID 認識済み"
          : "Yahoo 未設定（Open Food Facts のみ）";
        state.proxyGuideMessage = `接続OK（${result.checkedUrl}）。${yahooNote}。宅内API URL を保存し、外部DB補助を ON にしました。`;
        state.statusNote = "プロキシに接続できたよ";
        withSound(playSuccess);
      } else {
        state.proxyGuideMessage = `接続できません（${result.checkedUrl}）: ${result.error ?? "不明"}。ターミナルで python3 -m local_proxy を起動してから再試行してください。`;
        withSound(playError);
      }
      render();
    })();
  });
}

function escapeHtml(s: string): string {
  return s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function escapeAttr(s: string): string {
  return escapeHtml(s).replaceAll("'", "&#39;");
}

document.addEventListener("keydown", onKeyDown);
document.addEventListener("click", (e) => {
  void unlockAudio();
  const target = e.target as HTMLElement | null;
  if (
    target &&
    (target.closest("input, textarea, select, button, a, label") ||
      isAdminScreen())
  ) {
    return;
  }
  focusScan();
});

render();

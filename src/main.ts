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
  getProduct,
  seedDemoProducts,
  type Product,
} from "./lib/master";
import {
  loadSettings,
  saveSettings,
  type AppSettings,
} from "./lib/settings";
import {
  playCheckout,
  playError,
  playSuccess,
  speak,
  unlockAudio,
} from "./lib/audio";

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
  | { id: "settings" }
  | { id: "confirm-clear" };

interface AppState {
  cart: CartState;
  lastProduct: Product | null;
  flash: "ok" | "error" | null;
  screen: Screen;
  settings: AppSettings;
  statusNote: string;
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

function focusScan(): void {
  if (state.screen.id === "settings") return;
  requestAnimationFrame(() => {
    hiddenInput?.focus({ preventScroll: true });
  });
}

function goRegister(): void {
  state.screen = { id: "register" };
  render();
  focusScan();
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
        screen.id === "settings"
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
      setScreen({ id: "settings" });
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
    (target.tagName === "INPUT" || target.tagName === "TEXTAREA") &&
    target !== hiddenInput
  ) {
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

  if (s.id === "settings") {
    const st = state.settings;
    return `<div class="overlay"><div class="panel">
      <h2>せってい（保護者）</h2>
      <form class="settings-form" id="settings-form">
        <label class="check"><input type="checkbox" name="sound" ${st.soundEnabled ? "checked" : ""}/> 効果音</label>
        <label class="check"><input type="checkbox" name="speech" ${st.speechEnabled ? "checked" : ""}/> 読み上げ（初期OFF）</label>
        <label class="check"><input type="checkbox" name="enrich" ${st.enrichmentEnabled ? "checked" : ""}/> 外部DB補助</label>
        <label>宅内APIのURL（空なら Pages のみ）
          <input type="url" name="api" placeholder="http://192.168.x.x:8787/" value="${escapeAttr(st.apiBaseUrl)}" />
        </label>
        <p class="lead">Esc で保存してもどる</p>
      </form>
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
      <footer class="app-version" aria-label="アプリのバージョン">v${escapeHtml(__APP_VERSION__)}</footer>
      <input class="scan-input" id="scan-input" autocomplete="off" autocapitalize="off" spellcheck="false" />
      ${renderOverlay()}
    </div>
  `;

  hiddenInput = root.querySelector("#scan-input");
  wireScanInput();
  wireSettingsForm();
  focusScan();
}

function wireScanInput(): void {
  if (!hiddenInput) return;
  hiddenInput.onblur = () => {
    // 設定フォーム操作中以外はフォーカス復帰
    if (state.screen.id === "settings") return;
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

function wireSettingsForm(): void {
  const form = root.querySelector<HTMLFormElement>("#settings-form");
  if (!form) return;
  const persist = () => {
    const fd = new FormData(form);
    state.settings = {
      soundEnabled: fd.get("sound") === "on",
      speechEnabled: fd.get("speech") === "on",
      enrichmentEnabled: fd.get("enrich") === "on",
      apiBaseUrl: String(fd.get("api") ?? "").trim(),
    };
    saveSettings(state.settings);
  };
  form.addEventListener("change", persist);
  form.addEventListener("input", persist);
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
document.addEventListener("click", () => {
  void unlockAudio();
  focusScan();
});

render();

import "./styles/main.css";
import QRCode from "qrcode";
import {
  addProduct,
  cartTotals,
  clearCart,
  emptyCart,
  formatYen,
  removeLineQty,
  updateLineProduct,
  type CartState,
} from "./lib/cart";
import {
  digitFromCommand,
  isCommandPayload,
  isDigitCommand,
  parseCommand,
  parseCompleteCommand,
  type AppCommand,
} from "./lib/commands";
import { enrichProduct } from "./lib/enrich";
import { normalizeAndValidate } from "./lib/jan";
import {
  createProvisional,
  deleteProduct,
  getProduct,
  isLookupReadyProduct,
  isSavedLookupProduct,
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
  CameraScanError,
  isCameraScanEnvironmentOk,
  startCameraScan,
  type CameraScanHandle,
} from "./lib/cameraScan";
import {
  INPUT_MODE_PREFERENCES,
  isInputModePreference,
  resolveInputMode,
  resolvedInputModeLabel,
  type ResolvedInputMode,
} from "./lib/inputMode";
import {
  BAG_PRODUCT_JAN,
  DEFAULT_BAG_PRICE_YEN,
  DEFAULT_SETTINGS,
  idleGuideText,
  loadSettings,
  normalizeBagPriceYen,
  saveSettings,
  type AppSettings,
} from "./lib/settings";
import {
  buildPiAutostartInstallCmd,
  buildPiAutostartUninstallCmd,
  buildProxyStartCmd,
  checkProxyHealth,
  copyText,
  DEFAULT_LOCAL_PROXY_URL,
  warmupProxyLookup,
  isProxyTargetOs,
  PI_KIOSK_APP_URL,
  postSystemControl,
  PROXY_SETUP_SNIPPET,
  PROXY_TARGET_OS_OPTIONS,
  proxyTargetOsLabel,
  REPO_CLONE_CMD,
  REPO_PAGE_URL,
  REPO_ZIP_URL,
  YAHOO_CLIENT_ID_PLACEHOLDER,
} from "./lib/proxyGuide";
import {
  clearAllAppStorage,
  estimateStoredBytes,
  IDB_SOFT_LIMIT_BYTES,
  initStorage,
} from "./lib/storage";
import {
  playCheckout,
  playError,
  playStaffCall,
  playSuccess,
  speak,
  unlockAudio,
} from "./lib/audio";
import { R, rb } from "./lib/ruby";
import {
  openPadWindow,
  subscribePadKeys,
  type PadKey,
} from "./lib/padChannel";
import {
  applyNavHighlightClass,
  clearNavHighlight,
  collectNavTargets,
  flashNavActivate,
  moveNavIndex,
  padKeyToDir,
} from "./lib/navHighlight";

type AdminTab = "settings" | "master" | "history";

type BootReadyPhase = "checking" | "ready" | "timeout";

type Screen =
  | { id: "idle" }
  /** 起動時: proxy 準備完了まで操作を止める全画面案内 */
  | { id: "boot-ready"; phase: BootReadyPhase }
  | { id: "member-ask" }
  | { id: "member-scan" }
  | { id: "register" }
  /** 一時ダイアログ。resume があれば閉じたあとそこへ戻る（なければレジ） */
  | { id: "error"; title?: string; message: string; resume?: Screen }
  | { id: "pay-select" }
  | {
      id: "cash";
      tender: string;
      change: number | null;
      /** 会計開始時の合計（清算後も表示用に保持） */
      total: number;
    }
  /** キャッシュレス方式選択（内部 mode は互換のため cpm/mpm） */
  | { id: "cashless-select" }
  /**
   * キャッシュレス実行（コマンド互換のため mode 名は旧称）
   * - cpm: ready=客のスマホ画面コードをスキャナで読む（UI: スマホ画面を読み取り）
   * - mpm: ready=画面にコード表示→客のカメラで読む（UI: カメラで読み取り）
   */
  | {
      id: "cashless";
      mode: "cpm" | "mpm";
      phase: "ready" | "processing" | "done";
      qrDataUrl: string | null;
    }
  /** 決済後のお礼（タイムアウト／スキャンで待受へ）。現金時のみ change を載せる */
  | { id: "thanks"; change?: number }
  | { id: "admin"; tab: AdminTab }
  | { id: "confirm-clear" }
  /** 店員解除後: カート行から1点取消する選択画面 */
  | { id: "remove-line" }
  | { id: "confirm-abort"; resume: Screen }
  /**
   * シャットダウン確認（操作コード TCR:CMD:SHUTDOWN）
   * message: 要求中／失敗をダイアログ内に出す（背面の statusNote だけだと見えない）
   */
  | {
      id: "confirm-shutdown";
      resume: Screen;
      message?: string;
      busy?: boolean;
    }
  | { id: "staff-call"; resume: Screen };

/** ローカルプロキシ /health の画面表示用 */
type ProxyHealthUi = {
  status: "idle" | "checking" | "ok" | "fail";
  checkedAt: string | null;
  checkedUrl: string | null;
  yahoo: boolean | null;
  /** certifi CA 束を使っているか（未対応プロキシは null） */
  certifi: boolean | null;
  /** /api/lookup 疎通（未確認は null） */
  lookup: boolean | null;
  error: string | null;
};

interface AppState {
  cart: CartState;
  lastProduct: Product | null;
  /** 直前スキャンが外部照会の保存データを使っている */
  lastProductUsedSaved: boolean;
  flash: "ok" | "error" | null;
  screen: Screen;
  settings: AppSettings;
  statusNote: string;
  /** ポイントカード読取結果（デモ用・任意） */
  memberId: string | null;
  masterEditJan: string | null;
  masterMessage: string;
  /** コピー成功など一時メッセージ */
  proxyGuideMessage: string;
  proxyHealth: ProxyHealthUi;
}

type AdminScrollPos = { panel: number; list: number };

const root = document.querySelector<HTMLDivElement>("#app")!;

const state: AppState = {
  cart: emptyCart(),
  lastProduct: null,
  lastProductUsedSaved: false,
  flash: null,
  screen: { id: "idle" },
  settings: { ...DEFAULT_SETTINGS },
  statusNote: "読み込み中…",
  memberId: null,
  masterEditJan: null,
  masterMessage: "",
  proxyGuideMessage: "",
  proxyHealth: {
    status: "idle",
    checkedAt: null,
    checkedUrl: null,
    yahoo: null,
    certifi: null,
    lookup: null,
    error: null,
  },
};

/** 照会ウォームアップ待ちの上限 */
const PROXY_READY_GATE_MS = 60_000;
/** PC／キオスクはパッド Chromium 起動が遅いので、往復確認まで長めに待つ */
const PAD_READY_GATE_MS = 90_000;
/** スキャン照会の自動再試行間隔（設定の起動確認と同じく、失敗後にもう一度取る） */
const ENRICH_RETRY_DELAYS_MS = [1200, 2500, 5000];

/** 管理メニューを開く直前の画面（Esc で戻る先） */
let screenBeforeAdmin: Screen | null = null;
/** 起動ゲート用タイマー（成功／解除でクリア） */
let proxyReadyGateTimer: number | null = null;
/** 照会ウォームアップ成功（200＋商品名） */
let lookupWarmOk = false;
/** パッド ready を受信した */
let padReadyReceived = false;
/** pad-ready 受信回数（2回目で経路の継続を見る） */
let padReadyCount = 0;
/** pad-ready 後に /api/pad 受信が成功した */
let padPollOkAfterReady = false;
/** パッド待ちを必須にするか（スマホ以外） */
let padHandshakeRequired = false;
/** いま DOM に出ている管理タブ（state 更新後のパッチでも旧タブを知るため） */
let adminDomTab: AdminTab | null = null;
/** タブごとのスクロール位置（切替後も戻せるようにする） */
const adminScrollByTab: Record<AdminTab, AdminScrollPos> = {
  settings: { panel: 0, list: 0 },
  master: { panel: 0, list: 0 },
  history: { panel: 0, list: 0 },
};

let errorTimer: number | null = null;
/** bumpFlash 解除用（エラー画面の再マウント二重表示を防ぐ） */
let flashTimer: number | null = null;
let scanTimer: number | null = null;
let staffCallTimer: number | null = null;
let hiddenInput: HTMLInputElement | null = null;
/** 手打ち／パッド途中の JAN。render で input が消えても残す */
let scanDraft = "";
/** 会計完了後の遅延リセットを無効化するための世代番号 */
let checkoutEpoch = 0;
/** エラー閉じ直後の Esc キーリピートで取消しないための猶予 */
let ignoreUndoUntil = 0;
/**
 * 操作コード確定直後のスキャナサフィックス Enter を無視する。
 * （START のあとの Enter が次画面の「はい」を押すなど、開始とポイントカードが逆に見えるのを防ぐ）
 */
let ignoreScanEnterUntil = 0;
/**
 * セルフレジ時: 店員が STAFF:ACK / 管理キーのあとだけ
 * 商品取消・カートクリアを許可する
 */
let staffAssistUnlocked = false;
/** パッド別ウィンドウ参照 */
let padWindowRef: Window | null = null;
/** 独自ハイライト枠の現在位置（DOM フォーカスとは独立） */
let navIndex = 0;
/** 画面遷移検知用。変わったらハイライトを先頭へ */
let navScreenKey = "";
/** 本体カメラ読取（#app 外オーバーレイ。render で video を潰さない） */
let cameraHandle: CameraScanHandle | null = null;
let cameraAbort: AbortController | null = null;
let cameraOverlayEl: HTMLDivElement | null = null;

function withSound(fn: () => void): void {
  if (state.settings.soundEnabled) fn();
}

function readAdminScroll(): AdminScrollPos {
  const panel = root.querySelector<HTMLElement>(".admin-panel");
  const list = root.querySelector<HTMLElement>(".master-list, .history-list");
  return {
    panel: panel?.scrollTop ?? 0,
    list: list?.scrollTop ?? 0,
  };
}

function captureAdminFocusSelector(): string | null {
  const panel = root.querySelector<HTMLElement>(".admin-panel");
  if (!panel) return null;
  const active = document.activeElement as HTMLElement | null;
  if (!active || !panel.contains(active)) return null;
  if (active.id) return `#${CSS.escape(active.id)}`;
  if (active.dataset.adminTab) {
    return `[data-admin-tab="${CSS.escape(active.dataset.adminTab)}"]`;
  }
  if (active.dataset.editJan) {
    return `[data-edit-jan="${CSS.escape(active.dataset.editJan)}"]`;
  }
  if (active.getAttribute("name")) {
    return `.admin-panel [name="${CSS.escape(active.getAttribute("name")!)}"]`;
  }
  return null;
}

function applyAdminScroll(pos: AdminScrollPos): void {
  const panel = root.querySelector<HTMLElement>(".admin-panel");
  if (panel) panel.scrollTop = pos.panel;
  const list = root.querySelector<HTMLElement>(".master-list, .history-list");
  if (list) list.scrollTop = pos.list;
}

function restoreAdminFocus(
  focusSelector: string | null,
  tabChanged: boolean,
): void {
  requestAnimationFrame(() => {
    if (!tabChanged && focusSelector) {
      const el = root.querySelector<HTMLElement>(focusSelector);
      if (el) {
        el.focus({ preventScroll: true });
        return;
      }
    }
    if (isAdminScreen()) {
      root
        .querySelector<HTMLElement>(".admin-tab.active")
        ?.focus({ preventScroll: true });
    }
  });
}

function buildAdminOverlayHtml(settled: boolean): string {
  if (state.screen.id !== "admin") return "";
  const s = state.screen;
  const body =
    s.tab === "master"
      ? renderMasterTab()
      : s.tab === "history"
        ? renderHistoryTab()
        : renderSettingsTab();
  const settledClass = settled ? " is-settled" : "";
  // スマホでは Esc／パッドが使えないため、戻るは常にタップ可能にする（PC でも便利）
  return `<div class="overlay${settledClass}"><div class="panel admin-panel">
      <header class="admin-header">
        <h2>管理メニュー</h2>
        <button type="button" class="btn primary" id="btn-admin-back" data-nav="admin-back">${R.modoru()}</button>
      </header>
      ${body}
    </div></div>`;
}

/** オーバーレイ内のタップ戻り（Esc 代替。スマホモード専用） */
function renderPhoneOverlayBack(): string {
  if (!isPhoneInputMode()) return "";
  return `<div class="phone-overlay-back">
    <button type="button" class="btn" id="btn-overlay-back" data-nav="overlay-back">${R.modoru()}</button>
  </div>`;
}

function wirePhoneOverlayBack(): void {
  root.querySelector("#btn-overlay-back")?.addEventListener("click", () => {
    void unlockAudio();
    dispatchCommand("UNDO");
  });
}

function wireAdminBackButton(): void {
  root.querySelector("#btn-admin-back")?.addEventListener("click", () => {
    void unlockAudio();
    dispatchCommand("UNDO");
  });
}

/** PC 向け Esc 案内。スマホではタップ戻るがあるので省略 */
function escBackHint(extra = ""): string {
  if (isPhoneInputMode()) return "";
  const suffix = extra ? ` ${extra}` : "";
  return `<p class="lead muted">Esc で${R.modoru()}${suffix}</p>`;
}

/** 管理メニュー内の更新はシェルを壊さずオーバーレイだけ差し替える */
function tryPatchAdmin(): boolean {
  if (state.screen.id !== "admin") return false;
  const shell = root.querySelector(".shell");
  if (!shell || !root.querySelector(".admin-panel")) return false;

  const nextTab = state.screen.tab;
  const tabChanged = adminDomTab !== null && adminDomTab !== nextTab;
  if (adminDomTab) {
    adminScrollByTab[adminDomTab] = readAdminScroll();
  }
  const focusSelector = tabChanged ? null : captureAdminFocusSelector();

  const brandSmall = root.querySelector(".brand small");
  if (brandSmall) brandSmall.textContent = state.statusNote;

  const html = buildAdminOverlayHtml(true);
  const overlay = root.querySelector(".overlay");
  if (overlay) overlay.outerHTML = html;
  else shell.insertAdjacentHTML("beforeend", html);

  adminDomTab = nextTab;
  wireAdminUi();
  wirePadOpenUi();
  const scrollPos = adminScrollByTab[nextTab] ?? { panel: 0, list: 0 };
  applyAdminScroll(scrollPos);
  restoreAdminFocus(focusSelector, tabChanged);
  syncNavHighlight();
  // ハイライトの scrollIntoView がパネルを先頭へ戻すことがあるので直後に再適用
  requestAnimationFrame(() => {
    applyAdminScroll(scrollPos);
  });
  return true;
}

/**
 * 現金のお預かり入力中はシェル／オーバーレイを壊さず金額だけ更新する。
 * 全 remount + fade-in/rise-in の再走によるちらつきを抑止。
 */
function tryPatchCashTender(): boolean {
  if (state.screen.id !== "cash" || state.screen.change !== null) return false;
  const tenderEl = root.querySelector(".tender-display");
  const azukariEl = root.querySelector("[data-cash-azukari]");
  if (!tenderEl || !azukariEl) return false;

  const tenderStr = state.screen.tender;
  const tenderNum = tenderStr ? Number(tenderStr) : 0;
  tenderEl.textContent = tenderStr || "0";
  azukariEl.textContent = tenderStr ? formatYen(tenderNum) : "—";

  const brandSmall = root.querySelector(".brand small");
  if (brandSmall) brandSmall.textContent = state.statusNote;

  root.querySelector(".overlay")?.classList.add("is-settled");
  return true;
}


function setScreen(screen: Screen): void {
  state.screen = screen;
  render();
  focusScan();
}

function bumpFlash(kind: "ok" | "error"): void {
  state.flash = kind;
  render();
  if (flashTimer) window.clearTimeout(flashTimer);
  flashTimer = window.setTimeout(() => {
    flashTimer = null;
    state.flash = null;
    // エラーオーバーレイ表示中に remount すると入場アニメが再走して二重に見える
    if (state.screen.id === "error") return;
    // 次の JAN 手打ち途中なら flash 解除の remount で桁を落とさない
    renderAvoidingScanInterrupt();
  }, 450);
}

function isAdminScreen(): boolean {
  return state.screen.id === "admin";
}

/** 設定希望を解決した入力モード（PC＝スキャナ／パッド、スマホ＝本体タップ） */
function currentInputMode(): ResolvedInputMode {
  return resolveInputMode(state.settings.inputModePreference);
}

function isPhoneInputMode(): boolean {
  return currentInputMode() === "phone";
}

function focusScan(): void {
  if (isAdminScreen()) return;
  // スマホモードはタップ操作優先（隠し input へ常時フォーカスしない）
  if (isPhoneInputMode()) return;
  // 起動直後のスキャナは rAF 待ちだと先頭桁が落ちるので、すぐ戻す
  hiddenInput?.focus({ preventScroll: true });
  requestAnimationFrame(() => {
    hiddenInput?.focus({ preventScroll: true });
  });
}

/** ハイライトリセット判定用の画面キー */
function screenNavKey(): string {
  const s = state.screen;
  if (s.id === "cashless") return `cashless:${s.mode}:${s.phase}`;
  if (s.id === "cash") return `cash:${s.change === null ? "tender" : "change"}`;
  if (s.id === "admin") return `admin:${s.tab}`;
  if (s.id === "error") return `error`;
  if (s.id === "confirm-abort") return `confirm-abort`;
  if (s.id === "confirm-shutdown") return `confirm-shutdown`;
  if (s.id === "staff-call") return `staff-call`;
  if (s.id === "remove-line") return `remove-line`;
  if (s.id === "boot-ready") return `boot-ready:${s.phase}`;
  // 空↔商品ありでお会計の enabled が変わるので、初期枠を取り直す
  if (s.id === "register") {
    return state.cart.lines.length === 0 ? "register:empty" : "register:ready";
  }
  return s.id;
}

function isNavTargetDisabled(el: HTMLElement): boolean {
  if (el.hasAttribute("disabled") || el.getAttribute("aria-disabled") === "true") {
    return true;
  }
  if (el instanceof HTMLButtonElement && el.disabled) return true;
  return false;
}

/**
 * 中断・パッドを開くより「進む」系を優先した初期ハイライト位置。
 * 待ち受け→開始、スキャン→お会計、など。
 */
function preferredForwardNavIndex(targets: HTMLElement[]): number {
  if (targets.length === 0) return 0;
  const find = (pred: (el: HTMLElement) => boolean): number =>
    targets.findIndex((el) => pred(el) && !isNavTargetDisabled(el));

  const id = state.screen.id;
  if (id === "idle") {
    const mybag = find((el) => el.id === "btn-start-mybag");
    if (mybag >= 0) return mybag;
    const bag = find((el) => el.id === "btn-start-bag");
    if (bag >= 0) return bag;
  }
  if (id === "boot-ready") {
    const start = find((el) => el.id === "btn-boot-start");
    if (start >= 0) return start;
    const provisional = find((el) => el.id === "btn-boot-provisional");
    if (provisional >= 0) return provisional;
    const retry = find((el) => el.id === "btn-boot-retry");
    if (retry >= 0) return retry;
  }
  if (id === "register") {
    // 空カートで disabled でも枠はお会計へ（中断に落ちない）
    const checkoutAny = targets.findIndex((el) => el.id === "btn-checkout");
    if (checkoutAny >= 0) return checkoutAny;
  }
  if (id === "member-ask") {
    const yes = find((el) => el.id === "btn-member-yes");
    if (yes >= 0) return yes;
  }
  if (id === "pay-select") {
    const qr = find((el) => el.id === "btn-pay-qr");
    if (qr >= 0) return qr;
  }
  if (id === "cashless-select") {
    const mpm = find((el) => el.id === "btn-pay-mpm");
    if (mpm >= 0) return mpm;
  }
  if (id === "confirm-abort") {
    const cancel = find((el) => el.id === "btn-abort-cancel");
    if (cancel >= 0) return cancel;
  }
  if (id === "confirm-shutdown") {
    // 誤操作防止: 既定は「いいえ」
    const cancel = find((el) => el.id === "btn-shutdown-cancel");
    if (cancel >= 0) return cancel;
  }

  const primary = find(
    (el) =>
      el.classList.contains("primary") ||
      el.classList.contains("choice-btn-primary"),
  );
  if (primary >= 0) return primary;

  const nonAbort = find(
    (el) =>
      el.id !== "btn-abort" &&
      el.id !== "btn-open-pad" &&
      el.id !== "btn-staff-call",
  );
  if (nonAbort >= 0) return nonAbort;
  return 0;
}

/** 入場時にナビ枠を付けない画面 */
function screenStartsWithoutNavHighlight(): boolean {
  // thanks: 押しやすいのがパッドを開く程度
  return state.screen.id === "thanks";
}

function syncNavHighlight(resetIfScreenChanged = true): void {
  const key = screenNavKey();
  if (resetIfScreenChanged && key !== navScreenKey) {
    navScreenKey = key;
    // thanks はなし。他は進む系ボタンを初期位置に
    navIndex = screenStartsWithoutNavHighlight() ? -1 : -2;
  } else {
    navScreenKey = key;
  }
  const apply = (): void => {
    const targets = collectNavTargets(root);
    if (targets.length === 0) {
      navIndex = 0;
      clearNavHighlight(root);
      return;
    }
    if (navIndex < 0) {
      if (navIndex === -1) {
        clearNavHighlight(root);
        return;
      }
      // -2: 進む系の初期位置へ解決
      navIndex = preferredForwardNavIndex(targets);
    }
    if (navIndex >= targets.length) navIndex = preferredForwardNavIndex(targets);
    applyNavHighlightClass(targets, navIndex);
  };
  apply();
  // オーバーレイ描画直後の幾何が未確定な場合に備え、次フレームでも再適用
  requestAnimationFrame(apply);
}

function moveHighlight(dir: ReturnType<typeof padKeyToDir>): void {
  const targets = collectNavTargets(root);
  if (targets.length === 0) return;
  // 未選択（-1）からの初回矢印は進む系へ
  if (navIndex < 0) {
    navIndex = preferredForwardNavIndex(targets);
    applyNavHighlightClass(targets, navIndex);
    focusScan();
    return;
  }
  navIndex = moveNavIndex(targets, navIndex, dir);
  applyNavHighlightClass(targets, navIndex);
  focusScan();
}

/** ハイライト中の操作を実行。対象が無ければ false */
function activateHighlighted(): boolean {
  if (navIndex < 0) return false;
  const targets = collectNavTargets(root);
  if (targets.length === 0) return false;
  if (navIndex >= targets.length) navIndex = 0;
  const el = targets[navIndex]!;
  flashNavActivate(el);
  // click はフォーカスを移すことがあるため、直後にスキャナへ戻す
  el.click();
  focusScan();
  return true;
}

function handleEnterAction(): void {
  // 操作コード読取直後のサフィックス Enter は次画面の決定に使わない
  if (performance.now() < ignoreScanEnterUntil) return;
  // 一時ダイアログは Enter で閉じる（お預かり不足の長め表示など）
  if (state.screen.id === "error") {
    dismissError();
    return;
  }
  // 確認ダイアログは文言どおり Enter=はい。
  // ハイライト既定が「いいえ」のため activateHighlighted すると
  // スキャナ末尾 Enter で即キャンセルされ、遷移しないように見える。
  if (
    state.screen.id === "confirm-shutdown" ||
    state.screen.id === "confirm-abort"
  ) {
    dispatchCommand("CONFIRM");
    return;
  }
  if (activateHighlighted()) return;
  if (
    state.screen.id === "idle" ||
    state.screen.id === "boot-ready" ||
    state.screen.id === "thanks" ||
    state.screen.id === "cash" ||
    state.screen.id === "confirm-clear" ||
    state.screen.id === "remove-line" ||
    state.screen.id === "staff-call" ||
    (state.screen.id === "cashless" &&
      state.screen.mode === "mpm" &&
      state.screen.phase === "ready")
  ) {
    dispatchCommand("CONFIRM");
  }
}

/** スキャナ由来の操作コードを処理したあと、続く Enter を短時間無視する */
function noteCommandConsumedFromScan(): void {
  // HID スキャナによっては末尾 Enter が 450ms 超で届き、確認ダイアログを誤作動させる
  ignoreScanEnterUntil = performance.now() + 1200;
}

/** パッド操作後に本体ウィンドウ＋スキャナ入力へフォーカスを戻す */
function reclaimFocusFromPad(): void {
  try {
    window.focus();
  } catch {
    /* ignore */
  }
  focusScan();
}

/** 隠し input とスキャン画面のミラーを同じ draft に揃える */
function setScanDraft(value: string): void {
  scanDraft = value;
  if (hiddenInput) hiddenInput.value = value;
  updateScanBufferUi();
}

function clearScanDraft(): void {
  setScanDraft("");
}

function updateScanBufferUi(): void {
  const wrap = root.querySelector<HTMLElement>("#scan-buffer");
  const valueEl = root.querySelector<HTMLElement>("#scan-buffer-value");
  const digitsEl = root.querySelector<HTMLElement>("#scan-buffer-digits");
  if (!wrap || !valueEl) return;
  const v = scanDraft;
  if (!v) {
    wrap.hidden = true;
    valueEl.textContent = "";
    if (digitsEl) digitsEl.textContent = "";
    return;
  }
  wrap.hidden = false;
  valueEl.textContent = v;
  if (digitsEl) digitsEl.textContent = `${v.length}桁`;
}

/** パッド経由の手打ち／スキャナ入力を本体へ反映 */
function bumpScanIdleClear(): void {
  if (scanTimer) window.clearTimeout(scanTimer);
  scanTimer = window.setTimeout(() => {
    if (hasScanDraft()) clearScanDraft();
  }, 12_000);
}

/** 未確定バッファがあれば操作コード／JAN として確定する */
function commitScanDraftIfAny(): boolean {
  const v = (hiddenInput?.value || scanDraft).trim();
  if (!v) return false;
  clearScanDraft();
  onScanLine(v);
  return true;
}

/** スキャナ／手打ちバッファに未確定文字があるか */
function hasScanDraft(): boolean {
  return Boolean(scanDraft || hiddenInput?.value);
}

function isScanBufferChar(key: string): boolean {
  return key.length === 1 && /^[0-9a-zA-Z:]$/.test(key);
}

/** 単独押しの 1 キー操作（操作コード途中の A/C などと区別する） */
function isShortcutLetterKey(key: string): boolean {
  return key.length === 1 && /^[acmqshx]$/i.test(key);
}

/**
 * scan-input 以外にフォーカスがあるとき、HID スキャナの文字を取りこぼさない。
 * TCR:CMD:SHUTDOWN の C が「全クリア」になると、店員解除後です、と出てしまう。
 */
function captureLooseScanKey(e: KeyboardEvent): boolean {
  if (isAdminScreen() || isPhoneInputMode()) return false;
  if (!isScanBufferChar(e.key)) return false;
  if (document.activeElement === hiddenInput) return false;
  // バッファが空の A/C などは従来どおりショートカット
  if (!hasScanDraft() && isShortcutLetterKey(e.key)) return false;
  e.preventDefault();
  appendScanBufferChar(e.key);
  return true;
}

/**
 * JAN／操作コード入力中だけ 1 キーショートカットを抑止する。
 * 端切れバッファがあるだけで `,`（設定）まで潰すと、キーがバッファに吸い込まれて行き詰まる。
 */
function shouldBlockShortcutsForScanDraft(): boolean {
  if (!hasScanDraft()) return false;
  const draft = (hiddenInput?.value || scanDraft).trim();
  if (!draft) return false;
  const upper = draft.toUpperCase();
  if (upper.startsWith("TCR")) return true;
  // 数字だけの途中入力（JAN／お預かり前の誤バッファ）
  if (/^\d+$/.test(draft)) return true;
  // 英数字混在の未完成（操作コード途中など）
  if (/^[0-9A-Z:]+$/i.test(draft)) return true;
  // 端切れに記号が混ざっただけならショートカットを通す（`,` 誤混入からの脱出）
  return false;
}

/** プロキシ再接続などで全 remount すると、HID 連打中の桁が欠けることがある */
function renderAvoidingScanInterrupt(): void {
  // バッファに1文字でもあれば remount しない（起動直後の proxy 完了レース対策）
  if (hasScanDraft()) {
    const brandSmall = root.querySelector(".brand small");
    if (brandSmall) brandSmall.textContent = state.statusNote;
    return;
  }
  render();
}

function clearLastProduct(): void {
  state.lastProduct = null;
  state.lastProductUsedSaved = false;
}

function applyEnrichedProduct(updated: Product, statusNote: string): void {
  state.cart = updateLineProduct(state.cart, updated);
  if (state.lastProduct?.jan === updated.jan) {
    state.lastProduct = updated;
    state.lastProductUsedSaved = false;
    state.statusNote = statusNote;
  }
  if (state.screen.id === "error") return;
  renderAvoidingScanInterrupt();
}

/** 保存データ表示中なら、接続復旧後に静かに名前・価格を取り直す */
async function refreshSavedLastProductIfNeeded(): Promise<void> {
  const product = state.lastProduct;
  if (!product || !state.lastProductUsedSaved) return;
  if (!state.settings.enrichmentEnabled) return;
  const updated = await enrichProduct(product.jan, state.settings);
  if (!updated) return;
  if (state.lastProduct?.jan !== product.jan) return;
  const changed =
    updated.name !== product.name || updated.price !== product.price;
  applyEnrichedProduct(
    updated,
    changed ? "名前・価格を更新しました" : state.statusNote,
  );
}

/** 接続復旧後、直前の仮商品があれば再照会する */
async function retryEnrichLastProductIfNeeded(): Promise<void> {
  const product = state.lastProduct;
  if (product?.provisional) {
    if (!state.settings.apiBaseUrl.trim()) return;
    const updated = await enrichProduct(product.jan, state.settings);
    if (!updated) return;
    applyEnrichedProduct(updated, "名前・価格を再取得しました");
    return;
  }
  await refreshSavedLastProductIfNeeded();
}

/** スキャン直後の照会失敗時、同じ JAN を数回取り直す */
async function retryEnrichScan(jan: string): Promise<Product | null> {
  for (const delay of ENRICH_RETRY_DELAYS_MS) {
    await new Promise<void>((resolve) => {
      window.setTimeout(resolve, delay);
    });
    if (state.lastProduct?.jan !== jan) return null;
    if (!state.lastProduct.provisional) return state.lastProduct;
    const updated = await enrichProduct(jan, state.settings);
    if (updated) return updated;
  }
  return null;
}

/**
 * 起動確認（/health＋lookup）。管理ボタン・操作コード・パッドから共用。
 * スキャナ入力中は全 remount しない。
 */
async function runProxyHealthCheck(opts?: {
  /** 管理画面向けの長文メッセージを残す */
  verbose?: boolean;
}): Promise<boolean> {
  const verbose = Boolean(opts?.verbose);
  // 手動再確認では背面リトライ枠をやり直す
  resetProxyReconnectSchedule();
  state.proxyHealth = {
    status: "checking",
    checkedAt: null,
    checkedUrl: null,
    yahoo: null,
    certifi: null,
    lookup: null,
    error: null,
  };
  if (verbose) state.proxyGuideMessage = "";
  if (isBootReadyScreen() && state.screen.id === "boot-ready") {
    // タイムアウト画面からの再確認中は checking 表示に戻す
    if (state.screen.phase !== "ready") {
      state.screen = { id: "boot-ready", phase: "checking" };
    }
  }
  renderAvoidingScanInterrupt();

  const result = await checkProxyHealth(state.settings.apiBaseUrl);
  const checkedAt = new Date().toISOString();
  if (result.ok) {
    applyLocalProxySettings(result.checkedUrl);
    const certifi =
      typeof result.certifi === "boolean" ? result.certifi : null;
    state.proxyHealth = {
      status: "ok",
      checkedAt,
      checkedUrl: result.checkedUrl,
      yahoo: Boolean(result.yahoo),
      certifi,
      lookup: result.lookup === true,
      error: null,
    };
    if (!result.yahoo) {
      if (verbose) {
        state.proxyGuideMessage =
          "接続OK（/health と /api/lookup）。ただし Yahoo Client ID 未設定のため、一般 JAN の照会は失敗しやすいです。起動コマンドに Client ID を入れてプロキシを再起動してください。";
      }
      state.statusNote = "プロキシ接続（Yahoo 未設定）";
    } else if (certifi === false) {
      if (verbose) {
        state.proxyGuideMessage =
          "接続OK。Yahoo 利用時は certifi 未導入のため、Win/Pi では pip install -r local_proxy/requirements.txt 後に再起動を推奨します。";
      }
      state.statusNote = "プロキシに接続しました";
    } else {
      if (verbose) {
        state.proxyGuideMessage =
          "宅内API URL を保存し、外部DB補助を ON にしました（health＋lookup 確認済み）。";
      }
      state.statusNote = "プロキシに接続しました";
    }
    const warmed = await ensureLookupWarmup(
      result.checkedUrl,
      Boolean(result.yahoo),
    );
    if (!warmed) {
      state.statusNote = "プロキシには届きましたが、商品照会の準備がまだです";
      if (verbose) {
        state.proxyGuideMessage =
          "接続はできましたが、既知コードの照会がまだ成功していません。少し待って再確認してください。";
      }
      withSound(playError);
      if (isBootReadyScreen()) {
        if (
          state.screen.id === "boot-ready" &&
          state.screen.phase === "checking" &&
          proxyReadyGateTimer == null
        ) {
          showBootReadyTimeout();
        } else {
          renderAvoidingScanInterrupt();
        }
      } else {
        renderAvoidingScanInterrupt();
      }
      scheduleProxyReconnect();
      return false;
    }
    withSound(playSuccess);
    if (isBootReadyScreen()) {
      promoteBootReadyIfNeeded();
    } else {
      renderAvoidingScanInterrupt();
    }
    void retryEnrichLastProductIfNeeded();
    return true;
  }

  state.proxyHealth = {
    status: "fail",
    checkedAt,
    checkedUrl: result.checkedUrl,
    yahoo: typeof result.yahoo === "boolean" ? result.yahoo : null,
    certifi: typeof result.certifi === "boolean" ? result.certifi : null,
    lookup: result.lookup === false ? false : null,
    error: result.error ?? "接続できませんでした",
  };
  if (verbose) {
    state.proxyGuideMessage =
      "ターミナルで起動コマンド（pip install 含む）を実行してから再試行してください。health だけ成功して lookup が失敗する場合は URL 末尾やプロキシ再起動を確認してください。";
  } else {
    state.statusNote = "プロキシに接続できませんでした";
  }
  withSound(playError);
  if (isBootReadyScreen()) {
    // 手動再確認でゲートタイマーが無い場合はすぐ timeout に戻す
    if (
      state.screen.id === "boot-ready" &&
      state.screen.phase === "checking" &&
      proxyReadyGateTimer == null
    ) {
      showBootReadyTimeout();
    } else {
      renderAvoidingScanInterrupt();
    }
  } else {
    renderAvoidingScanInterrupt();
  }
  scheduleProxyReconnect();
  return false;
}

/**
 * 操作コード（TCR:CMD:…）が揃ったら Enter 待ちせず確定する。
 * （サフィックス Enter 無しスキャナや、A/C がショートカットに食われるのを防ぐ）
 */
function maybeCommitCommandDraft(): boolean {
  const buffered = (hiddenInput?.value || scanDraft).trim();
  if (!buffered || !isCommandPayload(buffered)) return false;
  // PAY:CPM など、より長いコマンド（PAY:CPM:OK）の接頭辞では確定しない
  if (!parseCompleteCommand(buffered)) return false;
  clearScanDraft();
  noteCommandConsumedFromScan();
  onScanLine(buffered);
  return true;
}

function appendScanBufferChar(ch: string): void {
  // remount 中で input が無くても draft を正本として残す
  const cur = hiddenInput?.value || scanDraft;
  setScanDraft(cur + ch);
  bumpScanIdleClear();
  maybeCommitCommandDraft();
}

function scanBufferBackspace(): void {
  const cur = hiddenInput?.value || scanDraft;
  setScanDraft(cur.slice(0, -1));
  bumpScanIdleClear();
}

/**
 * フォーカス位置に依存せず HID スキャナを拾う。
 * 起動直後やボタンフォーカス中に先頭桁が落ちると「読めません」になる。
 */
function onScanHidCapture(e: KeyboardEvent): void {
  if (isAdminScreen() || isPhoneInputMode()) return;
  if (e.ctrlKey || e.metaKey || e.altKey) return;

  if (e.key === "Enter") {
    if (!hasScanDraft()) return;
    e.preventDefault();
    e.stopPropagation();
    commitScanDraftIfAny();
    return;
  }

  if (e.key === "Backspace" && hasScanDraft()) {
    if (state.screen.id === "cash" && state.screen.change === null) return;
    e.preventDefault();
    e.stopPropagation();
    scanBufferBackspace();
    return;
  }

  if (!isScanBufferChar(e.key)) return;
  if (e.repeat) return;
  // 現金のお預かりはスキャンバッファへ入れない
  if (
    state.screen.id === "cash" &&
    state.screen.change === null &&
    /^\d$/.test(e.key)
  ) {
    return;
  }
  // バッファが空の A/C などはショートカットのまま
  if (!hasScanDraft() && isShortcutLetterKey(e.key)) return;
  if (
    !hasScanDraft() &&
    state.screen.id === "member-ask" &&
    /^[yn]$/i.test(e.key)
  ) {
    return;
  }
  if (
    !hasScanDraft() &&
    state.screen.id === "cashless-select" &&
    /^[12]$/.test(e.key)
  ) {
    return;
  }

  e.preventDefault();
  e.stopPropagation();
  appendScanBufferChar(e.key);
}

/**
 * パッド側で受けたキーを、本体 onKeyDown と同様に処理する。
 * （マルチディスプレイでフォーカスがパッドに残っても操作できるようにする）
 */
function handlePadHid(key: string): void {
  void unlockAudio();
  if (isAdminScreen()) {
    reclaimFocusFromPad();
    return;
  }

  const raw = key === "Delete" ? "Backspace" : key;
  const upper = raw.length === 1 ? raw.toUpperCase() : raw;

  // 現金お預かり
  if (state.screen.id === "cash" && state.screen.change === null) {
    if (raw === "Backspace") {
      cashBackspace();
      reclaimFocusFromPad();
      return;
    }
    if (/^\d$/.test(raw)) {
      appendCashDigits(raw);
      reclaimFocusFromPad();
      return;
    }
  }

  // ポイントカード確認
  if (state.screen.id === "member-ask") {
    if (upper === "Y") {
      dispatchCommand("MEMBER:YES");
      reclaimFocusFromPad();
      return;
    }
    if (upper === "N") {
      dispatchCommand("MEMBER:NO");
      reclaimFocusFromPad();
      return;
    }
  }

  // キャッシュレス方式
  if (state.screen.id === "cashless-select") {
    if (raw === "1") {
      dispatchCommand("PAY:CPM");
      reclaimFocusFromPad();
      return;
    }
    if (raw === "2") {
      dispatchCommand("PAY:MPM");
      reclaimFocusFromPad();
      return;
    }
  }

  // 管理メニューは端切れバッファより優先（バッファへ `,` が混入しないようにする）
  if (raw === "," || raw === ".") {
    clearScanDraft();
    dispatchCommand("SETTINGS");
    reclaimFocusFromPad();
    return;
  }

  // バッファ入力中は 1 キーショートカットを抑止（操作コード／JAN の A/C 等）
  if (!shouldBlockShortcutsForScanDraft()) {
    if (upper === "A") {
      dispatchCommand("CHECKOUT");
      reclaimFocusFromPad();
      return;
    }
    if (upper === "C") {
      dispatchCommand("CLEAR");
      reclaimFocusFromPad();
      return;
    }
    if (upper === "M") {
      dispatchCommand("PAY:CASH");
      reclaimFocusFromPad();
      return;
    }
    if (upper === "Q") {
      dispatchCommand("PAY:QR");
      reclaimFocusFromPad();
      return;
    }
    if (upper === "S") {
      dispatchCommand("SOUND");
      reclaimFocusFromPad();
      return;
    }
    if (upper === "X") {
      dispatchCommand("ABORT");
      reclaimFocusFromPad();
      return;
    }
    if (upper === "H") {
      dispatchCommand("STAFF:CALL");
      reclaimFocusFromPad();
      return;
    }
  }

  // 数字・英字・: → スキャナバッファ（JAN／TCR:CMD:…）。`,` は上で処理済み
  if (raw === "Backspace") {
    scanBufferBackspace();
    reclaimFocusFromPad();
    return;
  }
  if (raw.length === 1 && /^[0-9a-zA-Z:]$/.test(raw)) {
    appendScanBufferChar(raw);
    reclaimFocusFromPad();
    return;
  }

  reclaimFocusFromPad();
}

function handlePadKey(key: PadKey): void {
  void unlockAudio();
  // キー処理の前後で本体へフォーカスを戻し、HID スキャナがパッドに吸われないようにする
  reclaimFocusFromPad();
  if (key === "Escape") {
    dispatchCommand("UNDO");
    reclaimFocusFromPad();
    return;
  }
  if (key === "Enter") {
    // パッド Enter でもスキャナ／手打ちバッファを優先して確定する
    const buffered = (hiddenInput?.value ?? scanDraft).trim();
    if (buffered) {
      clearScanDraft();
      onScanLine(buffered);
      reclaimFocusFromPad();
      return;
    }
    handleEnterAction();
    reclaimFocusFromPad();
    return;
  }
  moveHighlight(padKeyToDir(key));
  reclaimFocusFromPad();
}

function openControlPad(): void {
  void unlockAudio();
  if (isPhoneInputMode()) {
    state.statusNote =
      "スマホモードでは操作パッドを使いません（入力モードを PC に切り替えてください）";
    render();
    return;
  }
  const win = openPadWindow(padWindowRef);
  padWindowRef = win;
  if (!win) {
    state.statusNote = "パッドウィンドウを開けませんでした（ポップアップ許可を確認）";
    render();
    return;
  }
  state.statusNote = "操作パッドを開きました（スキャナ入力は本体のまま）";
  // 管理画面のステータスだけ更新したい場合もあるが、簡易に render
  if (state.screen.id === "admin") {
    state.proxyGuideMessage =
      "操作パッドを別ウィンドウで開きました。数字キーはパッド側でも本体へ転送されます。";
  }
  render();
  // 開いた直後にパッドへフォーカスが奪われても本体へ戻す
  reclaimFocusFromPad();
  window.setTimeout(reclaimFocusFromPad, 80);
}

function goRegister(): void {
  state.screen = { id: "register" };
  state.masterEditJan = null;
  state.masterMessage = "";
  render();
  focusScan();
}

function stopStaffCallLoop(): void {
  if (staffCallTimer != null) {
    window.clearInterval(staffCallTimer);
    staffCallTimer = null;
  }
}

function startStaffCallLoop(): void {
  stopStaffCallLoop();
  withSound(playStaffCall);
  staffCallTimer = window.setInterval(() => {
    if (state.screen.id !== "staff-call") {
      stopStaffCallLoop();
      return;
    }
    withSound(playStaffCall);
  }, 2600);
}

function unlockStaffAssist(note?: string): void {
  staffAssistUnlocked = true;
  if (note) state.statusNote = note;
}

/** 店員アシスト解除後のみカート編集可（通常操作では取消・クリア不可） */
function canEditCartItems(): boolean {
  return staffAssistUnlocked;
}

function denyCustomerCartEdit(actionLabel: string): void {
  state.statusNote = `${actionLabel}は店員解除後です（H で呼出 · , または STAFF:ACK）`;
  withSound(playError);
  render();
}

function goIdle(): void {
  checkoutEpoch += 1;
  stopStaffCallLoop();
  staffAssistUnlocked = false;
  if (errorTimer) {
    window.clearTimeout(errorTimer);
    errorTimer = null;
  }
  screenBeforeAdmin = null;
  adminDomTab = null;
  state.cart = clearCart();
  clearLastProduct();
  state.memberId = null;
  state.masterEditJan = null;
  state.masterMessage = "";
  state.flash = null;
  state.statusNote = idleGuideText(state.settings).statusNote;
  state.screen = { id: "idle" };
  render();
  focusScan();
}

/** 決済完了後のお礼画面。数秒で待受、スキャンでも即待受へ。現金時はおつりを同画面に載せる。 */
function goThanks(opts?: { change?: number }): void {
  checkoutEpoch += 1;
  const epoch = checkoutEpoch;
  stopStaffCallLoop();
  staffAssistUnlocked = false;
  if (errorTimer) {
    window.clearTimeout(errorTimer);
    errorTimer = null;
  }
  screenBeforeAdmin = null;
  adminDomTab = null;
  state.cart = clearCart();
  clearLastProduct();
  state.memberId = null;
  state.masterEditJan = null;
  state.masterMessage = "";
  state.flash = null;
  state.statusNote = "ありがとうございました";
  state.screen =
    opts?.change !== undefined
      ? { id: "thanks", change: opts.change }
      : { id: "thanks" };
  render();
  focusScan();
  window.setTimeout(() => {
    if (epoch !== checkoutEpoch) return;
    if (state.screen.id === "thanks") goIdle();
  }, 15000);
}

function skipPointCardScan(): void {
  state.memberId = null;
  state.statusNote = "ポイントカードなしで続けます";
  beginProductScan();
}

/** 待ち受けへ戻る。中断操作では確認ダイアログ（はい／いいえ）を出す。 */
function requestAbort(): void {
  const screen = state.screen;
  if (screen.id === "boot-ready") {
    state.statusNote =
      screen.phase === "checking"
        ? "準備中は中断できません（設定は , キー）"
        : "準備画面では中断できません（はじめる／仮の商品で進んでください）";
    render();
    return;
  }
  if (screen.id === "idle") {
    // 無反応に見えないよう案内する（待ち受けでは中断する会計がない）
    state.statusNote = "待ち受け中は中断できません（シャットダウンは TCR:CMD:SHUTDOWN）";
    render();
    return;
  }
  if (screen.id === "thanks") {
    goIdle();
    return;
  }
  if (screen.id === "confirm-abort") {
    // 確認中に再度 ABORT（X / 操作コード）→ はい相当
    goIdle();
    return;
  }
  if (screen.id === "staff-call") {
    // 店員操作: 呼出解除して待ち受けへ（確認なし）
    stopStaffCallLoop();
    goIdle();
    return;
  }
  if (screen.id === "admin") {
    if (adminDomTab) adminScrollByTab[adminDomTab] = readAdminScroll();
  }
  state.statusNote = "会計を中断しますか？";
  setScreen({ id: "confirm-abort", resume: screen });
}

function cancelAbortConfirm(): void {
  if (state.screen.id !== "confirm-abort") return;
  const resume = state.screen.resume;
  state.statusNote =
    resume.id === "register"
      ? "商品をスキャンしてください"
      : state.statusNote;
  state.screen = resume;
  render();
  focusScan();
}

/** シャットダウン確認を出す（操作コード／管理から共通） */
function requestShutdownConfirm(): void {
  const screen = state.screen;
  if (screen.id === "confirm-shutdown") {
    // 確認中に再度 SHUTDOWN → はい相当
    void executeShutdownFromUi();
    return;
  }
  if (screen.id === "admin") {
    if (adminDomTab) adminScrollByTab[adminDomTab] = readAdminScroll();
  }
  state.statusNote = "シャットダウンしますか？";
  setScreen({ id: "confirm-shutdown", resume: screen });
}

function cancelShutdownConfirm(): void {
  if (state.screen.id !== "confirm-shutdown") return;
  const resume = state.screen.resume;
  state.statusNote =
    resume.id === "register"
      ? "商品をスキャンしてください"
      : resume.id === "idle"
        ? idleGuideText(state.settings).statusNote
        : state.statusNote;
  state.screen = resume;
  render();
  focusScan();
}

/** プロキシ未起動時の Failed to fetch などを子供／保護者向けに短くする */
function formatShutdownError(raw: string | undefined): string {
  const msg = (raw ?? "不明").trim();
  if (/failed to fetch|networkerror|load failed|abort/i.test(msg)) {
    return "プロキシに接続できません（localhost:8787）。管理メニューで起動確認してください";
  }
  return msg;
}

async function executeShutdownFromUi(): Promise<void> {
  if (state.screen.id !== "confirm-shutdown") return;
  if (state.screen.busy) return;
  const resume = state.screen.resume;
  const base = state.settings.apiBaseUrl.trim() || DEFAULT_LOCAL_PROXY_URL;
  state.statusNote = "シャットダウンを要求しています…";
  state.screen = {
    id: "confirm-shutdown",
    resume,
    busy: true,
    message: "シャットダウンを要求しています…",
  };
  render();
  const result = await postSystemControl("shutdown", base);
  if (state.screen.id !== "confirm-shutdown") return;
  if (!result.ok) {
    const detail = formatShutdownError(result.error);
    state.statusNote = `シャットダウンできませんでした: ${detail}`;
    state.screen = {
      id: "confirm-shutdown",
      resume,
      busy: false,
      message: `できませんでした: ${detail}`,
    };
    withSound(playError);
    render();
    return;
  }
  state.statusNote = "シャットダウンを要求しました…";
  state.screen = {
    id: "confirm-shutdown",
    resume,
    busy: true,
    message: "シャットダウンを要求しました。電源が切れるまでお待ちください…",
  };
  render();
}

function callStaff(): void {
  if (!state.settings.selfCheckoutMode) return;
  if (state.screen.id === "staff-call") return;
  if (state.screen.id === "admin") return;
  // 進行中の会計タイマーを止める（呼出中に勝手に完了しない）
  checkoutEpoch += 1;
  if (errorTimer) {
    window.clearTimeout(errorTimer);
    errorTimer = null;
  }
  const resume =
    state.screen.id === "confirm-abort" ||
    state.screen.id === "confirm-shutdown" ||
    state.screen.id === "confirm-clear"
      ? state.screen
      : state.screen;
  state.statusNote = "店員を呼び出しています";
  state.screen = { id: "staff-call", resume };
  startStaffCallLoop();
  render();
  focusScan();
}

function acknowledgeStaffCall(): void {
  unlockStaffAssist("店員が対応しました（Escで行選択取消・Cでクリア可）");
  if (state.screen.id !== "staff-call") {
    render();
    return;
  }
  stopStaffCallLoop();
  const resume = state.screen.resume;
  state.screen = resume;
  render();
  focusScan();
}

function canShowAbortButton(): boolean {
  const id = state.screen.id;
  // 確認・行選択中は本体の中断ボタンを隠す（オーバーレイ操作に集中）
  return (
    id !== "idle" &&
    id !== "boot-ready" &&
    id !== "staff-call" &&
    id !== "thanks" &&
    id !== "confirm-abort" &&
    id !== "confirm-shutdown" &&
    id !== "remove-line" &&
    id !== "confirm-clear"
  );
}

function canShowStaffCallButton(): boolean {
  if (!state.settings.selfCheckoutMode) return false;
  const id = state.screen.id;
  return (
    id !== "staff-call" &&
    id !== "admin" &&
    id !== "thanks" &&
    id !== "boot-ready"
  );
}

function renderSessionChrome(): string {
  // スマホは下部ソフトキーへ集約（上部は空プレースホルダのみ）
  if (isPhoneInputMode()) {
    return `<div class="session-chrome is-empty" role="group" aria-label="セッション操作"></div>`;
  }
  // 中断／店員呼出もハイライトナビ対象（自動収集）。誤操作は中断確認ダイアログで防ぐ。
  const abort = canShowAbortButton()
    ? `<button type="button" class="btn session-btn" id="btn-abort">${R.chudan()}</button>`
    : "";
  const staff = canShowStaffCallButton()
    ? `<button type="button" class="btn session-btn staff-btn" id="btn-staff-call">${R.tenin()}を${R.yobu()}</button>`
    : "";
  // 空でもプレースホルダを出し、welcome-shell の grid 行数を崩さない（中央配置のため）
  return `<div class="session-chrome${abort || staff ? "" : " is-empty"}" role="group" aria-label="セッション操作">${abort}${staff}</div>`;
}

/** スマホモード専用の下部ソフトキー（パッド非依存・dispatchCommand 直結） */
function renderSoftKeyBar(): string {
  if (!isPhoneInputMode()) return "";
  if (isAdminScreen()) return "";
  const id = state.screen.id;
  if (id === "thanks" || id === "staff-call") return "";
  // オーバーレイ内に操作がある画面はパネル側に任せる（背面のバーは触れない）
  if (
    id === "confirm-abort" ||
    id === "confirm-shutdown" ||
    id === "confirm-clear" ||
    id === "pay-select" ||
    id === "cashless-select" ||
    id === "cash" ||
    id === "cashless" ||
    id === "remove-line" ||
    id === "error" ||
    id === "admin"
  ) {
    return "";
  }

  type SoftBtn = {
    key: string;
    label: string;
    cmd?: AppCommand;
    className?: string;
    disabled?: boolean;
  };

  const keys: SoftBtn[] = [];
  const push = (b: SoftBtn) => keys.push(b);

  // 戻る（UNDO）: 待受・起動ゲート以外
  if (id !== "idle" && id !== "boot-ready") {
    push({ key: "undo", label: R.modoru(), cmd: "UNDO" });
  }

  if (canShowAbortButton()) {
    push({
      key: "abort",
      label: R.chudan(),
      cmd: "ABORT",
      className: "soft-key-warn",
    });
  }
  if (canShowStaffCallButton()) {
    push({
      key: "staff",
      label: `${R.tenin()}を${R.yobu()}`,
      cmd: "STAFF:CALL",
    });
  }

  if (id === "register" && canEditCartItems()) {
    push({
      key: "clear",
      label: `${R.zen()}クリア`,
      cmd: "CLEAR",
      className: "soft-key-warn",
    });
  }

  push({ key: "sound", label: R.otoOnOff(), cmd: "SOUND" });
  push({ key: "settings", label: R.settei(), cmd: "SETTINGS" });

  if (keys.length === 0) return "";

  const buttons = keys
    .map((b) => {
      const cls = `btn soft-key${b.className ? ` ${b.className}` : ""}`;
      const dis = b.disabled ? " disabled" : "";
      const cmdAttr = b.cmd ? ` data-soft-cmd="${escapeAttr(b.cmd)}"` : "";
      return `<button type="button" class="${cls}" data-soft-key="${escapeAttr(b.key)}"${cmdAttr}${dis}>${b.label}</button>`;
    })
    .join("");

  return `<nav class="soft-key-bar" aria-label="タッチ操作">${buttons}</nav>`;
}

function wireSoftKeyBar(): void {
  root.querySelectorAll<HTMLButtonElement>("[data-soft-cmd]").forEach((btn) => {
    btn.addEventListener("click", () => {
      void unlockAudio();
      const cmd = btn.dataset.softCmd;
      if (!cmd) return;
      dispatchCommand(cmd as AppCommand);
    });
  });
}

/** 現金画面向けスマホテンキー */
function renderPhoneCashNumpad(): string {
  if (!isPhoneInputMode()) return "";
  if (state.screen.id !== "cash" || state.screen.change !== null) return "";
  const digits = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "⌫", "0", "↵"];
  const cells = digits
    .map((d) => {
      if (d === "⌫") {
        return `<button type="button" class="btn soft-num soft-num-bs" data-soft-cash="backspace" aria-label="一文字消す">⌫</button>`;
      }
      if (d === "↵") {
        return `<button type="button" class="btn primary soft-num soft-num-enter" data-soft-cash="enter" aria-label="確定">${R.kakutei()}</button>`;
      }
      return `<button type="button" class="btn soft-num" data-soft-cash-digit="${d}">${d}</button>`;
    })
    .join("");
  return `<div class="phone-cash-numpad" role="group" aria-label="お預かりテンキー">${cells}</div>`;
}

function wirePhoneCashNumpad(): void {
  root.querySelectorAll<HTMLButtonElement>("[data-soft-cash-digit]").forEach((btn) => {
    btn.addEventListener("click", () => {
      void unlockAudio();
      const d = btn.dataset.softCashDigit;
      if (d) appendCashDigits(d);
    });
  });
  root.querySelector("[data-soft-cash='backspace']")?.addEventListener("click", () => {
    void unlockAudio();
    cashBackspace();
  });
  root.querySelector("[data-soft-cash='enter']")?.addEventListener("click", () => {
    void unlockAudio();
    dispatchCommand("CONFIRM");
  });
}

function phoneConfirmActionsClass(): string {
  return isPhoneInputMode()
    ? "welcome-actions phone-confirm-actions"
    : "welcome-actions";
}

/** フッター用（パッド起動。スマホモードでは出さない。スキャン等ではナビ対象外） */
function renderPadOpenControl(): string {
  if (isPhoneInputMode()) return "";
  const skipNav =
    state.screen.id === "register" ||
    state.screen.id === "idle" ||
    state.screen.id === "thanks"
      ? " data-nav-skip"
      : "";
  return `<button type="button" class="pad-open-btn" id="btn-open-pad" title="Pi横の小型液晶向けパッド"${skipNav}>パッドを${rb("開", "ひら")}く</button>`;
}

/** 入力モード切替（自動／PC／スマホ）。管理・フッタ共用 */
function renderInputModeControl(opts: { id: string; compact?: boolean }): string {
  const pref = state.settings.inputModePreference;
  const resolved = currentInputMode();
  const resolvedLabel = resolvedInputModeLabel(resolved);
  const options = INPUT_MODE_PREFERENCES.map(
    (o) =>
      `<option value="${escapeAttr(o.id)}" ${pref === o.id ? "selected" : ""}>${escapeHtml(o.label)}</option>`,
  ).join("");
  const hint = pref === "auto"
    ? `（いま ${escapeHtml(resolvedLabel)}）`
    : "";
  const label = opts.compact
    ? `${R.nyuuryoku()}`
    : `${R.nyuuryoku()}モード`;
  return `<label class="input-mode-control${opts.compact ? " is-compact" : ""}" for="${escapeAttr(opts.id)}">
    <span class="input-mode-label">${label}</span>
    <select id="${escapeAttr(opts.id)}" name="inputMode" data-nav-skip aria-label="入力モード">
      ${options}
    </select>
    <span class="input-mode-hint muted">${hint}</span>
  </label>`;
}

function persistInputModePreference(raw: string): void {
  if (!isInputModePreference(raw)) return;
  if (state.settings.inputModePreference === raw) return;
  state.settings = { ...state.settings, inputModePreference: raw };
  saveSettings(state.settings);
  // PC 固定や自動でスマホを外したらカメラを閉じる
  if (!isPhoneInputMode()) {
    closeCameraOverlay();
  }
  const resolved = resolvedInputModeLabel(currentInputMode());
  state.statusNote =
    raw === "auto"
      ? `入力モードを自動にしました（いま ${resolved}）`
      : `入力モードを ${resolved} に固定しました`;
  render();
}

/** スマホモードかつ「こちらが読む」画面でカメラボタンを出す */
function canShowCameraScanButton(): boolean {
  if (!isPhoneInputMode()) return false;
  if (isAdminScreen()) return false;
  const id = state.screen.id;
  if (id === "thanks" || id === "staff-call") return false;
  if (id === "confirm-abort" || id === "confirm-shutdown" || id === "confirm-clear") {
    return false;
  }
  if (id === "cashless") {
    return state.screen.mode === "cpm" && state.screen.phase === "ready";
  }
  if (id === "cash") {
    return state.screen.change === null;
  }
  // idle / member / register / error / pay-select / cashless-select / remove-line など
  return true;
}

function stopCameraSession(): void {
  try {
    cameraAbort?.abort();
  } catch {
    /* ignore */
  }
  cameraAbort = null;
  try {
    cameraHandle?.stop();
  } catch {
    /* ignore */
  }
  cameraHandle = null;
}

function closeCameraOverlay(): void {
  stopCameraSession();
  if (cameraOverlayEl) {
    cameraOverlayEl.remove();
    cameraOverlayEl = null;
  }
}

function cameraErrorHtml(err: unknown): string {
  if (err instanceof CameraScanError) {
    if (err.kind === "insecure") {
      return `カメラは <strong>HTTPS</strong>（または localhost）でのみ${rb("使", "つか")}えます。GitHub Pages などで開いてください。`;
    }
    if (err.kind === "permission") {
      return `${R.cameraKyoka()}が${rb("必要", "ひつよう")}です。ブラウザの${R.settei()}でカメラを${rb("許可", "きょか")}して、もう${R.ichido()}${R.saiko()}してください。`;
    }
    if (err.kind === "device") {
      return `${rb("使", "つか")}えるカメラが${rb("見", "み")}つかりませんでした。`;
    }
    if (err.kind === "unsupported") {
      return `このブラウザではカメラ${R.yomitori()}に${rb("対応", "たいおう")}していません。`;
    }
  }
  return `カメラを${rb("開", "ひら")}けませんでした。時間をおいて${R.saiko()}してください。`;
}

function renderCameraOverlayShell(bodyHtml: string): void {
  if (!cameraOverlayEl) {
    cameraOverlayEl = document.createElement("div");
    cameraOverlayEl.id = "tcr-camera-overlay";
    cameraOverlayEl.className = "camera-scan-overlay";
    document.body.appendChild(cameraOverlayEl);
  }
  cameraOverlayEl.innerHTML = `
    <div class="camera-scan-panel" role="dialog" aria-modal="true" aria-labelledby="camera-scan-title">
      <header class="camera-scan-header">
        <h2 id="camera-scan-title">${R.barcodeCameraYomu()}</h2>
        <button type="button" class="btn camera-scan-close" id="btn-camera-close" data-nav-skip>${R.tojiru()}</button>
      </header>
      ${bodyHtml}
      <p class="camera-scan-note lead muted">${R.kyaku()}${R.gawa()}の「${R.cameraYomitori()}」とは${rb("別", "べつ")}です。レジのカメラで商品バーコードや${R.sousa()}コードを${R.yomitori()}ります。</p>
    </div>
  `;
  cameraOverlayEl.querySelector("#btn-camera-close")?.addEventListener("click", () => {
    void unlockAudio();
    closeCameraOverlay();
  });
}

async function openCameraScanOverlay(): Promise<void> {
  void unlockAudio();
  if (!isPhoneInputMode()) {
    state.statusNote = "カメラ読取はスマホモード向けです（入力モードを切替）";
    render();
    return;
  }

  const env = isCameraScanEnvironmentOk();
  if (!env.ok) {
    renderCameraOverlayShell(`
      <p class="camera-scan-error">${cameraErrorHtml(new CameraScanError(env.kind, env.message))}</p>
      <div class="camera-scan-actions">
        <button type="button" class="btn primary" id="btn-camera-retry">${R.saiko()}</button>
      </div>
    `);
    cameraOverlayEl
      ?.querySelector("#btn-camera-retry")
      ?.addEventListener("click", () => {
        void openCameraScanOverlay();
      });
    return;
  }

  stopCameraSession();
  renderCameraOverlayShell(`
    <div class="camera-scan-stage">
      <video class="camera-scan-video" id="camera-scan-video" playsinline muted autoplay></video>
      <div class="camera-scan-frame" aria-hidden="true"></div>
      <p class="camera-scan-status" id="camera-scan-status">${R.yomitori()}準備中…</p>
    </div>
  `);

  const video = cameraOverlayEl?.querySelector<HTMLVideoElement>(
    "#camera-scan-video",
  );
  const statusEl = cameraOverlayEl?.querySelector<HTMLElement>(
    "#camera-scan-status",
  );
  if (!video) return;

  cameraAbort = new AbortController();
  try {
    cameraHandle = await startCameraScan(
      video,
      (text) => {
        closeCameraOverlay();
        withSound(playSuccess);
        state.statusNote = `カメラで${text.length}文字を読み取りました`;
        onScanLine(text);
      },
      { signal: cameraAbort.signal },
    );
    if (statusEl) {
      statusEl.textContent = "";
      statusEl.innerHTML = `バーコードを枠に${rb("合", "あ")}わせてください（${R.yomitori()}中）`;
    }
  } catch (err) {
    stopCameraSession();
    renderCameraOverlayShell(`
      <p class="camera-scan-error">${cameraErrorHtml(err)}</p>
      <div class="camera-scan-actions">
        <button type="button" class="btn primary" id="btn-camera-retry">${R.saiko()}</button>
      </div>
    `);
    cameraOverlayEl
      ?.querySelector("#btn-camera-retry")
      ?.addEventListener("click", () => {
        void openCameraScanOverlay();
      });
  }
}

function renderCameraScanButton(): string {
  if (!canShowCameraScanButton()) return "";
  return `<button type="button" class="btn camera-scan-open-btn" id="btn-camera-open" data-nav="camera-open">${R.barcodeCameraYomu()}</button>`;
}

function wireCameraScanButton(): void {
  root.querySelector("#btn-camera-open")?.addEventListener("click", () => {
    void openCameraScanOverlay();
  });
}

function wireInputModeControls(): void {
  // 管理フォーム内の #settings-input-mode は settingsForm の persist が担当
  const footerSel = root.querySelector<HTMLSelectElement>("#input-mode-footer");
  footerSel?.addEventListener("change", () => {
    void unlockAudio();
    persistInputModePreference(footerSel.value);
  });
}

function wireSessionChrome(): void {
  root.querySelector("#btn-abort")?.addEventListener("click", () => {
    void unlockAudio();
    dispatchCommand("ABORT");
  });
  root.querySelector("#btn-staff-call")?.addEventListener("click", () => {
    void unlockAudio();
    dispatchCommand("STAFF:CALL");
  });
  root.querySelector("#btn-staff-ack")?.addEventListener("click", () => {
    void unlockAudio();
    dispatchCommand("STAFF:ACK");
  });
  root.querySelector("#btn-staff-idle")?.addEventListener("click", () => {
    void unlockAudio();
    dispatchCommand("ABORT");
  });
}

function wirePadOpenUi(): void {
  root.querySelectorAll("#btn-open-pad").forEach((btn) => {
    btn.addEventListener("click", () => {
      openControlPad();
    });
  });
}

/** レジ袋ライン用の固定商品（マスタ非依存） */
function makeBagProduct(priceYen: number): Product {
  return {
    jan: BAG_PRODUCT_JAN,
    name: "レジ袋",
    price: normalizeBagPriceYen(priceYen),
    price_source: "manual",
    provisional: false,
    source: "manual",
    updated_at: new Date().toISOString(),
  };
}

/**
 * 会計セッション開始。
 * withBag=true（「レジ袋を購入する」）のときだけ袋代金を先にカートへ入れる。
 * Enter / TCR:CMD:START / マイバッグは袋なし。
 */
function startSession(opts?: { withBag?: boolean }): void {
  staffAssistUnlocked = false;
  state.cart = clearCart();
  clearLastProduct();
  state.memberId = null;
  if (opts?.withBag) {
    const bag = makeBagProduct(state.settings.bagPriceYen);
    state.cart = addProduct(state.cart, bag);
    state.lastProduct = bag;
    state.lastProductUsedSaved = false;
    state.statusNote = `レジ袋（${formatYen(bag.price)}）を追加しました。ポイントカードの有無を確認してください`;
  } else {
    state.statusNote = "ポイントカードの有無を確認してください";
  }
  setScreen({ id: "member-ask" });
}

function beginProductScan(): void {
  state.statusNote = state.memberId
    ? "ポイントカードを確認しました。商品をスキャンしてください"
    : "商品をスキャンしてください";
  goRegister();
}

function acceptMemberCard(raw: string): void {
  const id = raw.trim().slice(0, 32);
  if (!id) return;
  state.memberId = id;
  state.statusNote = "ポイントカードを読み取りました";
  withSound(playSuccess);
  beginProductScan();
}

function openAdmin(tab: AdminTab = "settings"): void {
  clearScanDraft();
  if (state.screen.id !== "admin") {
    screenBeforeAdmin = state.screen;
  }
  state.masterMessage = "";
  setScreen({ id: "admin", tab });
}

function leaveAdmin(): void {
  if (adminDomTab) {
    adminScrollByTab[adminDomTab] = readAdminScroll();
  }
  adminDomTab = null;
  const prev = screenBeforeAdmin;
  screenBeforeAdmin = null;
  state.masterEditJan = null;
  state.masterMessage = "";
  clearScanDraft();
  if (prev && prev.id !== "admin") {
    state.screen = prev;
    render();
    focusScan();
    return;
  }
  goIdle();
}

/**
 * 一時ダイアログ（読取エラー・お預かり不足・同一 JAN など）。
 * resume があれば閉じたあとそこへ戻す。
 * title / message はふりがな用 HTML 可（動的な商品名などは呼び出し側で escapeHtml）。
 */
function showNoticeDialog(opts: {
  title: string;
  message: string;
  ms: number;
  resume?: Screen;
  sound?: "error" | "ok";
}): void {
  // エラー専用オーバーレイがあるので bumpFlash は使わない
  if (flashTimer) {
    window.clearTimeout(flashTimer);
    flashTimer = null;
  }
  state.flash = null;
  if (errorTimer) window.clearTimeout(errorTimer);
  if (opts.sound === "ok") withSound(playSuccess);
  else withSound(playError);
  setScreen({
    id: "error",
    title: opts.title,
    message: opts.message,
    resume: opts.resume,
  });
  errorTimer = window.setTimeout(() => {
    if (state.screen.id === "error") dismissError();
  }, opts.ms);
}

function handleProductScan(raw: string): void {
  const result = normalizeAndValidate(raw);
  if (!result.ok) {
    const received = raw.replace(/[-\s]/g, "");
    const receivedHint =
      received && /^\d+$/.test(received)
        ? `（受信 ${received.length}桁: ${received}）`
        : "";
    const hintHtml = receivedHint ? escapeHtml(receivedHint) : "";
    const message =
      result.reason === "bad_check_digit"
        ? `このバーコードは${R.yomitori()}れませんでした（チェックディジット${R.fuiitchi()}）${hintHtml}`
        : result.reason === "bad_length"
          ? `このバーコードは${R.yomitori()}れませんでした（${R.keta()}${R.suu()}が${R.chigaimasu()}）${hintHtml}`
          : `このバーコードは${R.yomitori()}れませんでした`;
    showNoticeDialog({
      title: `${R.yomitori()}れませんでした`,
      message,
      ms: 2200,
    });
    return;
  }

  const alreadyInCart = state.cart.lines.some(
    (l) => l.jan === result.normalized,
  );

  let product = getProduct(result.normalized);
  const cachedReady = isLookupReadyProduct(product);
  if (!product) {
    product = createProvisional(result.normalized);
    state.statusNote = "未登録商品を仮登録しました";
    state.lastProductUsedSaved = false;
  } else if (product.provisional) {
    state.statusNote = "仮登録の商品です";
    state.lastProductUsedSaved = false;
  } else if (isSavedLookupProduct(product)) {
    // 一度照会できた JAN はマスタを使い、失敗扱いにしない
    state.statusNote = "保存した商品情報を使いました";
    state.lastProductUsedSaved = true;
  } else {
    state.statusNote = "商品を登録しました";
    state.lastProductUsedSaved = false;
  }

  state.cart = addProduct(state.cart, product);
  state.lastProduct = product;

  if (alreadyInCart) {
    speak(product.name, state.settings.speechEnabled);
    showNoticeDialog({
      title: `同じ${R.shouhin()}がスキャンされました`,
      message: `${escapeHtml(product.name)}（JAN ${escapeHtml(result.normalized)}）を${R.tsuika()}しました`,
      ms: 3000,
      resume: { id: "register" },
      sound: "ok",
    });
  } else {
    withSound(playSuccess);
    speak(product.name, state.settings.speechEnabled);
    bumpFlash("ok");
    if (state.screen.id !== "register") goRegister();
    else render();
  }

  // 裏で enrichment。取得済みなら失敗表示せず、仮商品だけ再試行する
  void (async () => {
    if (cachedReady) {
      if (!state.settings.enrichmentEnabled) return;
      const proxyConfigured = Boolean(state.settings.apiBaseUrl.trim());
      // プロキシ不通が分かっているときは待たず、保存データを維持する
      if (proxyConfigured && state.proxyHealth.status === "fail") return;
      const updated = await enrichProduct(result.normalized, state.settings);
      if (!updated) return;
      if (state.lastProduct?.jan !== result.normalized) return;
      const previous = product;
      const changed =
        updated.name !== previous.name || updated.price !== previous.price;
      applyEnrichedProduct(
        updated,
        changed ? "名前・価格を更新しました" : state.statusNote,
      );
      return;
    }

    let updated = await enrichProduct(result.normalized, state.settings);
    if (!updated) {
      if (
        state.settings.enrichmentEnabled &&
        state.lastProduct?.jan === result.normalized
      ) {
        state.statusNote = "商品情報を再取得しています";
        if (state.screen.id !== "error") renderAvoidingScanInterrupt();
      }
      updated = await retryEnrichScan(result.normalized);
    }
    if (!updated) {
      if (
        state.settings.enrichmentEnabled &&
        state.settings.apiBaseUrl.trim() &&
        state.lastProduct?.jan === result.normalized
      ) {
        const proxyOk = state.proxyHealth.status === "ok";
        const yahooOff = proxyOk && state.proxyHealth.yahoo === false;
        state.statusNote = yahooOff
          ? "商品情報を取得できませんでした（プロキシは接続中・Yahoo Client ID 未設定の可能性）"
          : proxyOk
            ? "商品情報を取得できませんでした（プロキシ照会または外部DB）"
            : "商品情報を取得できませんでした（プロキシ未接続または外部DB）";
        // 未接続なら背面で再接続し、上がったら仮商品を再照会する
        if (!proxyOk) scheduleProxyReconnect();
        // 照会失敗の status 更新でスキャン入力を潰さない
        if (state.screen.id !== "error") renderAvoidingScanInterrupt();
      }
      return;
    }
    applyEnrichedProduct(updated, "名前・価格を取得しました");
  })();
}

function dismissError(): void {
  if (errorTimer) {
    window.clearTimeout(errorTimer);
    errorTimer = null;
  }
  if (state.screen.id === "error") {
    const resume = state.screen.resume;
    ignoreUndoUntil = performance.now() + 1200;
    if (resume) setScreen(resume);
    else goRegister();
  }
}

function appendCashDigits(digits: string): void {
  if (state.screen.id !== "cash" || state.screen.change !== null) return;
  if (!/^\d+$/.test(digits)) return;
  setScreen({
    id: "cash",
    tender: (state.screen.tender + digits).slice(0, 8),
    change: null,
    total: state.screen.total,
  });
}

function cashBackspace(): void {
  if (state.screen.id !== "cash" || state.screen.change !== null) return;
  setScreen({
    id: "cash",
    tender: state.screen.tender.slice(0, -1),
    change: null,
    total: state.screen.total,
  });
}

function dispatchCommand(cmd: AppCommand): void {
  const screen = state.screen;

  if (isDigitCommand(cmd)) {
    if (screen.id === "cashless-select") {
      const d = digitFromCommand(cmd);
      if (d === "1") {
        startCpmPay();
        return;
      }
      if (d === "2") {
        void startMpmPay();
        return;
      }
    }
    appendCashDigits(digitFromCommand(cmd));
    return;
  }

  switch (cmd) {
    case "START": {
      if (screen.id === "boot-ready") {
        if (screen.phase === "ready") {
          dismissBootReadyGate();
        } else if (screen.phase === "timeout") {
          dismissBootReadyGate(
            lookupWarmOk
              ? undefined
              : "仮の商品で遊べます（つながったら名前・価格を取り直します）",
          );
        }
        return;
      }
      if (screen.id === "idle") startSession();
      return;
    }
    case "MEMBER:YES": {
      if (screen.id === "member-ask") {
        state.statusNote = "ポイントカードをスキャンしてください";
        setScreen({ id: "member-scan" });
      }
      return;
    }
    case "MEMBER:NO": {
      if (screen.id === "member-ask") beginProductScan();
      return;
    }
    case "BACKSPACE": {
      cashBackspace();
      return;
    }
    case "CHECKOUT": {
      if (
        screen.id === "staff-call" ||
        screen.id === "confirm-abort" ||
        screen.id === "confirm-shutdown"
      ) {
        return;
      }
      if (screen.id === "error") {
        dismissError();
      }
      if (state.screen.id === "register") {
        if (cartTotals(state.cart).itemCount === 0) {
          state.statusNote = "カートに商品がありません";
          render();
          return;
        }
        setScreen({ id: "pay-select" });
      }
      return;
    }
    case "UNDO": {
      // 店員呼出中は Esc では解除しない（店員操作が必要）
      if (screen.id === "staff-call") {
        state.statusNote = "店員が管理キーまたは操作コードで解除します";
        render();
        return;
      }
      if (screen.id === "confirm-abort") {
        cancelAbortConfirm();
        return;
      }
      if (screen.id === "confirm-shutdown") {
        cancelShutdownConfirm();
        return;
      }
      // エラー表示中の Esc は「戻る」のみ（カート取消しない）
      if (screen.id === "error") {
        dismissError();
        return;
      }
      // エラーを閉じた直後のキーリピートで取消に進まない
      if (performance.now() < ignoreUndoUntil) {
        return;
      }
      if (screen.id === "idle") {
        return;
      }
      if (screen.id === "member-ask") {
        goIdle();
        return;
      }
      if (screen.id === "member-scan") {
        state.statusNote = "ポイントカードの有無を確認してください";
        setScreen({ id: "member-ask" });
        return;
      }
      if (screen.id === "thanks") {
        goIdle();
        return;
      }
      if (screen.id === "confirm-clear") {
        goRegister();
        return;
      }
      if (screen.id === "remove-line") {
        goRegister();
        return;
      }
      if (screen.id === "admin") {
        checkoutEpoch += 1;
        leaveAdmin();
        return;
      }
      if (screen.id === "cashless-select") {
        setScreen({ id: "pay-select" });
        return;
      }
      if (
        screen.id === "pay-select" ||
        screen.id === "cash" ||
        screen.id === "cashless"
      ) {
        checkoutEpoch += 1; // 進行中の会計タイマーを無効化
        goRegister();
        return;
      }
      // レジ: 空カートなら待受。店員解除後は行選択削除へ（直前削除はしない）
      if (screen.id === "register") {
        if (state.cart.lines.length === 0) {
          goIdle();
          return;
        }
        if (!canEditCartItems()) {
          denyCustomerCartEdit("商品の取消");
          return;
        }
        state.statusNote = "取り消す商品を選んでください";
        setScreen({ id: "remove-line" });
        return;
      }
      return;
    }
    case "CLEAR": {
      if (
        screen.id === "staff-call" ||
        screen.id === "confirm-abort" ||
        screen.id === "confirm-shutdown"
      ) {
        return;
      }
      if (screen.id === "remove-line") return;
      // 全クリアは店員アシスト解除後のみ
      if (!staffAssistUnlocked) {
        denyCustomerCartEdit("カートのクリア");
        return;
      }
      if (screen.id === "confirm-clear") {
        state.cart = clearCart();
        clearLastProduct();
        state.statusNote = "カートをクリアしました";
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
        state.statusNote = "キャッシュレスの方式を選んでください";
        setScreen({ id: "cashless-select" });
      }
      return;
    }
    case "PAY:CPM": {
      if (screen.id === "pay-select" || screen.id === "cashless-select") {
        startCpmPay();
      }
      return;
    }
    case "PAY:MPM": {
      if (screen.id === "pay-select" || screen.id === "cashless-select") {
        void startMpmPay();
      }
      return;
    }
    case "PAY:CPM:OK": {
      // 客のスマホ決済コードの代わり（印刷デモ用）
      if (
        screen.id === "cashless" &&
        screen.mode === "cpm" &&
        screen.phase === "ready"
      ) {
        beginCashlessProcessing();
      }
      return;
    }
    case "CONFIRM": {
      if (screen.id === "error") {
        dismissError();
        return;
      }
      if (screen.id === "boot-ready") {
        if (screen.phase === "ready") {
          dismissBootReadyGate();
        } else if (screen.phase === "timeout") {
          dismissBootReadyGate(
            lookupWarmOk
              ? undefined
              : "仮の商品で遊べます（つながったら名前・価格を取り直します）",
          );
        }
        return;
      }
      if (screen.id === "idle") {
        startSession();
      } else if (screen.id === "thanks") {
        goIdle();
      } else if (screen.id === "cash") {
        confirmCash();
      } else if (
        screen.id === "cashless" &&
        screen.phase === "ready" &&
        (screen.mode === "mpm" || screen.mode === "cpm")
      ) {
        // MPM: 「読み取りました」相当 / CPM: デモコード代わりにも可
        beginCashlessProcessing();
      } else if (screen.id === "confirm-clear") {
        if (!staffAssistUnlocked) {
          denyCustomerCartEdit("カートのクリア");
          goRegister();
          return;
        }
        state.cart = clearCart();
        clearLastProduct();
        state.statusNote = "カートをクリアしました";
        goRegister();
      } else if (screen.id === "confirm-abort") {
        goIdle();
      } else if (screen.id === "confirm-shutdown") {
        void executeShutdownFromUi();
      } else if (screen.id === "staff-call") {
        acknowledgeStaffCall();
      }
      return;
    }
    case "ABORT": {
      requestAbort();
      return;
    }
    case "SHUTDOWN": {
      requestShutdownConfirm();
      return;
    }
    case "STAFF:CALL": {
      callStaff();
      return;
    }
    case "STAFF:ACK": {
      acknowledgeStaffCall();
      return;
    }
    case "SETTINGS": {
      // 端切れ JAN／操作コードが残っていると設定後も混乱するので消す
      clearScanDraft();
      // 管理キーは店員アシスト解除にもなる（取消・クリアが可能に）
      unlockStaffAssist();
      if (screen.id === "staff-call") {
        stopStaffCallLoop();
        screenBeforeAdmin = screen.resume;
        state.statusNote = "店員が対応しました（行選択取消・クリア可）";
        setScreen({ id: "admin", tab: "settings" });
        return;
      }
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
    case "PROXY:CHECK": {
      if (screen.id === "boot-ready" && screen.phase === "checking") {
        // ゲート中は自動確認を優先（二重表示を避ける）
        return;
      }
      void runProxyHealthCheck({ verbose: false });
      return;
    }
  }
}

/** 客のスマホ画面コードをスキャナで読む（UI: スマホ画面を読み取り / PAY:CPM） */
function startCpmPay(): void {
  checkoutEpoch += 1;
  state.statusNote = "お客のスマホ画面の支払いコードをスキャナで読み取ってください";
  setScreen({
    id: "cashless",
    mode: "cpm",
    phase: "ready",
    qrDataUrl: null,
  });
}

/** 画面にコードを出して客のカメラで読む（UI: カメラで読み取り / PAY:MPM） */
async function startMpmPay(): Promise<void> {
  checkoutEpoch += 1;
  const payload = `TCR:PAY:DEMO:${Date.now()}`;
  try {
    const qrDataUrl = await QRCode.toDataURL(payload, {
      errorCorrectionLevel: "M",
      margin: 1,
      width: 512,
      color: { dark: "#0f4435", light: "#ffffff" },
    });
    state.statusNote = "画面のコードをお客のカメラで読み取ってもらってください";
    setScreen({
      id: "cashless",
      mode: "mpm",
      phase: "ready",
      qrDataUrl,
    });
  } catch (err) {
    const detail =
      err instanceof Error ? err.message : "QR の生成に失敗しました";
    showNoticeDialog({
      title: `${R.hyoji()}できませんでした`,
      message: `カメラ${R.yomitori()}用のコードを${rb("作", "つく")}れませんでした。<br />${escapeHtml(detail)}`,
      ms: 8_000,
      resume: { id: "cashless-select" },
      sound: "error",
    });
  }
}

/** CPM: スキャナで客コード読取済／MPM: 「読み取りました」 */
function beginCashlessProcessing(): void {
  if (state.screen.id !== "cashless" || state.screen.phase !== "ready") return;
  const mode = state.screen.mode;
  const qrDataUrl = state.screen.qrDataUrl;
  const epoch = ++checkoutEpoch;
  const totals = cartTotals(state.cart);
  const cartSnapshot = state.cart.lines.map((l) => ({ ...l }));
  withSound(playSuccess);
  state.statusNote = "決済処理中…";
  setScreen({
    id: "cashless",
    mode,
    phase: "processing",
    qrDataUrl,
  });
  window.setTimeout(() => {
    if (epoch !== checkoutEpoch || state.screen.id !== "cashless") return;
    withSound(playCheckout);
    recordPayment({
      method: "cashless",
      total: totals.total,
      itemCount: totals.itemCount,
      lines: cartSnapshot,
    });
    state.cart = clearCart();
    clearLastProduct();
    state.memberId = null;
    state.statusNote =
      mode === "cpm"
        ? "スマホ画面読み取りの支払いが完了しました"
        : "カメラ読み取りの支払いが完了しました";
    setScreen({
      id: "cashless",
      mode,
      phase: "done",
      qrDataUrl,
    });
    window.setTimeout(() => {
      if (epoch !== checkoutEpoch) return;
      if (state.screen.id === "cashless") goThanks();
    }, 900);
  }, 1500);
}

function confirmCash(): void {
  if (state.screen.id !== "cash") return;
  const total = state.screen.total;
  const tenderNum = Number(state.screen.tender || "0");
  if (!Number.isFinite(tenderNum) || tenderNum < total) {
    const resume: Screen = {
      id: "cash",
      tender: state.screen.tender,
      change: null,
      total,
    };
    showNoticeDialog({
      title: `${R.azukari()}${R.kingaku()}が${R.fusoku()}しています`,
      message: `${R.goukei()} ${formatYen(total)} に${R.taishi()}、${R.azukari()} ${formatYen(Number.isFinite(tenderNum) ? tenderNum : 0)} です。もう${R.ichido()}${R.nyuuryoku()}してください。`,
      ms: 15_000,
      resume,
      sound: "error",
    });
    return;
  }
  const change = tenderNum - total;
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
  withSound(playCheckout);
  speak(`おつりは ${change} 円です`, state.settings.speechEnabled);
  // おつりはありがとう画面に統合（中間オーバーレイは出さない）
  goThanks({ change });
}

function onScanLine(text: string): void {
  const value = text.trim();
  if (!value) return;
  void unlockAudio();

  // ありがとう画面: スキャンで強制的に待受へ
  if (state.screen.id === "thanks") {
    goIdle();
    return;
  }

  if (isCommandPayload(value)) {
    const cmd = parseCommand(value);
    if (cmd) {
      noteCommandConsumedFromScan();
      dispatchCommand(cmd);
    } else {
      state.statusNote = "不明な操作コードです";
      render();
    }
    return;
  }

  // ポイントカード読取
  if (state.screen.id === "member-scan") {
    acceptMemberCard(value);
    return;
  }

  // スマホ画面読み取り(CPM): 客の支払いコード（任意バーコード）を読んで決済待ちへ
  if (
    state.screen.id === "cashless" &&
    state.screen.mode === "cpm" &&
    state.screen.phase === "ready"
  ) {
    beginCashlessProcessing();
    return;
  }

  // 現金画面: スキャナからの数字列もお預かりに反映（HID）
  if (
    state.screen.id === "cash" &&
    state.screen.change === null &&
    /^\d{1,8}$/.test(value)
  ) {
    appendCashDigits(value);
    return;
  }

  // 商品 JAN はレジ／エラー画面で受け付ける
  if (state.screen.id === "register" || state.screen.id === "error") {
    handleProductScan(value);
  }
}

function onKeyDown(e: KeyboardEvent): void {
  // 設定フォーム入力中はショートカットを抑止
  const target = e.target as HTMLElement | null;
  const looseScan =
    !isAdminScreen() &&
    !isPhoneInputMode() &&
    isScanBufferChar(e.key) &&
    document.activeElement !== hiddenInput &&
    (hasScanDraft() || !isShortcutLetterKey(e.key));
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
      dispatchCommand("UNDO");
    }
    // はじめるボタン等にフォーカスが残っていても、スキャナ文字は捨てない
    if (!looseScan) return;
  }

  void unlockAudio();

  // 方向キーはブラウザ標準フォーカス移動ではなく独自ハイライト枠へ
  if (
    e.key === "ArrowUp" ||
    e.key === "ArrowDown" ||
    e.key === "ArrowLeft" ||
    e.key === "ArrowRight"
  ) {
    e.preventDefault();
    if (e.repeat) return;
    handlePadKey(e.key);
    return;
  }

  if (e.key === "Escape") {
    e.preventDefault();
    // OS のキーリピートで「戻る」直後に取消が走らないようにする
    if (e.repeat) return;
    if (cameraOverlayEl) {
      closeCameraOverlay();
      return;
    }
    dispatchCommand("UNDO");
    return;
  }

  if (e.key === "Enter") {
    // スキャナバッファ確定は scan-input 側（stopPropagation）で処理
    e.preventDefault();
    if (commitScanDraftIfAny()) return;
    handleEnterAction();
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
      appendCashDigits(e.key);
      return;
    }
    if (e.key === "Backspace") {
      e.preventDefault();
      cashBackspace();
      return;
    }
  }

  if (state.screen.id === "member-ask") {
    if (key === "Y") {
      e.preventDefault();
      dispatchCommand("MEMBER:YES");
      return;
    }
    if (key === "N") {
      e.preventDefault();
      dispatchCommand("MEMBER:NO");
      return;
    }
  }

  if (state.screen.id === "cashless-select") {
    if (key === "1") {
      e.preventDefault();
      dispatchCommand("PAY:CPM");
      return;
    }
    if (key === "2") {
      e.preventDefault();
      dispatchCommand("PAY:MPM");
      return;
    }
  }

  // 管理メニューは端切れバッファより優先（`,` がスキャンバッファに吸われない）
  if (e.key === "," || e.key === ".") {
    e.preventDefault();
    clearScanDraft();
    dispatchCommand("SETTINGS");
    return;
  }

  // フォーカスが外れていても TCR:CMD:… の途中文字はショートカットにしない
  if (captureLooseScanKey(e)) {
    return;
  }

  // 操作コード／JAN の入力中は 1 キーショートカットを抑止（TCR:CMD:CHECKOUT の A/C など）
  if (shouldBlockShortcutsForScanDraft()) {
    // scan-input 非フォーカス時はここで落とさず、取りこぼしをバッファへ入れる
    if (document.activeElement !== hiddenInput && isScanBufferChar(e.key)) {
      e.preventDefault();
      appendScanBufferChar(e.key);
    }
    return;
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
  if (key === "X") {
    e.preventDefault();
    dispatchCommand("ABORT");
    return;
  }
  if (key === "H") {
    e.preventDefault();
    dispatchCommand("STAFF:CALL");
    return;
  }
}

function renderLines(): string {
  if (state.cart.lines.length === 0) {
    return `<p class="lead">カートは${R.kuhuu()}です。バーコードをスキャンしてください。</p>`;
  }
  const rows = state.cart.lines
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
    <thead><tr><th>${R.shouhin()}</th><th>${R.ten()}</th><th>${R.tanika()}</th><th>${R.shoukei()}</th></tr></thead>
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
          `<button type="button" class="admin-tab ${t.id === active ? "active" : ""}" data-admin-tab="${t.id}" data-nav="admin-tab-${t.id}">${t.label}</button>`,
      )
      .join("")}
  </div>`;
}

function formatProxyCheckTime(iso: string): string {
  try {
    return new Intl.DateTimeFormat("ja-JP", {
      timeZone: "Asia/Tokyo",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

function renderProxyHealthCard(): string {
  const h = state.proxyHealth;
  const badge =
    h.status === "checking"
      ? `<span class="proxy-badge checking">確認中</span>`
      : h.status === "ok"
        ? h.yahoo === false
          ? `<span class="proxy-badge ok">接続成功（Yahooなし）</span>`
          : `<span class="proxy-badge ok">接続成功</span>`
        : h.status === "fail"
          ? `<span class="proxy-badge fail">接続失敗</span>`
          : `<span class="proxy-badge idle">未確認</span>`;

  const timeLine = h.checkedAt
    ? `<div>最終確認: <time datetime="${escapeAttr(h.checkedAt)}">${escapeHtml(formatProxyCheckTime(h.checkedAt))}</time>（日本時間）</div>`
    : `<div>最終確認: —</div>`;

  let yahooLine = "";
  if (h.status === "ok" || h.yahoo != null) {
    const yahooLabel =
      h.yahoo === true
        ? "利用可（Client ID 認識）"
        : h.yahoo === false
          ? "未設定（JAN 照会は OFF／書籍のみになりやすい）"
          : "—";
    yahooLine = `<div>Yahoo (/health): ${yahooLabel}</div>`;
  }

  let lookupLine = "";
  if (h.status === "ok" || h.lookup != null) {
    const lookupLabel =
      h.lookup === true
        ? "到達OK（/api/lookup）"
        : h.lookup === false
          ? "未到達"
          : "—";
    lookupLine = `<div>照会API: ${lookupLabel}</div>`;
  }

  let certifiLine = "";
  if (h.status === "ok" || h.certifi != null) {
    const certifiLabel =
      h.certifi === true
        ? "利用中（Yahoo HTTPS 保険OK）"
        : h.certifi === false
          ? "未導入（Win/Pi は pip install -r local_proxy/requirements.txt 推奨）"
          : "—（古いプロキシ）";
    certifiLine = `<div>CA束 certifi: ${certifiLabel}</div>`;
  }

  const urlLine = h.checkedUrl
    ? `<div class="proxy-status-url">確認先: <code>${escapeHtml(h.checkedUrl)}</code></div>`
    : "";

  const errLine =
    h.status === "fail" && h.error
      ? `<div class="proxy-status-error">${escapeHtml(h.error)}</div>`
      : h.status === "idle"
        ? `<div class="muted">「起動確認」を押すと結果をここに表示します。</div>`
        : "";

  const notice = state.proxyGuideMessage
    ? `<p class="form-msg proxy-guide-msg">${escapeHtml(state.proxyGuideMessage)}</p>`
    : "";

  return `<div class="proxy-status" data-status="${h.status}" role="status" aria-live="polite">
    <div class="proxy-status-head">${badge}</div>
    ${timeLine}
    ${yahooLine}
    ${lookupLine}
    ${certifiLine}
    ${urlLine}
    ${errLine}
    ${notice}
  </div>`;
}

function renderSettingsTab(): string {
  const st = state.settings;
  const used = estimateStoredBytes();
  const usedKb = Math.max(1, Math.round(used / 1024));
  const limitMb = Math.round(IDB_SOFT_LIMIT_BYTES / (1024 * 1024));
  const healthTarget = st.apiBaseUrl.trim() || DEFAULT_LOCAL_PROXY_URL;
  return `
    ${renderAdminTabs("settings")}
    <form class="settings-form" id="settings-form">
      <label class="check"><input type="checkbox" name="sound" ${st.soundEnabled ? "checked" : ""}/> 効果音</label>
      <label class="check"><input type="checkbox" name="speech" ${st.speechEnabled ? "checked" : ""}/> 読み上げ（初期OFF）</label>
      <label class="check"><input type="checkbox" name="selfcheckout" ${st.selfCheckoutMode ? "checked" : ""}/> セルフレジモード</label>
      <p class="lead muted settings-hint">ON: 待受で袋／マイバッグ案内＋イラスト。OFF: 通常レジ（短い案内）。どちらも「レジ袋を購入する」「マイバッグをセットしました」の2ボタンで開始。</p>
      <label class="settings-input-mode">入力モード（表示・操作）
        <select id="settings-input-mode" name="inputMode">
          ${INPUT_MODE_PREFERENCES.map(
            (o) =>
              `<option value="${escapeAttr(o.id)}" ${st.inputModePreference === o.id ? "selected" : ""}>${escapeHtml(o.label)}</option>`,
          ).join("")}
        </select>
      </label>
      <p class="lead muted settings-hint">自動: 画面幅とタッチ能力で判定（いま <strong>${escapeHtml(resolvedInputModeLabel(resolveInputMode(st.inputModePreference)))}</strong>）。PC: USBスキャナ＋キーボード／操作パッド。スマホ: 本体カメラでバーコード読取＋タップ（パッドなし。キャッシュレスの「カメラで読み取り」＝客側読取とは別）。フッタからも切替できます。</p>
      <label>レジ袋の単価（円）
        <input type="number" name="bagprice" min="0" max="999" step="1" value="${escapeAttr(String(st.bagPriceYen))}" />
      </label>
      <p class="lead muted settings-hint">「レジ袋を購入する」を選んだときだけ、この金額を先にカートへ追加します（既定 ${DEFAULT_BAG_PRICE_YEN}円）。「マイバッグをセットしました」や Enter／START では追加しません。</p>
      <label class="check"><input type="checkbox" name="enrich" ${st.enrichmentEnabled ? "checked" : ""}/> 外部DB補助</label>
      <label>宅内APIのURL（Yahooプロキシ。空ならキー不要の ISBN／OFF）
        <input type="url" name="api" id="settings-api-url" placeholder="${escapeAttr(DEFAULT_LOCAL_PROXY_URL)}" value="${escapeAttr(st.apiBaseUrl)}" />
      </label>
    </form>
      <p class="lead muted">補助の優先: 宅内URLあり → Yahoo（名前＋価格）第一 → ISBN は Open Library／Google Books → 非ISBN は Open Food Facts。URL空 → Client ID 不要で ISBN／OFF。Yahoo 呼び出しは宅内プロキシのみ（ブラウザからは送りません）。</p>

    <section class="proxy-guide" aria-labelledby="proxy-guide-title">
      <h3 id="proxy-guide-title">ローカルプロキシ</h3>
      <p class="lead muted">ブラウザだけでは Client ID を安全に保持して Yahoo を呼べません。同じ PC／Pi で Python プロキシを起動し、この画面から接続確認します。</p>
      <p class="proxy-limit"><strong>できないこと:</strong> OS インストーラの自動実行、電源投入時の自動起動のブラウザからの設定、ブラウザから Client ID を秘匿したまま Yahoo を直接呼ぶこと（ブラウザの権限外です）。ターミナルでの起動・自動起動スクリプト実行は手作業が必要です。</p>

      <ol class="proxy-steps">
        <li><strong>取得</strong>（Mac / Windows / Pi 共通）: ZIP 展開、または clone</li>
        <li>下の欄に <strong>Client ID</strong>（YJDN）を入れてから起動コマンドをコピー（または環境変数／<code>config.local.json</code>）</li>
        <li>リポジトリルートで貼り付け実行（既定 <code>${escapeHtml(DEFAULT_LOCAL_PROXY_URL)}</code>）</li>
        <li>下の起動確認 → 成功したら宅内API URL を提案／保存し、外部DB補助を ON</li>
      </ol>

      <div class="admin-actions">
        <a class="btn link" href="${escapeAttr(REPO_ZIP_URL)}" target="_blank" rel="noopener">ZIPをダウンロード</a>
        <a class="btn link" href="${escapeAttr(REPO_PAGE_URL)}" target="_blank" rel="noopener">GitHubを開く</a>
        <button type="button" class="btn" id="btn-copy-clone" data-copy="${escapeAttr(REPO_CLONE_CMD)}">cloneコマンドをコピー</button>
        <button type="button" class="btn" id="btn-copy-setup" data-copy-setup>手順をコピー</button>
      </div>

      <label class="proxy-client-id-label">起動コマンド用 Client ID（YJDN）
        <input type="text" id="settings-yahoo-client-id" name="yahooClientId" autocomplete="off" spellcheck="false" placeholder="${escapeAttr(YAHOO_CLIENT_ID_PLACEHOLDER)}" value="${escapeAttr(st.yahooClientIdForProxy)}" />
      </label>
      <p class="lead muted settings-hint">この端末のブラウザ内（IndexedDB）に保存し、<strong>起動コマンドのコピーにだけ</strong>使います。Yahoo へは送りません。コミット禁止の秘密情報です。</p>

      <label class="proxy-client-id-label">起動コマンドの対象 OS
        <select id="settings-proxy-start-os" name="proxyStartOs">
          ${PROXY_TARGET_OS_OPTIONS.map(
            (o) =>
              `<option value="${escapeAttr(o.id)}" ${st.proxyStartOs === o.id ? "selected" : ""}>${escapeHtml(o.label)}</option>`,
          ).join("")}
        </select>
      </label>
      <p class="lead muted settings-hint">いまの選択: <strong>${escapeHtml(proxyTargetOsLabel(st.proxyStartOs))}</strong>。Windows は PowerShell 向け（<code>$env:</code>）。Mac／Linux／Raspberry Pi OS は <code>export</code> 向けです。</p>

      <pre class="proxy-code" id="proxy-start-snippet">${escapeHtml(buildProxyStartCmd(st.yahooClientIdForProxy, st.proxyStartOs))}</pre>
      <div class="admin-actions">
        <button type="button" class="btn" id="btn-copy-start" data-copy-start>起動コマンドをコピー</button>
      </div>

      <p class="lead muted">空のまま起動しても ISBN（Open Library／Google Books）と Open Food Facts は応答します（Client ID 不要）。</p>

      <div class="proxy-health">
        <p class="lead muted">確認先（空なら既定）: <code>${escapeHtml(healthTarget)}</code> の <code>/health</code></p>
        <div class="admin-actions">
          <button type="button" class="btn primary" id="btn-proxy-health" ${state.proxyHealth.status === "checking" ? "disabled" : ""}>${state.proxyHealth.status === "checking" ? "確認中…" : "起動確認（/health）"}</button>
          <button type="button" class="btn" id="btn-proxy-apply-default">既定URLを保存して補助ON</button>
        </div>
        ${renderProxyHealthCard()}
      </div>

      <section class="pi-autostart-guide" aria-labelledby="pi-autostart-title">
        <h4 id="pi-autostart-title">Raspberry Pi 自動起動（ページ＋proxy）</h4>
        <p class="lead muted">ブラウザだけでは systemd／キオスク自動起動を設定できません。下をコピーして <strong>Pi のターミナルで1回</strong>実行してください（再起動後に proxy と Chromium キオスクが立ち上がります）。</p>
        <p class="lead muted settings-hint">既定ページ: <code>${escapeHtml(PI_KIOSK_APP_URL)}</code>。Client ID は <code>local_proxy/config.local.json</code> へ。Pi 2画面は <code>HDMI=本体</code> / <code>DSI=パッド</code>（例: <code>TCR_KIOSK_OUTPUT=HDMI-A-2 TCR_PAD_OUTPUT=DSI-1</code>）。<code>xdotool</code> 推奨。</p>
        <pre class="proxy-code" id="pi-autostart-install-snippet">${escapeHtml(buildPiAutostartInstallCmd())}</pre>
        <div class="admin-actions">
          <button type="button" class="btn primary" id="btn-copy-pi-autostart">自動起動コマンドをコピー</button>
          <button type="button" class="btn" id="btn-copy-pi-uninstall">解除コマンドをコピー</button>
        </div>
        <pre class="proxy-code" id="pi-autostart-uninstall-snippet" hidden>${escapeHtml(buildPiAutostartUninstallCmd())}</pre>
      </section>

      <section class="pi-power-guide" aria-labelledby="pi-power-title">
        <h4 id="pi-power-title">キオスク終了／シャットダウン</h4>
        <p class="lead muted">キオスクでは <code>window.close()</code> が効かないため、宅内 proxy（localhost）経由で Chromium を終了／電源オフします。proxy 未起動時は使えません。</p>
        <p class="lead muted settings-hint">子供操作からも <code>TCR:CMD:SHUTDOWN</code>（印刷シート）で同じ確認へ進めます。失敗時は Pi で <code>sudo -n systemctl poweroff</code> が通るか確認。</p>
        <div class="admin-actions">
          <button type="button" class="btn" id="btn-close-kiosk" data-nav="close-kiosk">キオスクを閉じる</button>
          <button type="button" class="btn danger" id="btn-shutdown" data-nav="shutdown">シャットダウン</button>
        </div>
      </section>
    </section>

    <section class="pad-guide" aria-labelledby="pad-guide-title">
      <h3 id="pad-guide-title">操作パッド（小型液晶）</h3>
      <p class="lead muted">Pi 本体横の小型タッチ液晶（目安 800×480）向け。方向キー／Enter／Esc に加え、パッドにフォーカスが残っていても数字・Backspace・スキャナ入力を本体へ転送します（マルチディスプレイ対策）。スマホモードでは使いません（入力モードを PC にしてください）。</p>
      ${
        isPhoneInputMode()
          ? `<p class="lead muted settings-hint">いまはスマホモードのためパッド起動ボタンを隠しています。</p>`
          : `<div class="admin-actions">
        <button type="button" class="btn primary" id="btn-open-pad" data-nav="open-pad">パッドを開く</button>
      </div>`
      }
    </section>

    <div class="admin-actions">
      <a class="btn link" href="${escapeAttr(opQrHref())}" target="_blank" rel="noopener" data-nav="op-qr">操作コードを印刷（QR／バーコード）</a>
      <button type="button" class="btn danger" id="btn-clear-all-storage">端末の保存データを全消去</button>
    </div>
    <p class="lead muted">保存量の目安: 約 ${usedKb} KB（IndexedDB・上限の目安 ${limitMb} MB・ブラウザ依存）。この端末／このオリジンのみ。別ブラウザやシークレットでは共有されません。</p>
    ${escBackHint()}
  `;
}

/** Yahoo / OFF / 書籍 API 利用時の規定クレジット（改変しない） */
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
    `<a class="attr-link muted" href="https://openlibrary.org/" target="_blank" rel="noopener noreferrer">Open Library</a>` +
      ` · <a class="attr-link muted" href="https://developers.google.com/books" target="_blank" rel="noopener noreferrer">Google Books</a>` +
      ` · <a class="attr-link muted" href="https://world.openfoodfacts.org/" target="_blank" rel="noopener noreferrer">Open Food Facts</a>` +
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
    ${escBackHint()}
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
    ${escBackHint()}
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
      <span>${p.itemCount}点</span>
      ${
        p.method === "cash" && p.tender != null
          ? `<span>お預かり ${formatYen(p.tender)} / おつり ${formatYen(p.change ?? 0)}</span>`
          : ""
      }
    </div>
    <div class="history-lines">${lines}${more}</div>
  </li>`;
}

function isWelcomeScreen(): boolean {
  const id = state.screen.id;
  return (
    id === "idle" ||
    id === "boot-ready" ||
    id === "member-ask" ||
    id === "member-scan" ||
    id === "staff-call" ||
    id === "thanks"
  );
}

function clearProxyReadyGateTimer(): void {
  if (proxyReadyGateTimer != null) {
    window.clearTimeout(proxyReadyGateTimer);
    proxyReadyGateTimer = null;
  }
}

/** 起動ゲート中か（管理から戻ったあとも含む） */
function isBootReadyScreen(): boolean {
  return state.screen.id === "boot-ready";
}

function refreshPadHandshakeRequired(): void {
  // スマホ以外はパッド操作が本線になり得るので、4秒で打ち切らない
  padHandshakeRequired = !isPhoneInputMode();
}

function isPadHandshakeSatisfied(): boolean {
  if (isPhoneInputMode()) return true;
  if (!padHandshakeRequired) return true;
  if (!padReadyReceived) return false;
  // 1 return だけでなく、その後も受信が続いていること
  return padReadyCount >= 2 || padPollOkAfterReady;
}

function notePadPollOk(): void {
  if (!padReadyReceived) return;
  padPollOkAfterReady = true;
  if (isBootReadyScreen()) promoteBootReadyIfNeeded();
}

function canPromoteBootReady(): boolean {
  return lookupWarmOk && isPadHandshakeSatisfied();
}

async function ensureLookupWarmup(
  apiBaseUrl: string,
  yahoo: boolean,
): Promise<boolean> {
  if (lookupWarmOk) return true;
  const warm = await warmupProxyLookup(apiBaseUrl, yahoo);
  lookupWarmOk = warm.ok;
  return warm.ok;
}

function notePadReady(): void {
  padReadyReceived = true;
  padReadyCount += 1;
  refreshPadHandshakeRequired();
  if (isBootReadyScreen()) promoteBootReadyIfNeeded();
}

function promoteBootReadyIfNeeded(): void {
  if (!isBootReadyScreen()) return;
  refreshPadHandshakeRequired();
  if (!canPromoteBootReady()) {
    renderAvoidingScanInterrupt();
    return;
  }
  clearProxyReadyGateTimer();
  if (state.screen.id === "boot-ready" && state.screen.phase === "ready") {
    renderAvoidingScanInterrupt();
    return;
  }
  state.statusNote = "照会とパッドの準備ができました";
  setScreen({ id: "boot-ready", phase: "ready" });
}

/** タイムアウト後も再確認できるようにゲート画面へ戻す */
function showBootReadyTimeout(): void {
  if (!isBootReadyScreen()) return;
  if (state.screen.id === "boot-ready" && state.screen.phase === "ready") {
    return;
  }
  if (lookupWarmOk && padHandshakeRequired && !isPadHandshakeSatisfied()) {
    state.statusNote = "パッドの準備がまだです";
  } else {
    state.statusNote = "プロキシにまだつながっていません";
  }
  setScreen({ id: "boot-ready", phase: "timeout" });
}

/** ゲート解除して通常の待受へ（以降の goIdle では再ゲートしない） */
function dismissBootReadyGate(note?: string): void {
  clearProxyReadyGateTimer();
  if (note) state.statusNote = note;
  else state.statusNote = idleGuideText(state.settings).statusNote;
  state.screen = { id: "idle" };
  render();
  focusScan();
}

function inputModeShellClass(): string {
  return isPhoneInputMode() ? "input-mode-phone" : "input-mode-pc";
}

function renderBootReadyPanel(phase: BootReadyPhase): string {
  if (phase === "checking") {
    const waitLookup = !lookupWarmOk;
    const heading = waitLookup ? R.tsunagaruWoMatsu() : R.padWoMatsu();
    const detail = waitLookup
      ? R.shoukaiWoTamesu()
      : "操作パッドからの反応を確認しています";
    const limit = padHandshakeRequired ? "最大約90秒" : "最大約60秒";
    return `<div class="welcome-panel boot-ready-panel viewport-center-panel" role="status" aria-live="polite">
        <p class="brand-mark">ToyCashRegister</p>
        <p class="boot-ready-pulse" aria-hidden="true"></p>
        <h1>${heading}</h1>
        <p class="lead">${detail}</p>
        <p class="lead muted">しばらくお待ちください（${limit}）</p>
        <p class="lead muted boot-ready-adult-hint">${R.kanri()}キー <kbd>,</kbd> で設定を開けます</p>
      </div>`;
  }
  if (phase === "ready") {
    return `<div class="welcome-panel boot-ready-panel viewport-center-panel">
        <p class="brand-mark">ToyCashRegister</p>
        <p class="boot-ready-ok-mark" aria-hidden="true">✓</p>
        <h1>${R.junbiOk()}</h1>
        <p class="lead">照会と操作の準備ができたので遊べます</p>
        <div class="welcome-actions boot-ready-actions">
          <button type="button" class="btn primary start-btn boot-ready-start" id="btn-boot-start" data-nav="boot-start"><span class="start-btn-label">${R.hajimeru()}</span></button>
        </div>
        <p class="lead muted">Enter · ${R.sousa()}コード <code>TCR:CMD:START</code></p>
      </div>`;
  }
  const padTimeout =
    lookupWarmOk && padHandshakeRequired && !isPadHandshakeSatisfied();
  return `<div class="welcome-panel boot-ready-panel viewport-center-panel">
      <p class="brand-mark">ToyCashRegister</p>
      <h1>${padTimeout ? R.padWoMatsu() : R.madaTsunagatteInai()}</h1>
      <p class="lead">${
        padTimeout
          ? "パッドなしでも遊べます。あとからパッドがつながることもあります"
          : `${R.kariShouhin()}なら今から遊べます`
      }</p>
      <div class="welcome-actions boot-ready-actions">
        <button type="button" class="btn primary start-btn boot-ready-start" id="btn-boot-provisional" data-nav="boot-provisional"><span class="start-btn-label">${
          padTimeout ? R.hajimeru() : R.kariDeAsobu()
        }</span></button>
        <button type="button" class="btn" id="btn-boot-retry" data-nav="boot-retry">${R.mouIchidoKakunin()}</button>
      </div>
      <p class="lead muted boot-ready-adult-hint">つながっていないときは ${R.kanri()}（<kbd>,</kbd>）の設定で起動確認できます。<br />proxy を起動したあとは、パッドの proxy確認でもう一度できます。</p>
    </div>`;
}

function renderWelcome(): void {
  const s = state.screen;
  const shellClass =
    s.id === "thanks"
      ? `shell welcome-shell welcome-shell-center ${inputModeShellClass()}`
      : s.id === "boot-ready"
        ? `shell welcome-shell boot-ready-shell ${inputModeShellClass()}`
        : `shell welcome-shell ${inputModeShellClass()}`;
  let body = "";
  if (s.id === "boot-ready") {
    body = renderBootReadyPanel(s.phase);
  } else if (s.id === "idle") {
    const guide = idleGuideText(state.settings);
    const guideBlock = guide.panelHtml
      ? `<p class="idle-guide">${guide.panelHtml}</p>`
      : "";
    const bagAnim = state.settings.selfCheckoutMode
      ? `<div class="bag-set-anim" aria-hidden="true">
          <div class="bag-set-stage">
            <div class="bag-set-platform"></div>
            <div class="bag-set-bag">
              <span class="bag-set-handle"></span>
              <span class="bag-set-body"></span>
            </div>
            <div class="bag-set-arrow"></div>
          </div>
          <p class="bag-set-caption">${R.fukuro()}またはマイバッグを${R.dai()}にセット</p>
        </div>`
      : "";
    body = `<div class="welcome-panel idle-panel">
        <p class="brand-mark">ToyCashRegister</p>
        ${bagAnim}
        ${guideBlock}
        <div class="idle-start-actions">
          <button type="button" class="btn start-btn start-btn-bag" id="btn-start-bag" data-nav="start-bag"><span class="start-btn-label">${R.rejiBukuroKounyu()}</span></button>
          <button type="button" class="btn primary start-btn start-btn-mybag" id="btn-start-mybag" data-nav="start-mybag"><span class="start-btn-label">${R.maiBagSet()}</span></button>
        </div>
        ${
          state.statusNote && state.statusNote !== guide.statusNote
            ? `<p class="lead idle-status-note" role="status">${escapeHtml(state.statusNote)}</p>`
            : ""
        }
        <p class="lead muted idle-hint">キー <kbd>Enter</kbd> · ${R.sousa()}コード <code>TCR:CMD:START</code>（どちらも${R.kaishi()}）</p>
      </div>`;
  } else if (s.id === "member-ask") {
    body = `<div class="welcome-panel">
        <h1>${R.pointCard()}はお${rb("持", "も")}ちですか？</h1>
        <div class="welcome-actions">
          <button type="button" class="btn primary" id="btn-member-yes" data-nav="member-yes">はい</button>
          <button type="button" class="btn" id="btn-member-no" data-nav="member-no">いいえ</button>
        </div>
        <p class="lead muted">キー <kbd>Y</kbd> / <kbd>N</kbd> · ${R.sousa()}コード可</p>
      </div>`;
  } else if (s.id === "member-scan") {
    const memberHint = isPhoneInputMode()
      ? `<p class="lead muted">カメラで${R.yomitori()} · 「${R.torikeshi()}」で${R.shouhin()}スキャンへ</p>`
      : `<p class="lead muted">Esc で${R.modoru()} · ${R.torikeshi()}で${R.shouhin()}スキャンへ</p>`;
    body = `<div class="welcome-panel">
        <h1>${R.pointCard()}をスキャン</h1>
        <p class="lead">カードのバーコードを${R.yomitori()}ってください</p>
        <div class="welcome-actions">
          <button type="button" class="btn" id="btn-member-skip" data-nav="member-skip">${R.torikeshi()}（スキップ）</button>
        </div>
        ${memberHint}
      </div>`;
  } else if (s.id === "thanks") {
    const changeBlock =
      s.change !== undefined
        ? `<p class="thanks-change"><span>${R.otsuri()}</span><strong>${formatYen(s.change)}</strong></p>`
        : "";
    // スマホは Enter／スキャンで進めないため、必ずタップで待受へ戻れるようにする
    const thanksContinue = `<div class="${phoneConfirmActionsClass()} thanks-continue-actions">
          <button type="button" class="btn primary" id="btn-thanks-continue" data-nav="thanks-continue">${R.tsugiNoKaikeiHe()}</button>
        </div>`;
    const thanksHint = isPhoneInputMode()
      ? `<p class="thanks-hint">${R.machiuke()}に${rb("戻", "もど")}ります · ボタンでも${R.susumu()}</p>
        <p class="lead muted">約15秒で自動的に${R.machiuke()}へ</p>`
      : `<p class="thanks-hint">${R.machiuke()}に${rb("戻", "もど")}ります · スキャンでも${R.susumu()}</p>
        <p class="lead muted">Enter / ${R.sousa()}コードでも${R.machiuke()}へ</p>`;
    body = `<div class="welcome-panel thanks-panel viewport-center-panel">
        <div class="thanks-burst" aria-hidden="true">
          <span></span><span></span><span></span><span></span><span></span><span></span>
        </div>
        <div class="thanks-seal" aria-hidden="true"></div>
        <h1 class="thanks-title">${R.arigatou()}</h1>
        ${changeBlock}
        ${thanksContinue}
        ${thanksHint}
      </div>`;
  } else if (s.id === "staff-call") {
    body = `<div class="welcome-panel staff-call-panel">
        <p class="brand-mark">${R.tenin()}${R.yobidashi()}${R.chu()}</p>
        <p class="staff-call-pulse" aria-hidden="true"></p>
        <h1>${R.tenin()}を${R.yobidashi()}しています</h1>
        <p class="lead">${R.sukoshi()}${R.matsu()}ください。${R.tenin()}が${R.kaijoSuru()}。</p>
        <div class="welcome-actions staff-dismiss-actions">
          <button type="button" class="btn primary" id="btn-staff-ack" data-nav="staff-ack">${R.kaijoShiteModoru()}</button>
          <button type="button" class="btn" id="btn-staff-idle" data-nav="staff-idle">${R.machiuke()}へ</button>
        </div>
        <p class="lead muted">${R.kanri()}キー <kbd>,</kbd> · ${R.sousa()}コード <code>TCR:CMD:STAFF:ACK</code>（${R.kaijo()}${R.ato()}に${R.torikeshi()}・クリア${R.ka()}）</p>
      </div>`;
  }

  const chrome =
    s.id === "thanks" || s.id === "boot-ready" ? "" : renderSessionChrome();
  const cameraBtn =
    s.id === "boot-ready" ? "" : renderCameraScanButton();
  root.innerHTML = `
    <div class="${shellClass}">
      ${chrome}
      ${body}
      ${cameraBtn ? `<div class="welcome-camera-actions">${cameraBtn}</div>` : ""}
      ${renderSoftKeyBar()}
      <footer class="app-footer">
        ${renderInputModeControl({ id: "input-mode-footer", compact: true })}
        ${renderPadOpenControl()}
        <p class="app-version" aria-label="アプリのバージョン">v${escapeHtml(__APP_VERSION__)}</p>
      </footer>
      <input class="scan-input" id="scan-input" autocomplete="off" autocapitalize="off" spellcheck="false" />
    </div>
  `;
  hiddenInput = root.querySelector("#scan-input");
  wireScanInput();
  if (hiddenInput && scanDraft) hiddenInput.value = scanDraft;
  wireWelcomeUi();
  wireSessionChrome();
  wireCameraScanButton();
  wireSoftKeyBar();
  wirePadOpenUi();
  wireInputModeControls();
  syncNavHighlight();
  focusScan();
}

function wireWelcomeUi(): void {
  root.querySelector("#btn-boot-start")?.addEventListener("click", () => {
    void unlockAudio();
    dismissBootReadyGate();
  });
  root.querySelector("#btn-boot-provisional")?.addEventListener("click", () => {
    void unlockAudio();
    dismissBootReadyGate(
      lookupWarmOk
        ? undefined
        : "仮の商品で遊べます（つながったら名前・価格を取り直します）",
    );
  });
  root.querySelector("#btn-boot-retry")?.addEventListener("click", () => {
    void unlockAudio();
    lookupWarmOk = false;
    void runProxyHealthCheck({ verbose: false });
  });
  root.querySelector("#btn-start-bag")?.addEventListener("click", () => {
    void unlockAudio();
    startSession({ withBag: true });
  });
  root.querySelector("#btn-start-mybag")?.addEventListener("click", () => {
    void unlockAudio();
    startSession({ withBag: false });
  });
  root.querySelector("#btn-member-yes")?.addEventListener("click", () => {
    void unlockAudio();
    dispatchCommand("MEMBER:YES");
  });
  root.querySelector("#btn-member-no")?.addEventListener("click", () => {
    void unlockAudio();
    dispatchCommand("MEMBER:NO");
  });
  root.querySelector("#btn-member-skip")?.addEventListener("click", () => {
    void unlockAudio();
    skipPointCardScan();
  });
  root.querySelector("#btn-thanks-continue")?.addEventListener("click", () => {
    void unlockAudio();
    goIdle();
  });
}

function renderOverlay(): string {
  const s = state.screen;
  if (s.id === "register") return "";

  if (s.id === "error") {
    const title = s.title?.trim()
      ? s.title
      : `${R.yomitori()}れませんでした`;
    // title / message は子供向けふりがな HTML を含む（動的値は呼び出し側で escape）
    const backBtn = isPhoneInputMode()
      ? `<div class="${phoneConfirmActionsClass()}">
        <button type="button" class="btn primary" id="btn-error-back" data-nav="error-back">${R.modoru()}</button>
      </div>`
      : `<p class="lead">Esc / Enter で${R.modoru()}</p>`;
    return `<div class="overlay"><div class="panel error-panel">
      <h2>${title}</h2>
      <p class="big">${s.message}</p>
      ${backBtn}
    </div></div>`;
  }

  if (s.id === "pay-select") {
    const { total } = cartTotals(state.cart);
    return `<div class="overlay overlay-center"><div class="panel panel-center">
      <h2>お${R.kaikei()}</h2>
      <p class="big">${formatYen(total)}</p>
      <p class="lead">お${R.shiharai()}${R.houhou()}を${R.erabu()}ください</p>
      <div class="choices">
        <button type="button" class="choice choice-btn" id="btn-pay-cash" data-nav="pay-cash">
          <strong>${R.genkin()}</strong>
          <span>キー <kbd>M</kbd> · ${R.sousa()}QR</span>
        </button>
        <button type="button" class="choice choice-btn choice-btn-primary" id="btn-pay-qr" data-nav="pay-qr">
          <strong>キャッシュレス</strong>
          <span>キー <kbd>Q</kbd> · ${R.sousa()}QR</span>
        </button>
      </div>
      ${renderPhoneOverlayBack()}
      ${escBackHint(`（タッチ不要・キー／スキャンで${R.sentaku()}）`)}
    </div></div>`;
  }

  if (s.id === "cashless-select") {
    const { total } = cartTotals(state.cart);
    return `<div class="overlay overlay-center"><div class="panel panel-center">
      <h2>キャッシュレス</h2>
      <p class="big">${formatYen(total)}</p>
      <p class="lead">${R.houhou()}を${R.erabu()}ください</p>
      <div class="choices">
        <button type="button" class="choice choice-btn" id="btn-pay-cpm" data-nav="pay-cpm">
          <strong>${R.sumahoGamenYomitori()}</strong>
          <span>${R.kyaku()}のスマホ${R.gamen()}コードをスキャナで${R.yomitori()}る</span>
          <span>キー <kbd>1</kbd> · <code>TCR:CMD:PAY:CPM</code></span>
        </button>
        <button type="button" class="choice choice-btn choice-btn-primary" id="btn-pay-mpm" data-nav="pay-mpm">
          <strong>${R.cameraYomitori()}</strong>
          <span>${R.gamen()}にコードを${R.hyoji()}→お${R.kyaku()}のカメラで${R.yomitori()}る</span>
          <span>キー <kbd>2</kbd> · <code>TCR:CMD:PAY:MPM</code></span>
        </button>
      </div>
      ${renderPhoneOverlayBack()}
      ${escBackHint(`（タッチ不要・キー／スキャンで${R.sentaku()}）`)}
    </div></div>`;
  }

  if (s.id === "cash") {
    const tender = s.tender ? Number(s.tender) : 0;
    // 入力中の再描画（不足エラー等）では入場アニメを止める
    const settledClass =
      s.change === null && root.querySelector(".tender-display")
        ? " is-settled"
        : "";
    return `<div class="overlay${settledClass}"><div class="panel">
      <h2>${R.genkin()}</h2>
      <div class="cash-math">
        <div class="row"><span>${R.goukei()}</span><strong>${formatYen(s.total)}</strong></div>
        <div class="row"><span>${R.azukari()}</span><strong data-cash-azukari>${s.tender ? formatYen(tender) : "—"}</strong></div>
        ${
          s.change !== null
            ? `<div class="row change"><span>${R.otsuri()}</span><span>${formatYen(s.change)}</span></div>`
            : ""
        }
      </div>
      <div class="tender-display">${escapeHtml(s.tender || "0")}</div>
      ${renderPhoneCashNumpad()}
      <p class="lead">${
        isPhoneInputMode()
          ? `${R.shita()}のテンキーで${R.azukari()}金額 → ${R.kakutei()}`
          : `${R.suuji()}キーで${R.azukari()}金額 → Enter で${R.kakutei()}`
      }</p>
      ${renderPhoneOverlayBack()}
      ${escBackHint()}
    </div></div>`;
  }

  if (s.id === "cashless") {
    if (s.mode === "cpm") {
      // UI: スマホ画面を読み取り（スキャナで客のコード）
      if (s.phase === "ready") {
        const cam = isPhoneInputMode()
          ? `<div class="camera-inline-actions">${renderCameraScanButton()}</div>
          <p class="lead muted">USBスキャナの${rb("代", "か")}わりに、レジのカメラでも${R.yomitori()}れます（${R.kyaku()}${R.gawa()}の「${R.cameraYomitori()}」とは${rb("別", "べつ")}）。</p>`
          : "";
        return `<div class="overlay overlay-center"><div class="panel panel-center">
          <h2>${R.sumahoGamenYomitori()}</h2>
          <p class="lead">${R.kyaku()}のスマホ${R.gamen()}の${R.shiharai()}コードをスキャナで${R.yomitori()}ってください</p>
          <p class="big muted">${R.scanMachi()}</p>
          ${cam}
          <p class="status-msg">※${R.jissai()}の${R.kessai()}は${R.okonau()}いません（デモ）</p>
          <p class="lead muted">デモ用: <code>TCR:CMD:PAY:CPM:OK</code>（印刷シートの「スマホ決済コード」）</p>
          ${renderPhoneOverlayBack()}
          ${escBackHint()}
        </div></div>`;
      }
      const phaseLabel =
        s.phase === "processing"
          ? `${R.kessai()}${rb("待", "ま")}ち…`
          : R.kanryou();
      return `<div class="overlay overlay-center"><div class="panel panel-center cashless-process-panel">
        <h2>${R.sumahoGamenYomitori()}</h2>
        <div class="qr-caption">${phaseLabel}</div>
        ${s.phase === "processing" ? `<div class="progress"><i></i></div>` : ""}
        <p class="status-msg">※${R.jissai()}の${R.kessai()}は${R.okonau()}いません（デモ）</p>
      </div></div>`;
    }
    // UI: カメラで読み取り（画面コードを客が読む / 旧 MPM）
    const phaseLabel =
      s.phase === "ready"
        ? `このコードをお${R.kyaku()}のカメラで${R.yomitori()}ってもらう`
        : s.phase === "processing"
          ? `${R.kessai()}${rb("待", "ま")}ち…`
          : R.kanryou();
    return `<div class="overlay overlay-center"><div class="panel panel-center">
      <h2>${R.cameraYomitori()}</h2>
      <div class="qr-wrap">
        ${
          s.qrDataUrl
            ? `<div class="qr-frame"><img alt="お支払い用のデモQR" src="${s.qrDataUrl}" /></div>`
            : ""
        }
        <div class="qr-caption">${phaseLabel}</div>
        ${s.phase === "processing" ? `<div class="progress"><i></i></div>` : ""}
        ${
          s.phase === "ready"
            ? `<button type="button" class="btn primary" id="btn-mpm-read" data-nav="mpm-read">${R.yomitori()}りました</button>
               <p class="lead muted">Enter / <code>TCR:CMD:CONFIRM</code></p>`
            : ""
        }
        <p class="status-msg">※${R.jissai()}の${R.kessai()}は${R.okonau()}いません（デモ）</p>
        ${s.phase === "ready" ? `${renderPhoneOverlayBack()}${escBackHint()}` : ""}
      </div>
    </div></div>`;
  }

  if (s.id === "confirm-clear") {
    const keyHint = isPhoneInputMode()
      ? ""
      : `<p class="lead muted">もう${R.ichido()} <kbd>C</kbd> または Enter / ${R.sousa()}QRでクリア。Esc でキャンセル。</p>`;
    return `<div class="overlay"><div class="panel">
      <h2>カートをクリアしますか？</h2>
      <div class="${phoneConfirmActionsClass()}">
        <button type="button" class="btn danger" id="btn-clear-confirm" data-nav="clear-yes">${R.hai()}</button>
        <button type="button" class="btn" id="btn-clear-cancel" data-nav="clear-no">${R.iie()}</button>
      </div>
      ${keyHint}
    </div></div>`;
  }

  if (s.id === "remove-line") {
    const rows =
      state.cart.lines.length === 0
        ? `<p class="lead">カートは${R.kuhuu()}です。</p>`
        : `<div class="remove-line-list" role="list">
        ${state.cart.lines
          .map((l, i) => {
            const sub = l.unitPrice * l.qty;
            return `<button type="button" class="choice choice-btn remove-line-item" role="listitem" data-remove-jan="${escapeAttr(l.jan)}" data-nav="remove-${i}">
              <strong>${escapeHtml(l.name)}${l.provisional ? " *" : ""}</strong>
              <span>${l.qty}${R.ten()} · ${R.tanika()} ${formatYen(l.unitPrice)} · ${formatYen(sub)}</span>
              <span>Enter で1${R.ten()}${R.torikeshi()}</span>
            </button>`;
          })
          .join("")}
      </div>`;
    return `<div class="overlay"><div class="panel">
      <h2>${R.torikeshi()}する${R.shouhin()}を${rb("選", "えら")}ぶ</h2>
      <p class="lead">${
        isPhoneInputMode()
          ? `${R.shouhin()}を${rb("選", "えら")}んで1${R.ten()}${R.torikeshi()}。`
          : `パッドまたは↑↓で${rb("選", "えら")}び、Enter で1${R.ten()}${R.torikeshi()}。Esc で${R.modoru()}。`
      }</p>
      ${rows}
      ${renderPhoneOverlayBack()}
    </div></div>`;
  }

  if (s.id === "confirm-abort") {
    const cartNote =
      state.cart.lines.length > 0
        ? `<p class="lead">カートの${R.naiyou()}は${R.kieru()}。</p>`
        : "";
    const keyHint = isPhoneInputMode()
      ? ""
      : `<p class="lead muted">Enter / <kbd>X</kbd> / ${R.sousa()}コードで${R.chudan()} · Esc でいいえ</p>`;
    return `<div class="overlay"><div class="panel">
      <h2>${R.kaikei()}を${R.chudan()}しますか？</h2>
      ${cartNote}
      <div class="${phoneConfirmActionsClass()}">
        <button type="button" class="btn danger" id="btn-abort-confirm">${R.hai()}</button>
        <button type="button" class="btn" id="btn-abort-cancel">${R.iie()}</button>
      </div>
      ${keyHint}
    </div></div>`;
  }

  if (s.id === "confirm-shutdown") {
    const msg = s.message?.trim()
      ? `<p class="status-msg shutdown-confirm-msg" role="status" aria-live="assertive">${escapeHtml(s.message)}</p>`
      : `<p class="lead">${R.shutdown()}します。もういちど「はい」で${R.kakutei()}。</p>`;
    const busyAttr = s.busy ? " disabled aria-busy=\"true\"" : "";
    const keyHint = isPhoneInputMode()
      ? ""
      : `<p class="lead muted">Enter / ${R.sousa()}コード <code>TCR:CMD:SHUTDOWN</code> ではい · Esc でいいえ</p>`;
    return `<div class="overlay overlay-center"><div class="panel panel-center">
      <h2>${R.dengen()}を${R.kiru()}か？</h2>
      ${msg}
      <div class="${phoneConfirmActionsClass()}">
        <button type="button" class="btn danger" id="btn-shutdown-confirm" data-nav="shutdown-yes"${busyAttr}>${R.hai()}</button>
        <button type="button" class="btn" id="btn-shutdown-cancel" data-nav="shutdown-no"${s.busy ? " disabled" : ""}>${R.iie()}</button>
      </div>
      ${keyHint}
      <p class="lead muted">待ち受け（TOP）からも同じ確認へ進めます。電源オフには localhost プロキシが必要です。</p>
    </div></div>`;
  }

  if (s.id === "admin") {
    // 初回表示のみ入場アニメ。以降のパッチは is-settled
    return buildAdminOverlayHtml(false);
  }

  return "";
}

function render(): void {
  // 管理メニュー内の操作では全画面 remount を避け、ちらつき・フォーカスロスト・スクロールジャンプを抑止
  if (tryPatchAdmin()) return;
  // 現金お預かりの数字入力も同様に部分更新（overlay 入場アニメの再走を防ぐ）
  if (tryPatchCashTender()) return;
  if (isWelcomeScreen()) {
    renderWelcome();
    return;
  }

  const { total, itemCount } = cartTotals(state.cart);
  const product = state.lastProduct;
  const flashClass =
    state.flash === "ok" ? "flash" : state.flash === "error" ? "flash-error" : "";

  const staffHint = state.settings.selfCheckoutMode
    ? `<span><kbd>H</kbd> ${R.tenin()}${R.yobidashi()}</span>`
    : "";
  const cartEditHints = canEditCartItems()
    ? `<span><kbd>Esc</kbd> ${R.sentaku()}${R.torikeshi()}</span>
        <span><kbd>C</kbd> ${R.zen()}クリア</span>`
    : `<span class="hint-locked"><kbd>Esc</kbd>／<kbd>C</kbd> ${R.tenin()}${R.kaijo()}${R.ato()}</span>`;

  root.innerHTML = `
    <div class="shell register-shell ${inputModeShellClass()}">
      <header class="register-top">
        ${renderSessionChrome()}
        <div class="brand">
          <span>ToyCashRegister</span>
          <small>${escapeHtml(state.statusNote)}</small>
        </div>
        <section class="totals ${flashClass}" aria-label="合計と点数">
          <div class="totals-inline">
            <div class="totals-block totals-count">
              <span class="label">${R.tensuu()}</span>
              <span class="count-value">${itemCount}${R.ten()}</span>
            </div>
            <div class="totals-block totals-amount">
              <span class="label">${R.goukei()}</span>
              <span class="total-value">${formatYen(total)}</span>
            </div>
          </div>
        </section>
      </header>
      <section class="hero ${flashClass}">
        <div class="eyebrow">${R.chokuzen()}の${R.shouhin()}</div>
        <div class="product-name">${product ? escapeHtml(product.name) : R.scanMachi()}</div>
        ${
          product
            ? `<div class="product-meta">
                <span>${R.tanika()} <strong>${formatYen(product.price)}</strong></span>
                <span>JAN ${escapeHtml(product.jan)}</span>
                ${product.provisional ? `<span class="badge">${R.kariShouhin()}</span>` : ""}
                ${
                  !product.provisional && state.lastProductUsedSaved
                    ? `<span class="saved-data">${R.hozonData()}</span>`
                    : ""
                }
              </div>`
            : `<div class="product-meta"><span>${
                isPhoneInputMode()
                  ? `${R.barcodeCameraYomu()}か、${R.sousa()}コードで${R.nyuuryoku()}`
                  : `バーコードスキャナまたはキーボードで${R.nyuuryoku()}`
              }</span></div>`
        }
        ${
          state.memberId
            ? `<div class="member-chip">${R.pointCard()} <code>${escapeHtml(state.memberId)}</code></div>`
            : ""
        }
        <div class="scan-buffer" id="scan-buffer" hidden>
          <span class="scan-buffer-label">${R.nyuuryoku()}中</span>
          <code class="scan-buffer-value" id="scan-buffer-value"></code>
          <span class="scan-buffer-digits" id="scan-buffer-digits"></span>
        </div>
      </section>
      <section class="lines" aria-label="商品リスト">${renderLines()}</section>
      <div class="register-bottom">
        <div class="register-checkout-actions">
          ${renderCameraScanButton()}
          <button type="button" class="btn primary checkout-btn" id="btn-checkout" data-nav="checkout" ${itemCount === 0 ? "disabled" : ""}>お${R.kaikei()}</button>
        </div>
        ${
          isPhoneInputMode()
            ? ""
            : `<div class="hintbar">
          <span><kbd>A</kbd> ${R.kaikei()}</span>
          ${cartEditHints}
          <span><kbd>X</kbd> ${R.chudan()}</span>
          ${staffHint}
          <span><kbd>S</kbd> ${R.oto()}</span>
          <span><kbd>,</kbd> ${R.settei()}</span>
        </div>`
        }
        ${renderSoftKeyBar()}
        <footer class="app-footer">
          ${renderAttribution()}
          ${renderInputModeControl({ id: "input-mode-footer", compact: true })}
          ${renderPadOpenControl()}
          <p class="app-version" aria-label="アプリのバージョン">v${escapeHtml(__APP_VERSION__)}</p>
        </footer>
      </div>
      <input class="scan-input" id="scan-input" autocomplete="off" autocapitalize="off" spellcheck="false" />
      ${renderOverlay()}
    </div>
  `;

  hiddenInput = root.querySelector("#scan-input");
  wireScanInput();
  // render で input が作り直されても手打ち途中を復元
  if (hiddenInput && scanDraft) hiddenInput.value = scanDraft;
  updateScanBufferUi();
  wireSessionChrome();
  wireCheckoutUi();
  wireCameraScanButton();
  wireSoftKeyBar();
  wirePhoneCashNumpad();
  wirePadOpenUi();
  wireInputModeControls();
  wireAbortConfirmUi();
  wireShutdownConfirmUi();
  wireClearConfirmUi();
  wireErrorBackUi();
  wirePhoneOverlayBack();
  wireRemoveLineUi();
  wireCashlessUi();
  wireAdminUi();
  if (state.screen.id === "admin") {
    adminDomTab = state.screen.tab;
    applyAdminScroll(adminScrollByTab[state.screen.tab]);
  } else {
    adminDomTab = null;
  }
  // 新しい行は先頭（unshift）なので、再描画後はリスト先頭を見せる
  const linesEl = root.querySelector<HTMLElement>(".lines");
  if (linesEl && state.cart.lines.length > 0) {
    linesEl.scrollTop = 0;
  }
  syncNavHighlight();
  focusScan();
}

function wireAbortConfirmUi(): void {
  if (state.screen.id !== "confirm-abort") return;
  root.querySelector("#btn-abort-confirm")?.addEventListener("click", () => {
    void unlockAudio();
    goIdle();
  });
  root.querySelector("#btn-abort-cancel")?.addEventListener("click", () => {
    void unlockAudio();
    cancelAbortConfirm();
  });
}

function wireClearConfirmUi(): void {
  if (state.screen.id !== "confirm-clear") return;
  root.querySelector("#btn-clear-confirm")?.addEventListener("click", () => {
    void unlockAudio();
    dispatchCommand("CLEAR");
  });
  root.querySelector("#btn-clear-cancel")?.addEventListener("click", () => {
    void unlockAudio();
    dispatchCommand("UNDO");
  });
}

function wireErrorBackUi(): void {
  if (state.screen.id !== "error") return;
  root.querySelector("#btn-error-back")?.addEventListener("click", () => {
    void unlockAudio();
    dispatchCommand("UNDO");
  });
}

function wireShutdownConfirmUi(): void {
  if (state.screen.id !== "confirm-shutdown") return;
  root.querySelector("#btn-shutdown-confirm")?.addEventListener("click", () => {
    void unlockAudio();
    void executeShutdownFromUi();
  });
  root.querySelector("#btn-shutdown-cancel")?.addEventListener("click", () => {
    void unlockAudio();
    cancelShutdownConfirm();
  });
}

/** スキャン画面の「お会計」ボタン（キー A / CHECKOUT と同じ） */
function wireCheckoutUi(): void {
  if (state.screen.id !== "register") return;
  root.querySelector("#btn-checkout")?.addEventListener("click", () => {
    void unlockAudio();
    dispatchCommand("CHECKOUT");
  });
}

/** 行選択削除: ボタン／パッド Enter で1点取消 */
function wireRemoveLineUi(): void {
  if (state.screen.id !== "remove-line") return;
  root.querySelectorAll<HTMLButtonElement>("[data-remove-jan]").forEach((btn) => {
    btn.addEventListener("click", () => {
      void unlockAudio();
      const jan = btn.dataset.removeJan;
      if (!jan) return;
      if (!staffAssistUnlocked) {
        denyCustomerCartEdit("商品の取消");
        goRegister();
        return;
      }
      const before = state.cart.lines.find((l) => l.jan === jan);
      state.cart = removeLineQty(state.cart, jan);
      const name = before?.name ?? jan;
      state.statusNote = `${name} を1点取り消しました`;
      withSound(playSuccess);
      if (state.cart.lines.length === 0) {
        clearLastProduct();
        goRegister();
        return;
      }
      render();
    });
  });
}

function wireCashlessUi(): void {
  root.querySelector("#btn-pay-cash")?.addEventListener("click", () => {
    void unlockAudio();
    dispatchCommand("PAY:CASH");
  });
  root.querySelector("#btn-pay-qr")?.addEventListener("click", () => {
    void unlockAudio();
    dispatchCommand("PAY:QR");
  });
  root.querySelector("#btn-pay-cpm")?.addEventListener("click", () => {
    void unlockAudio();
    dispatchCommand("PAY:CPM");
  });
  root.querySelector("#btn-pay-mpm")?.addEventListener("click", () => {
    void unlockAudio();
    dispatchCommand("PAY:MPM");
  });
  root.querySelector("#btn-mpm-read")?.addEventListener("click", () => {
    void unlockAudio();
    dispatchCommand("CONFIRM");
  });
}

/** スキャナ用隠し input 以外の、操作可能な UI にフォーカスが移ったか */
function isInteractiveUiFocus(el: Element | null): boolean {
  if (!el || !(el instanceof HTMLElement)) return false;
  if (!root.contains(el)) return false;
  if (el === hiddenInput || el.id === "scan-input") return false;
  return Boolean(
    el.closest(
      "select, textarea, button, a, label, input:not(.scan-input), [contenteditable='true']",
    ),
  );
}

function wireScanInput(): void {
  if (!hiddenInput) return;
  hiddenInput.onblur = () => {
    // 設定フォーム操作中・スマホモード以外はフォーカス復帰
    if (isAdminScreen() || isPhoneInputMode()) return;
    window.setTimeout(() => {
      // フッタの入力モード select など、実 UI 操作中はスキャナへ奪い返さない
      if (isInteractiveUiFocus(document.activeElement)) return;
      focusScan();
    }, 0);
  };
  hiddenInput.onkeydown = (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      e.stopPropagation();
      const v = hiddenInput?.value ?? scanDraft;
      // バッファ確定は ignore しない。
      // PAY:CPM は PAY:CPM:OK の接頭辞のため自動確定できず Enter が必要。
      // 直前コマンドのサフィックス無視窓でその Enter まで落とすと方式選択に留まる。
      if (v.trim()) {
        clearScanDraft();
        onScanLine(v);
        return;
      }
      // 空 Enter（ハイライト決定／CONFIRM）だけサフィックス無視
      if (performance.now() < ignoreScanEnterUntil) return;
      handleEnterAction();
      return;
    }
    // スキャナフォーカス中でも管理キーはバッファへ入れない
    if (e.key === "," || e.key === ".") {
      e.preventDefault();
      e.stopPropagation();
      clearScanDraft();
      dispatchCommand("SETTINGS");
      return;
    }
    // remount レース対策: キー確定前に draft を先送り（default で input にも入る）
    if (
      e.key.length === 1 &&
      !e.ctrlKey &&
      !e.metaKey &&
      !e.altKey &&
      /^[0-9a-zA-Z:]$/i.test(e.key)
    ) {
      const cur = hiddenInput?.value ?? scanDraft;
      scanDraft = cur + e.key;
      // 表示だけ先に合わせる（value はブラウザが入れる）
      updateScanBufferUi();
      bumpScanIdleClear();
    }
  };
  // Enter なし機種向けの自動確定は誤爆しやすいので行わない。
  // 放置された未確定入力だけクリアする。
  // 手打ちは桁の間で考え込むことがあるので短すぎると途中消去→桁数違いになる。
  hiddenInput.oninput = () => {
    // keydown 先送りと二重にならないよう、DOM の正本で上書き
    scanDraft = hiddenInput?.value ?? "";
    updateScanBufferUi();
    bumpScanIdleClear();
    maybeCommitCommandDraft();
  };
}

function wireAdminUi(): void {
  if (state.screen.id !== "admin") return;

  wireAdminBackButton();

  root.querySelectorAll<HTMLButtonElement>("[data-admin-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const tab = btn.dataset.adminTab as AdminTab;
      state.masterMessage = "";
      setScreen({ id: "admin", tab });
    });
  });

  const settingsForm = root.querySelector<HTMLFormElement>("#settings-form");
  if (settingsForm) {
    const persist = (ev?: Event) => {
      const fd = new FormData(settingsForm);
      const clientIdInput = root.querySelector<HTMLInputElement>(
        "#settings-yahoo-client-id",
      );
      const osSelect = root.querySelector<HTMLSelectElement>(
        "#settings-proxy-start-os",
      );
      const osRaw = osSelect?.value ?? state.settings.proxyStartOs;
      const modeRaw = String(fd.get("inputMode") ?? "");
      const inputModePreference = isInputModePreference(modeRaw)
        ? modeRaw
        : state.settings.inputModePreference;
      const modeChanged =
        inputModePreference !== state.settings.inputModePreference;
      state.settings = {
        soundEnabled: fd.get("sound") === "on",
        speechEnabled: fd.get("speech") === "on",
        selfCheckoutMode: fd.get("selfcheckout") === "on",
        enrichmentEnabled: fd.get("enrich") === "on",
        apiBaseUrl: String(fd.get("api") ?? "").trim(),
        bagPriceYen: normalizeBagPriceYen(fd.get("bagprice")),
        yahooClientIdForProxy:
          clientIdInput?.value.trim() ?? state.settings.yahooClientIdForProxy,
        proxyStartOs: isProxyTargetOs(osRaw)
          ? osRaw
          : state.settings.proxyStartOs,
        inputModePreference,
      };
      saveSettings(state.settings);
      // 入力モード変更時はパッド表示などを即反映（フッタ select と二重にならないよう settings 側のみ）
      const fromInputMode =
        ev?.target instanceof HTMLElement &&
        ev.target.id === "settings-input-mode";
      if (modeChanged && fromInputMode) {
        if (!isPhoneInputMode()) closeCameraOverlay();
        const resolved = resolvedInputModeLabel(currentInputMode());
        state.statusNote =
          inputModePreference === "auto"
            ? `入力モードを自動にしました（いま ${resolved}）`
            : `入力モードを ${resolved} に固定しました`;
        render();
      }
    };
    settingsForm.addEventListener("change", (ev) => persist(ev));
    settingsForm.addEventListener("input", (ev) => persist(ev));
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
    state.masterMessage = "保存データを消してデモ商品を入れ直しました";
    state.proxyGuideMessage = "";
    state.statusNote = "データを消去しました";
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
      state.statusNote = "商品マスタを更新しました";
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
      state.statusNote = "商品を削除しました";
      render();
    });
  });

  root.querySelector("#btn-clear-history")?.addEventListener("click", () => {
    if (!window.confirm("会計履歴をすべて消しますか？")) return;
    clearPaymentHistory();
    state.statusNote = "履歴を消去しました";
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

/**
 * リロード時、既に起動中の宅内プロキシへ自動接続を試みる（health＋lookup）。
 * 初回は短く試し、失敗時は背面リトライ（Pi で proxy が後から上がるケース）。
 */
async function tryAutoConnectProxy(): Promise<boolean> {
  const hadUrl = Boolean(state.settings.apiBaseUrl.trim());
  // 確認中は前回の成功表示を残さない（キャッシュ／楽観の誤表示を防ぐ）
  state.proxyHealth = {
    status: "checking",
    checkedAt: null,
    checkedUrl: null,
    yahoo: null,
    certifi: null,
    lookup: null,
    error: null,
  };

  let result = await checkProxyHealth(state.settings.apiBaseUrl);
  // 起動レースの大半は数百 ms で拾える。長くブロックして白画面を延ばさない。
  if (!result.ok) {
    await new Promise<void>((resolve) => {
      window.setTimeout(resolve, 800);
    });
    result = await checkProxyHealth(state.settings.apiBaseUrl);
  }

  const checkedAt = new Date().toISOString();
  if (!result.ok) {
    state.proxyHealth = {
      status: "fail",
      checkedAt,
      checkedUrl: result.checkedUrl,
      yahoo: typeof result.yahoo === "boolean" ? result.yahoo : null,
      certifi: typeof result.certifi === "boolean" ? result.certifi : null,
      lookup: result.lookup === false ? false : null,
      error: result.error ?? "接続できませんでした",
    };
    // 起動ゲート中は静かに背面リトライ。ゲート外でも遅延起動に備える。
    scheduleProxyReconnect();
    return false;
  }
  applyLocalProxySettings(result.checkedUrl);
  const certifi = typeof result.certifi === "boolean" ? result.certifi : null;
  state.proxyHealth = {
    status: "ok",
    checkedAt,
    checkedUrl: result.checkedUrl,
    yahoo: Boolean(result.yahoo),
    certifi,
    lookup: result.lookup === true,
    error: null,
  };
  if (!hadUrl) {
    state.statusNote = result.yahoo
      ? "宅内プロキシに自動接続しました"
      : "宅内プロキシに自動接続（Yahoo Client ID 未設定のため照会は弱いことがあります）";
  } else if (!result.yahoo) {
    state.statusNote =
      "プロキシ接続中（Yahoo Client ID 未設定のため JAN 照会が失敗しやすいです）";
  }
  const warmed = await ensureLookupWarmup(
    result.checkedUrl,
    Boolean(result.yahoo),
  );
  if (!warmed) {
    state.statusNote = "プロキシには届きましたが、商品照会の準備がまだです";
    scheduleProxyReconnect();
    return false;
  }
  return true;
}

/** 起動時に失敗したあとも、proxy 遅延起動に合わせて数回だけ再接続を試す */
let proxyReconnectTimer: number | null = null;
let proxyReconnectAttempts = 0;
const PROXY_RECONNECT_DELAYS_MS = [1000, 2000, 3000, 5000, 5000, 8000];

function resetProxyReconnectSchedule(): void {
  if (proxyReconnectTimer != null) {
    window.clearTimeout(proxyReconnectTimer);
    proxyReconnectTimer = null;
  }
  proxyReconnectAttempts = 0;
}

function scheduleProxyReconnect(): void {
  if (proxyReconnectTimer != null) return;
  const maxAttempts = isBootReadyScreen()
    ? 16
    : PROXY_RECONNECT_DELAYS_MS.length;
  if (proxyReconnectAttempts >= maxAttempts) return;
  const delay =
    PROXY_RECONNECT_DELAYS_MS[
      Math.min(proxyReconnectAttempts, PROXY_RECONNECT_DELAYS_MS.length - 1)
    ]!;
  proxyReconnectTimer = window.setTimeout(() => {
    proxyReconnectTimer = null;
    void (async () => {
      if (state.proxyHealth.status === "ok" && lookupWarmOk) return;
      proxyReconnectAttempts += 1;
      const result = await checkProxyHealth(state.settings.apiBaseUrl);
      if (!result.ok) {
        scheduleProxyReconnect();
        return;
      }
      applyLocalProxySettings(result.checkedUrl);
      const certifi =
        typeof result.certifi === "boolean" ? result.certifi : null;
      state.proxyHealth = {
        status: "ok",
        checkedAt: new Date().toISOString(),
        checkedUrl: result.checkedUrl,
        yahoo: Boolean(result.yahoo),
        certifi,
        lookup: result.lookup === true,
        error: null,
      };
      const warmed = await ensureLookupWarmup(
        result.checkedUrl,
        Boolean(result.yahoo),
      );
      if (!warmed) {
        state.statusNote = "プロキシには届きましたが、商品照会の準備がまだです";
        scheduleProxyReconnect();
        if (isBootReadyScreen()) renderAvoidingScanInterrupt();
        return;
      }
      state.statusNote = result.yahoo
        ? "宅内プロキシに接続しました（遅延起動）"
        : "宅内プロキシに接続（Yahoo Client ID 未設定のため照会は弱いことがあります）";
      if (isBootReadyScreen()) {
        promoteBootReadyIfNeeded();
      } else if (
        // 待ち受け／管理／スキャンなら接続表示を更新
        // スキャナ連打中の全 remount は桁欠けの原因になるので避ける
        state.screen.id === "idle" ||
        state.screen.id === "admin" ||
        state.screen.id === "register"
      ) {
        renderAvoidingScanInterrupt();
      }
      void retryEnrichLastProductIfNeeded();
    })();
  }, delay);
}

function wireProxyGuideUi(): void {
  if (state.screen.id !== "admin" || state.screen.tab !== "settings") return;

  /** コピー結果は remount せず DOM だけ更新（スクロール位置を維持） */
  const flashCopy = async (text: string, okMsg: string) => {
    const ok = await copyText(text);
    state.proxyGuideMessage = ok
      ? okMsg
      : "コピーできませんでした（手動で選択してください）";
    const brandSmall = root.querySelector(".brand small");
    if (brandSmall) brandSmall.textContent = state.statusNote;
    const status = root.querySelector(".proxy-status");
    if (status) {
      let notice = status.querySelector<HTMLElement>(".proxy-guide-msg");
      if (!notice) {
        notice = document.createElement("p");
        notice.className = "form-msg proxy-guide-msg";
        status.appendChild(notice);
      }
      notice.textContent = state.proxyGuideMessage;
    }
  };

  const clientIdInput = root.querySelector<HTMLInputElement>(
    "#settings-yahoo-client-id",
  );
  const osSelect = root.querySelector<HTMLSelectElement>(
    "#settings-proxy-start-os",
  );
  const startSnippet = root.querySelector<HTMLElement>("#proxy-start-snippet");
  const syncStartCmdFields = () => {
    const osRaw = osSelect?.value ?? state.settings.proxyStartOs;
    const os = isProxyTargetOs(osRaw) ? osRaw : state.settings.proxyStartOs;
    state.settings = {
      ...state.settings,
      yahooClientIdForProxy: clientIdInput?.value.trim() ?? "",
      proxyStartOs: os,
    };
    saveSettings(state.settings);
    if (startSnippet) {
      startSnippet.textContent = buildProxyStartCmd(
        state.settings.yahooClientIdForProxy,
        state.settings.proxyStartOs,
      );
    }
  };
  clientIdInput?.addEventListener("input", syncStartCmdFields);
  clientIdInput?.addEventListener("change", syncStartCmdFields);
  osSelect?.addEventListener("change", () => {
    syncStartCmdFields();
    // ラベル文言も更新するため再描画
    state.proxyGuideMessage = `起動コマンドを ${proxyTargetOsLabel(state.settings.proxyStartOs)} 向けに切り替えました`;
    render();
  });

  root.querySelector("#btn-copy-setup")?.addEventListener("click", () => {
    void flashCopy(PROXY_SETUP_SNIPPET, "手順テキストをコピーしました");
  });

  root.querySelector("#btn-copy-start")?.addEventListener("click", () => {
    syncStartCmdFields();
    const id = state.settings.yahooClientIdForProxy.trim();
    const cmd = buildProxyStartCmd(id, state.settings.proxyStartOs);
    const osLabel = proxyTargetOsLabel(state.settings.proxyStartOs);
    const msg = id
      ? `起動コマンドをコピーしました（${osLabel}・Client ID 入り）`
      : `起動コマンドをコピーしました（${osLabel}・Client ID 未入力のため「${YAHOO_CLIENT_ID_PLACEHOLDER}」のまま）`;
    void flashCopy(cmd, msg);
  });

  root.querySelector("#btn-close-kiosk")?.addEventListener("click", () => {
    void (async () => {
      if (
        !window.confirm(
          "キオスク（本体・パッドの Chromium）を閉じますか？\n再ログイン／再起動するとまた自動起動します。",
        )
      ) {
        return;
      }
      const base = state.settings.apiBaseUrl.trim() || DEFAULT_LOCAL_PROXY_URL;
      const result = await postSystemControl("close-kiosk", base);
      if (!result.ok) {
        state.proxyGuideMessage = `キオスクを閉じられませんでした: ${result.error ?? "不明"}（proxy 起動と宅内API URL を確認）`;
        render();
        return;
      }
      state.proxyGuideMessage = "キオスク終了を要求しました…";
      render();
      try {
        window.close();
      } catch {
        /* kiosk では無視 */
      }
    })();
  });

  root.querySelector("#btn-shutdown")?.addEventListener("click", () => {
    void unlockAudio();
    // 子供向け操作コードと同じ確認ダイアログへ
    requestShutdownConfirm();
  });

  root.querySelector("#btn-copy-pi-autostart")?.addEventListener("click", () => {
    void flashCopy(
      buildPiAutostartInstallCmd(),
      "Pi 自動起動コマンドをコピーしました（ターミナルで1回実行）",
    );
  });
  root.querySelector("#btn-copy-pi-uninstall")?.addEventListener("click", () => {
    void flashCopy(
      buildPiAutostartUninstallCmd(),
      "Pi 自動起動の解除コマンドをコピーしました",
    );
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
    state.statusNote = "プロキシURLを保存しました";
    render();
  });

  root.querySelector("#btn-proxy-health")?.addEventListener("click", () => {
    void runProxyHealthCheck({ verbose: true });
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

function renderBootLoading(): void {
  root.innerHTML = `
    <div class="app shell boot-loading" role="status" aria-live="polite">
      <p class="boot-loading-msg">読み込み中…</p>
    </div>
  `;
}

async function startProxyReadyGate(): Promise<void> {
  clearProxyReadyGateTimer();
  resetProxyReconnectSchedule();
  lookupWarmOk = false;
  padReadyReceived = false;
  padReadyCount = 0;
  padPollOkAfterReady = false;
  refreshPadHandshakeRequired();
  state.statusNote = "プロキシの起動を確認しています";
  state.screen = { id: "boot-ready", phase: "checking" };
  render();

  const gateMs = padHandshakeRequired ? PAD_READY_GATE_MS : PROXY_READY_GATE_MS;
  proxyReadyGateTimer = window.setTimeout(() => {
    proxyReadyGateTimer = null;
    if (state.screen.id === "boot-ready" && state.screen.phase === "checking") {
      if (canPromoteBootReady()) {
        promoteBootReadyIfNeeded();
        return;
      }
      showBootReadyTimeout();
    }
  }, gateMs);

  const ok = await tryAutoConnectProxy();
  if (ok) {
    promoteBootReadyIfNeeded();
    void retryEnrichLastProductIfNeeded();
    return;
  }
  // 失敗時は背面リトライ継続。上限で timeout 画面へ。
  if (
    state.screen.id === "boot-ready" &&
    state.screen.phase === "checking"
  ) {
    renderAvoidingScanInterrupt();
  }
}

async function boot(): Promise<void> {
  renderBootLoading();
  await initStorage();
  seedDemoProducts();
  state.settings = loadSettings();
  state.statusNote = "プロキシの起動を確認しています";

  document.addEventListener("keydown", onScanHidCapture, true);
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

  subscribePadKeys({
    onKey: (key) => {
      handlePadKey(key);
    },
    onFocusMain: () => {
      reclaimFocusFromPad();
    },
    onHid: (key) => {
      handlePadHid(key);
    },
    onProxyCheck: () => {
      // 起動ゲートの自動確認中は二重実行しない
      if (
        state.screen.id === "boot-ready" &&
        state.screen.phase === "checking"
      ) {
        return;
      }
      void runProxyHealthCheck({ verbose: false });
    },
    onPadReady: () => {
      notePadReady();
    },
    onProxyPollOk: () => {
      notePadPollOk();
    },
    // 別モニタのパッドキオスクは BroadcastChannel が届かないため proxy バスも購読
    proxyBaseUrl: state.settings.apiBaseUrl.trim() || DEFAULT_LOCAL_PROXY_URL,
  });

  // 操作はゲート解除まで止め、proxy 待ちは全画面案内で見せる
  await startProxyReadyGate();
}

void boot();

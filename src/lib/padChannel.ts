/** Pi 横の小型液晶パッド ↔ 本体の連携（BroadcastChannel + フォールバック） */

export const PAD_CHANNEL_NAME = "toy-cash-register-pad";
export const PAD_STORAGE_KEY = "tcr.pad.broadcast.v1";

export type PadKey =
  | "ArrowUp"
  | "ArrowDown"
  | "ArrowLeft"
  | "ArrowRight"
  | "Enter"
  | "Escape";

export type PadKeyMessage = {
  v: 1;
  type: "key";
  key: PadKey;
  t: number;
};

/** パッド操作後に本体へフォーカスを戻す要求 */
export type PadFocusMainMessage = {
  v: 1;
  type: "pad-focus-main";
  t: number;
};

/**
 * パッドウィンドウに届いた HID（手打ち／スキャナ）を本体へ中継する。
 * マルチディスプレイでは opener.focus() が効かず、入力がパッドに吸われるため。
 */
export type PadHidMessage = {
  v: 1;
  type: "hid";
  /** 本体が受け付ける文字キー（数字・A–Z・Backspace・, など） */
  key: string;
  t: number;
};

export type PadMessage = PadKeyMessage | PadFocusMainMessage | PadHidMessage;

const PAD_KEYS = new Set<string>([
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "Enter",
  "Escape",
]);

export function isPadKey(key: string): key is PadKey {
  return PAD_KEYS.has(key);
}

export function isPadHidKey(key: string): boolean {
  if (key === "Backspace" || key === "Delete") return true;
  if (key === "," || key === "." || key === ":") return true;
  return key.length === 1 && /^[0-9a-zA-Z]$/.test(key);
}

export function padHref(): string {
  const base = import.meta.env.BASE_URL || "/";
  return `${base}pad.html`;
}

function parsePadMessage(raw: unknown): PadMessage | null {
  if (!raw || typeof raw !== "object") return null;
  const m = raw as Partial<PadMessage>;
  if (m.v !== 1 || typeof m.type !== "string") return null;
  if (m.type === "pad-focus-main") {
    return { v: 1, type: "pad-focus-main", t: Number(m.t) || Date.now() };
  }
  if (m.type === "hid") {
    const hid = m as Partial<PadHidMessage>;
    if (typeof hid.key !== "string" || !isPadHidKey(hid.key)) return null;
    return {
      v: 1,
      type: "hid",
      key: hid.key,
      t: Number(hid.t) || Date.now(),
    };
  }
  if (m.type === "key") {
    const keyMsg = m as Partial<PadKeyMessage>;
    if (typeof keyMsg.key !== "string" || !isPadKey(keyMsg.key)) return null;
    return {
      v: 1,
      type: "key",
      key: keyMsg.key,
      t: Number(keyMsg.t) || Date.now(),
    };
  }
  return null;
}

export type PadSubscriptionHandlers = {
  onKey: (key: PadKey) => void;
  /** パッドが本体へフォーカス返却を求めたとき */
  onFocusMain?: () => void;
  /** パッド側で受けた数字／Backspace */
  onHid?: (key: string) => void;
};

/**
 * 本体側: パッドからのキー／HID／フォーカス返却要求を受け取る。
 * BroadcastChannel 優先。未対応／失敗時は localStorage イベントへフォールバック。
 */
export function subscribePadKeys(
  onKeyOrHandlers: ((key: PadKey) => void) | PadSubscriptionHandlers,
): () => void {
  const handlers: PadSubscriptionHandlers =
    typeof onKeyOrHandlers === "function"
      ? { onKey: onKeyOrHandlers }
      : onKeyOrHandlers;

  /** BroadcastChannel と postMessage / storage の二重配信を抑止 */
  let lastKeyT = 0;
  let lastFocusT = 0;
  let lastHidT = 0;
  let channel: BroadcastChannel | null = null;

  const deliver = (msg: PadMessage) => {
    if (msg.type === "pad-focus-main") {
      if (msg.t <= lastFocusT) return;
      lastFocusT = msg.t;
      handlers.onFocusMain?.();
      return;
    }
    if (msg.type === "hid") {
      if (msg.t <= lastHidT) return;
      lastHidT = msg.t;
      handlers.onHid?.(msg.key);
      return;
    }
    if (msg.t <= lastKeyT) return;
    lastKeyT = msg.t;
    handlers.onKey(msg.key);
  };

  try {
    channel = new BroadcastChannel(PAD_CHANNEL_NAME);
    channel.onmessage = (ev) => {
      const msg = parsePadMessage(ev.data);
      if (msg) deliver(msg);
    };
  } catch {
    channel = null;
  }

  const onStorage = (ev: StorageEvent) => {
    if (ev.key !== PAD_STORAGE_KEY || !ev.newValue) return;
    try {
      const msg = parsePadMessage(JSON.parse(ev.newValue));
      if (msg) deliver(msg);
    } catch {
      /* ignore */
    }
  };
  window.addEventListener("storage", onStorage);

  const onMessage = (ev: MessageEvent) => {
    if (ev.origin !== window.location.origin) return;
    const msg = parsePadMessage(ev.data);
    if (msg) deliver(msg);
  };
  window.addEventListener("message", onMessage);

  return () => {
    channel?.close();
    window.removeEventListener("storage", onStorage);
    window.removeEventListener("message", onMessage);
  };
}

/** パッドウィンドウを開く（既存があれば再利用。本体フォーカスは奪い過ぎない） */
export function openPadWindow(existing: Window | null): Window | null {
  // Pi 横の 800x480 小型液晶を想定（縦長ポップアップだと Esc/Enter がはみ出しやすい）
  const features =
    "popup=yes,width=800,height=480,menubar=no,toolbar=no,location=no,status=no,resizable=yes";

  const reclaimMainFocus = () => {
    try {
      window.focus();
    } catch {
      /* ignore */
    }
  };

  try {
    if (existing && !existing.closed) {
      // 再オープン時に pad.focus() しない（スキャナ入力がパッドへ吸われるのを防ぐ）
      reclaimMainFocus();
      return existing;
    }
  } catch {
    /* cross-window 検査失敗時は開き直す */
  }
  try {
    const win = window.open(padHref(), "tcr-pad", features);
    // open 直後はパッドにフォーカスが移りがちなので本体へ戻す
    window.setTimeout(reclaimMainFocus, 0);
    window.setTimeout(reclaimMainFocus, 50);
    return win;
  } catch {
    return null;
  }
}

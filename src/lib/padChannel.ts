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

export function padHref(): string {
  const base = import.meta.env.BASE_URL || "/";
  return `${base}pad.html`;
}

function parseKeyMessage(raw: unknown): PadKeyMessage | null {
  if (!raw || typeof raw !== "object") return null;
  const m = raw as Partial<PadKeyMessage>;
  if (m.v !== 1 || m.type !== "key" || typeof m.key !== "string") return null;
  if (!isPadKey(m.key)) return null;
  return { v: 1, type: "key", key: m.key, t: Number(m.t) || Date.now() };
}

/**
 * 本体側: パッドからのキーを受け取る。
 * BroadcastChannel 優先。未対応／失敗時は localStorage イベントへフォールバック。
 */
export function subscribePadKeys(onKey: (key: PadKey) => void): () => void {
  /** BroadcastChannel と postMessage / storage の二重配信を抑止 */
  let lastDeliveredT = 0;
  let channel: BroadcastChannel | null = null;

  const deliver = (msg: PadKeyMessage) => {
    if (msg.t <= lastDeliveredT) return;
    lastDeliveredT = msg.t;
    onKey(msg.key);
  };

  try {
    channel = new BroadcastChannel(PAD_CHANNEL_NAME);
    channel.onmessage = (ev) => {
      const msg = parseKeyMessage(ev.data);
      if (msg) deliver(msg);
    };
  } catch {
    channel = null;
  }

  const onStorage = (ev: StorageEvent) => {
    if (ev.key !== PAD_STORAGE_KEY || !ev.newValue) return;
    try {
      const msg = parseKeyMessage(JSON.parse(ev.newValue));
      if (msg) deliver(msg);
    } catch {
      /* ignore */
    }
  };
  window.addEventListener("storage", onStorage);

  const onMessage = (ev: MessageEvent) => {
    if (ev.origin !== window.location.origin) return;
    const msg = parseKeyMessage(ev.data);
    if (msg) deliver(msg);
  };
  window.addEventListener("message", onMessage);

  return () => {
    channel?.close();
    window.removeEventListener("storage", onStorage);
    window.removeEventListener("message", onMessage);
  };
}

/** パッドウィンドウを開く（既存があればフォーカス） */
export function openPadWindow(existing: Window | null): Window | null {
  // Pi 横の 800x480 小型液晶を想定（縦長ポップアップだと Esc/Enter がはみ出しやすい）
  const features =
    "popup=yes,width=800,height=480,menubar=no,toolbar=no,location=no,status=no,resizable=yes";
  try {
    if (existing && !existing.closed) {
      existing.focus();
      return existing;
    }
  } catch {
    /* cross-window 検査失敗時は開き直す */
  }
  try {
    return window.open(padHref(), "tcr-pad", features);
  } catch {
    return null;
  }
}

/**
 * PC／スマホ入力モード（自動判定＋手動上書き）。
 * 永続値は AppSettings.inputModePreference（IndexedDB の設定 KV に同梱）。
 */

export type InputModePreference = "auto" | "pc" | "phone";

/** 実際に UI／フォーカスに効かせる解決後モード */
export type ResolvedInputMode = "pc" | "phone";

export const INPUT_MODE_PREFERENCES: {
  id: InputModePreference;
  label: string;
}[] = [
  { id: "auto", label: "自動" },
  { id: "pc", label: "PC" },
  { id: "phone", label: "スマホ" },
];

export function isInputModePreference(
  value: unknown,
): value is InputModePreference {
  return value === "auto" || value === "pc" || value === "phone";
}

/**
 * 初回／「自動」時のヒューリスティック。
 * タッチ＋粗いポインタ＋狭い幅 → スマホ候補。判定不能・デスクトップは PC（安全側）。
 */
export function detectPhoneCapableEnvironment(
  win: Window = window,
): boolean {
  try {
    const nav = win.navigator;
    const touch = (nav.maxTouchPoints ?? 0) > 0;
    const mq = win.matchMedia?.bind(win);
    const coarse = Boolean(mq?.("(pointer: coarse)")?.matches);
    const narrow = Boolean(mq?.("(max-width: 900px)")?.matches);
    return touch && coarse && narrow;
  } catch {
    return false;
  }
}

export function resolveInputMode(
  preference: InputModePreference,
  win: Window = window,
): ResolvedInputMode {
  if (preference === "pc") return "pc";
  if (preference === "phone") return "phone";
  return detectPhoneCapableEnvironment(win) ? "phone" : "pc";
}

export function resolvedInputModeLabel(mode: ResolvedInputMode): string {
  return mode === "phone" ? "スマホ" : "PC";
}

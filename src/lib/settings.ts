import { STORAGE_KEYS } from "./storage";

export interface AppSettings {
  soundEnabled: boolean;
  speechEnabled: boolean;
  enrichmentEnabled: boolean;
  apiBaseUrl: string;
  /** true: セルフレジ風待受案内。false: 通常レジ（短い案内） */
  selfCheckoutMode: boolean;
}

export const DEFAULT_SETTINGS: AppSettings = {
  soundEnabled: true,
  speechEnabled: false, // 仕様: 読み上げ初期 OFF
  enrichmentEnabled: true,
  apiBaseUrl: "", // 空 = Yahoo なし（キー不要の ISBN／OFF）
  selfCheckoutMode: true, // セルフレジ風を既定（保護者設定で切替）
};

/** 待ち受け画面・ステータス用の案内文 */
export function idleGuideText(settings: AppSettings): {
  statusNote: string;
  panelHtml: string | null;
} {
  if (settings.selfCheckoutMode) {
    return {
      statusNote: "袋を台にセットして、開始ボタンを押してください",
      panelHtml: "袋を台にセットして、<br />開始ボタンを押してください",
    };
  }
  return {
    statusNote: "開始ボタンを押してください",
    panelHtml: "開始ボタンを押してください",
  };
}

export function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.settings);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    return { ...DEFAULT_SETTINGS, ...parsed };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings: AppSettings): void {
  localStorage.setItem(STORAGE_KEYS.settings, JSON.stringify(settings));
}

export function clearSettings(): void {
  localStorage.removeItem(STORAGE_KEYS.settings);
}

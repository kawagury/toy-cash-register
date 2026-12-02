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
  selfCheckoutMode: true, // セルフレジ風を既定（管理メニューで切替）
};

/** 待ち受け画面・ステータス用の案内文（panelHtml は子供向けふりがな付き） */
export function idleGuideText(settings: AppSettings): {
  statusNote: string;
  panelHtml: string | null;
} {
  if (settings.selfCheckoutMode) {
    return {
      statusNote: "袋を台にセットして、開始ボタンを押してください",
      panelHtml:
        `<ruby>袋<rp>（</rp><rt>ふくろ</rt><rp>）</rp></ruby>を` +
        `<ruby>台<rp>（</rp><rt>だい</rt><rp>）</rp></ruby>にセットして、<br />` +
        `<ruby>開始<rp>（</rp><rt>かいし</rt><rp>）</rp></ruby>ボタンを` +
        `<ruby>押<rp>（</rp><rt>お</rt><rp>）</rp></ruby>してください`,
    };
  }
  return {
    statusNote: "開始ボタンを押してください",
    panelHtml:
      `<ruby>開始<rp>（</rp><rt>かいし</rt><rp>）</rp></ruby>ボタンを` +
      `<ruby>押<rp>（</rp><rt>お</rt><rp>）</rp></ruby>してください`,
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

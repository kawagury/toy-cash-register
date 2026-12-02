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
      statusNote: "袋またはマイバッグを台にセットして、下のボタンを選んでください",
      panelHtml:
        `<ruby>袋<rp>（</rp><rt>ふくろ</rt><rp>）</rp></ruby>またはマイバッグを` +
        `<ruby>台<rp>（</rp><rt>だい</rt><rp>）</rp></ruby>にセットして、` +
        `下のボタンを` +
        `<ruby>選<rp>（</rp><rt>えら</rt><rp>）</rp></ruby>んでください`,
    };
  }
  return {
    statusNote: "下のボタンを選んで会計を始めてください",
    panelHtml:
      `下のボタンを` +
      `<ruby>選<rp>（</rp><rt>えら</rt><rp>）</rp></ruby>んで` +
      `<ruby>会計<rp>（</rp><rt>かいけい</rt><rp>）</rp></ruby>を` +
      `<ruby>始<rp>（</rp><rt>はじ</rt><rp>）</rp></ruby>めてください`,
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

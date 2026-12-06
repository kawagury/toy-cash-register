import {
  isInputModePreference,
  type InputModePreference,
} from "./inputMode";
import {
  detectProxyTargetOs,
  isProxyTargetOs,
  type ProxyTargetOs,
} from "./proxyGuide";
import { getStoredJson, removeStoredJson, setStoredJson, STORAGE_KEYS } from "./storage";

export interface AppSettings {
  soundEnabled: boolean;
  speechEnabled: boolean;
  enrichmentEnabled: boolean;
  apiBaseUrl: string;
  /** true: セルフレジ風待受案内。false: 通常レジ（短い案内） */
  selfCheckoutMode: boolean;
  /** レジ袋購入を選んだときにカートへ先追加する単価（円） */
  bagPriceYen: number;
  /**
   * ローカルプロキシ起動コマンド用の YJDN Client ID。
   * ブラウザから Yahoo へは送らない（コピー文面への埋め込み専用）。
   */
  yahooClientIdForProxy: string;
  /** 起動コマンドの対象 OS（Windows / Mac / Linux / Raspberry Pi OS） */
  proxyStartOs: ProxyTargetOs;
  /**
   * 入力モード希望: auto=幅／タッチで判定、pc=USBスキャナ＋パッド、phone=本体タップ（パッドなし）。
   * 解決後モードは resolveInputMode() を使う。
   */
  inputModePreference: InputModePreference;
}

/** レジ袋のデモ用 JAN（実店舗コードではない内部キー） */
export const BAG_PRODUCT_JAN = "TCRBAG0000001";

export const DEFAULT_BAG_PRICE_YEN = 3;

export const DEFAULT_SETTINGS: AppSettings = {
  soundEnabled: true,
  speechEnabled: false, // 仕様: 読み上げ初期 OFF
  enrichmentEnabled: true,
  apiBaseUrl: "", // 空 = Yahoo なし（キー不要の ISBN／OFF）
  selfCheckoutMode: true, // セルフレジ風を既定（管理メニューで切替）
  bagPriceYen: DEFAULT_BAG_PRICE_YEN, // 日本のスーパーに多い薄手袋の仮価格
  yahooClientIdForProxy: "",
  // 起動時に detectProxyTargetOs() で上書き（ここは型用の仮）
  proxyStartOs: "windows",
  /** 既定は自動（デスクトップ／Pi は PC 側に倒れる） */
  inputModePreference: "auto",
};

/** 管理設定の袋単価を安全な整数円に正規化（0〜999） */
export function normalizeBagPriceYen(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return DEFAULT_BAG_PRICE_YEN;
  return Math.max(0, Math.min(999, Math.round(n)));
}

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
        `<ruby>下<rp>（</rp><rt>した</rt><rp>）</rp></ruby>のボタンを` +
        `<ruby>選<rp>（</rp><rt>えら</rt><rp>）</rp></ruby>んでください`,
    };
  }
  return {
    statusNote: "下のボタンを選んで会計を始めてください",
    panelHtml:
      `<ruby>下<rp>（</rp><rt>した</rt><rp>）</rp></ruby>のボタンを` +
      `<ruby>選<rp>（</rp><rt>えら</rt><rp>）</rp></ruby>んで` +
      `<ruby>会計<rp>（</rp><rt>かいけい</rt><rp>）</rp></ruby>を` +
      `<ruby>始<rp>（</rp><rt>はじ</rt><rp>）</rp></ruby>めてください`,
  };
}

function withDetectedOsDefaults(): AppSettings {
  return {
    ...DEFAULT_SETTINGS,
    proxyStartOs: detectProxyTargetOs(),
  };
}

export function loadSettings(): AppSettings {
  try {
    const raw = getStoredJson(STORAGE_KEYS.settings);
    if (!raw) return withDetectedOsDefaults();
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    const merged = { ...withDetectedOsDefaults(), ...parsed };
    merged.bagPriceYen = normalizeBagPriceYen(merged.bagPriceYen);
    merged.yahooClientIdForProxy =
      typeof parsed.yahooClientIdForProxy === "string"
        ? parsed.yahooClientIdForProxy.trim()
        : "";
    merged.proxyStartOs = isProxyTargetOs(parsed.proxyStartOs)
      ? parsed.proxyStartOs
      : detectProxyTargetOs();
    merged.inputModePreference = isInputModePreference(parsed.inputModePreference)
      ? parsed.inputModePreference
      : DEFAULT_SETTINGS.inputModePreference;
    return merged;
  } catch {
    return withDetectedOsDefaults();
  }
}

export function saveSettings(settings: AppSettings): void {
  setStoredJson(STORAGE_KEYS.settings, JSON.stringify(settings));
}

export function clearSettings(): void {
  removeStoredJson(STORAGE_KEYS.settings);
}

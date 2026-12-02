/**
 * ISBN（978/979 の13桁・ISBN-10）判定と正規化。
 * 本のバーコードは多くが EAN-13（978/979）。ISBN-10 は手動入力向け。
 */

/** GS1 モジュラス10（ISBN-10→13 変換用。jan.ts と同式） */
function eanCheckDigit(bodyWithoutCd: string): number {
  const digits = bodyWithoutCd.split("").map((c) => Number(c));
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    const fromRight = digits.length - i;
    const weight = fromRight % 2 === 1 ? 3 : 1;
    sum += digits[i]! * weight;
  }
  return (10 - (sum % 10)) % 10;
}

/** 978/979 で始まる ISBN-13（EAN-13 と同形） */
export function isIsbn13Book(code: string): boolean {
  return /^97[89]\d{10}$/.test(code) && verifyEan13CheckDigit(code);
}

/** ISBN-10（末尾は数字または X） */
export function isIsbn10(code: string): boolean {
  const c = code.trim().toUpperCase();
  if (!/^\d{9}[\dX]$/.test(c)) return false;
  return verifyIsbn10CheckDigit(c);
}

export function isIsbn(code: string): boolean {
  const c = code.trim().toUpperCase().replace(/[-\s]/g, "");
  return isIsbn13Book(c) || isIsbn10(c);
}

export function verifyIsbn10CheckDigit(isbn10: string): boolean {
  const c = isbn10.toUpperCase();
  if (!/^\d{9}[\dX]$/.test(c)) return false;
  let sum = 0;
  for (let i = 0; i < 9; i++) {
    sum += Number(c[i]) * (10 - i);
  }
  const check = c[9] === "X" ? 10 : Number(c[9]);
  return sum % 11 === check;
}

function verifyEan13CheckDigit(code: string): boolean {
  if (!/^\d{13}$/.test(code)) return false;
  const body = code.slice(0, -1);
  const cd = Number(code.slice(-1));
  return eanCheckDigit(body) === cd;
}

/** ISBN-10 → ISBN-13（978 プレフィックス）。不正なら null */
export function isbn10ToIsbn13(isbn10: string): string | null {
  const c = isbn10.trim().toUpperCase().replace(/[-\s]/g, "");
  if (!verifyIsbn10CheckDigit(c)) return null;
  const body12 = `978${c.slice(0, 9)}`;
  return `${body12}${eanCheckDigit(body12)}`;
}

/**
 * enrichment / マスタ用に ISBN を ISBN-13 へ揃える。
 * 978/979 の13桁・ISBN-10 を受け付ける。それ以外は null。
 */
export function normalizeIsbn(input: string): string | null {
  const cleaned = input.trim().toUpperCase().replace(/[-\s]/g, "");
  if (isIsbn13Book(cleaned)) return cleaned;
  if (isIsbn10(cleaned)) return isbn10ToIsbn13(cleaned);
  return null;
}

/** 表示名（最大40文字）。収まれば著者を括弧で添える */
export function formatBookName(title: string, authors?: string[]): string {
  const t = title.replace(/\s+/g, " ").trim();
  if (!t) return "";
  const author = authors?.map((a) => a.trim()).find(Boolean);
  if (author) {
    const combined = `${t}（${author}）`;
    if (combined.length <= 40) return combined;
  }
  return t.slice(0, 40);
}

/** 日本語タイトル優先のための簡易スコア（ひらがな・カタカナ・漢字） */
export function cjkScore(text: string): number {
  return (text.match(/[\u3040-\u30ff\u3400-\u9fff]/g) ?? []).length;
}

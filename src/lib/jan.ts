/** JAN / EAN / UPC / ISBN 正規化とチェックディジット検証 */

import {
  isIsbn10,
  isbn10ToIsbn13,
  isIsbn13Book,
} from "./isbn";

export type BarcodeKind = "ean13" | "ean8" | "upca" | "isbn13";

export interface ValidBarcode {
  ok: true;
  raw: string;
  normalized: string;
  kind: BarcodeKind;
}

export interface InvalidBarcode {
  ok: false;
  raw: string;
  reason: "empty" | "non_digit" | "bad_length" | "bad_check_digit";
}

export type BarcodeResult = ValidBarcode | InvalidBarcode;

/** GS1 モジュラス10（EAN/UPC 共通） */
export function computeCheckDigit(bodyWithoutCd: string): number {
  const digits = bodyWithoutCd.split("").map((c) => Number(c));
  let sum = 0;
  // 右端（チェックディジット直前）を奇数位置として重み 3
  for (let i = 0; i < digits.length; i++) {
    const fromRight = digits.length - i;
    const weight = fromRight % 2 === 1 ? 3 : 1;
    sum += digits[i]! * weight;
  }
  return (10 - (sum % 10)) % 10;
}

export function verifyCheckDigit(code: string): boolean {
  if (!/^\d{8}$|^\d{12}$|^\d{13}$/.test(code)) return false;
  const body = code.slice(0, -1);
  const cd = Number(code.slice(-1));
  return computeCheckDigit(body) === cd;
}

/**
 * 入力を正規化して検証する。
 * - GTIN-14（先頭0＋EAN-13）は13桁へ揃える
 * - 先頭ゼロの揺れを揃える（UPC-A 12桁はそのまま、EAN-13 は13桁）
 * - ISBN-10（末尾 X 可・ハイフン可）は ISBN-13（978…）へ変換
 * - 978/979 の13桁は書籍 ISBN として kind=isbn13
 * - CD 不一致はエラー
 */
export function normalizeAndValidate(input: string): BarcodeResult {
  const raw = input.trim();
  if (!raw) return { ok: false, raw, reason: "empty" };

  // ハイフン除去。ISBN-10 末尾 X を許すため数字以外はここで判定
  const cleaned = raw.replace(/[-\s]/g, "").toUpperCase();
  if (!/^\d+$|^\d{9}[\dX]$/.test(cleaned)) {
    return { ok: false, raw, reason: "non_digit" };
  }

  // ISBN-10 → ISBN-13（978…）に揃えてマスタキーを一本化
  if (cleaned.length === 10) {
    if (!isIsbn10(cleaned)) {
      return { ok: false, raw, reason: "bad_check_digit" };
    }
    const isbn13 = isbn10ToIsbn13(cleaned);
    if (!isbn13) return { ok: false, raw, reason: "bad_check_digit" };
    return { ok: true, raw, normalized: isbn13, kind: "isbn13" };
  }

  let normalized = cleaned;

  // GTIN-14（先頭0＋EAN-13）→ 13桁へ。Amazon 表記や一部スキャナで来る
  if (normalized.length === 14 && normalized.startsWith("0")) {
    normalized = normalized.slice(1);
  }

  // UPC-A (12) → そのまま。EAN-8 (8) / EAN-13 (13) もそのまま。
  // 11桁は UPC-A の先頭ゼロ落ちとみなしてゼロパディング。
  // 12桁で先頭が0のものは EAN-13 候補としても扱い得るが、UPC-A として検証。
  if (normalized.length === 11) {
    normalized = `0${normalized}`;
  } else if (normalized.length === 12) {
    // UPC-A。必要なら EAN-13 として 0 付きでも再検証可能だが主は UPC-A。
  } else if (normalized.length === 13 || normalized.length === 8) {
    // ok
  } else {
    return { ok: false, raw, reason: "bad_length" };
  }

  if (!verifyCheckDigit(normalized)) {
    return { ok: false, raw, reason: "bad_check_digit" };
  }

  const kind: BarcodeKind =
    normalized.length === 8
      ? "ean8"
      : normalized.length === 12
        ? "upca"
        : isIsbn13Book(normalized)
          ? "isbn13"
          : "ean13";

  return { ok: true, raw, normalized, kind };
}

/** よくあるテスト用の有効 JAN（開発・デモ） */
export const DEMO_JANS = [
  { jan: "4901777018891", name: "お茶（デモ）", price: 120 },
  { jan: "4902102072618", name: "おかし（デモ）", price: 150 },
  { jan: "4901234567894", name: "おもちゃばこ（デモ）", price: 500 },
] as const;

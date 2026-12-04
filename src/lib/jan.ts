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

function kindFor(normalized: string): BarcodeKind {
  if (normalized.length === 8) return "ean8";
  if (normalized.length === 12) return "upca";
  if (isIsbn13Book(normalized)) return "isbn13";
  return "ean13";
}

/**
 * 桁数が揃った数字列を1候補として検証する。
 * - 11桁: UPC-A の先頭ゼロ落ちとみなして 0 パディング
 * - 12桁: UPC-A。CD 不一致なら先頭 0 付き EAN-13 を再試行（JAN の先頭ゼロ落ち）
 * - 13/8桁: そのまま
 * - 14桁先頭0: GTIN-14 → 13桁
 */
function tryValidateCandidate(
  raw: string,
  digits: string,
): ValidBarcode | null {
  let normalized = digits;

  if (normalized.length === 14 && normalized.startsWith("0")) {
    normalized = normalized.slice(1);
  }

  if (normalized.length === 11) {
    normalized = `0${normalized}`;
  } else if (
    normalized.length === 12 ||
    normalized.length === 13 ||
    normalized.length === 8
  ) {
    // ok
  } else {
    return null;
  }

  if (verifyCheckDigit(normalized)) {
    return { ok: true, raw, normalized, kind: kindFor(normalized) };
  }

  // 12桁 UPC として失敗 → 先頭0付き EAN-13（日本の JAN でよくある揺れ）
  if (normalized.length === 12) {
    const asEan13 = `0${normalized}`;
    if (verifyCheckDigit(asEan13)) {
      return { ok: true, raw, normalized: asEan13, kind: kindFor(asEan13) };
    }
  }

  return null;
}

/**
 * 入力を正規化して検証する。
 * - GTIN-14（先頭0＋EAN-13）は13桁へ揃える
 * - 先頭ゼロの揺れを揃える（UPC-A 12桁／EAN-13）
 * - ISBN-10（末尾 X 可・ハイフン可）は ISBN-13（978…）へ変換
 * - 978/979 の13桁は書籍 ISBN として kind=isbn13
 * - 手打ち途中の桁がスキャナ読取に連結された場合、末尾 13/12/8 桁を再試行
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

  if (!/^\d+$/.test(cleaned)) {
    return { ok: false, raw, reason: "non_digit" };
  }

  const direct = tryValidateCandidate(raw, cleaned);
  if (direct) return direct;

  // スキャナ前に手打ち途中が残っていると「ゴミ＋正規JAN」になりやすい。
  // 末尾から有効な 13 / 12 / 8 桁を拾う（長い方優先）。
  if (cleaned.length > 8) {
    for (const len of [13, 12, 8] as const) {
      if (cleaned.length <= len) continue;
      const suffix = cleaned.slice(-len);
      const hit = tryValidateCandidate(raw, suffix);
      if (hit) return hit;
    }
    // 14桁以上の先頭0付き GTIN 風も末尾14で試す
    if (cleaned.length > 14) {
      const gtin = cleaned.slice(-14);
      const hit = tryValidateCandidate(raw, gtin);
      if (hit) return hit;
    }
  }

  if (
    cleaned.length === 8 ||
    cleaned.length === 11 ||
    cleaned.length === 12 ||
    cleaned.length === 13 ||
    (cleaned.length === 14 && cleaned.startsWith("0"))
  ) {
    return { ok: false, raw, reason: "bad_check_digit" };
  }
  return { ok: false, raw, reason: "bad_length" };
}

/** よくあるテスト用の有効 JAN（開発・デモ） */
export const DEMO_JANS = [
  { jan: "4901777018891", name: "お茶（デモ）", price: 120 },
  { jan: "4902102072618", name: "おかし（デモ）", price: 150 },
  { jan: "4901234567894", name: "おもちゃばこ（デモ）", price: 500 },
] as const;

/** それっぽい／適当な仮価格 */

/** JAN から安定した疑似乱数（同じ JAN は同じ価格） */
function hashJan(jan: string): number {
  let h = 2166136261;
  for (let i = 0; i < jan.length; i++) {
    h ^= jan.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * 桁感のある「それっぽい」円価格。
 * 80〜980 円帯を中心に、端数は 0/8/9 寄り。
 */
export function plausiblePrice(jan: string): number {
  const h = hashJan(jan);
  const band = h % 5;
  const bases = [98, 128, 158, 198, 248, 298, 398, 498, 698, 898];
  let price = bases[h % bases.length]!;
  if (band === 0) price = 80 + (h % 20);
  if (band === 4) price = 500 + (h % 50) * 10;
  // 端数をそれっぽく
  const tip = h % 3;
  if (tip === 1 && price >= 100) price = Math.floor(price / 10) * 10 - 2;
  if (tip === 2 && price >= 100) price = Math.floor(price / 10) * 10 - 1;
  return Math.max(50, Math.min(1980, price));
}

export function arbitraryPrice(jan: string): number {
  return 100 + (hashJan(jan) % 9) * 10;
}

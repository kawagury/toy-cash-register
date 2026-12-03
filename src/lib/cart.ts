import type { Product } from "./master";

export interface CartLine {
  jan: string;
  name: string;
  unitPrice: number;
  qty: number;
  provisional: boolean;
}

export interface CartState {
  lines: CartLine[];
}

export function emptyCart(): CartState {
  return { lines: [] };
}

export function addProduct(cart: CartState, product: Product): CartState {
  const lines = cart.lines.map((l) => ({ ...l }));
  const existing = lines.find((l) => l.jan === product.jan);
  if (existing) {
    existing.qty += 1;
    existing.name = product.name;
    existing.unitPrice = product.price;
    existing.provisional = product.provisional;
  } else {
    lines.unshift({
      jan: product.jan,
      name: product.name,
      unitPrice: product.price,
      qty: 1,
      provisional: product.provisional,
    });
  }
  return { lines };
}

export function updateLineProduct(
  cart: CartState,
  product: Product,
): CartState {
  const lines = cart.lines.map((l) => {
    if (l.jan !== product.jan) return l;
    return {
      ...l,
      name: product.name,
      unitPrice: product.price,
      provisional: product.provisional,
    };
  });
  return { lines };
}

/** 直前1点取消（同 JAN の qty を1減らす。なければ最新行を削る） */
export function undoLast(cart: CartState): CartState {
  if (cart.lines.length === 0) return cart;
  const lines = cart.lines.map((l) => ({ ...l }));
  const first = lines[0]!;
  if (first.qty > 1) {
    first.qty -= 1;
  } else {
    lines.shift();
  }
  return { lines };
}

/** 指定 JAN の行を1点減らす（qty が1なら行ごと削除） */
export function removeLineQty(cart: CartState, jan: string): CartState {
  const lines = cart.lines.map((l) => ({ ...l }));
  const idx = lines.findIndex((l) => l.jan === jan);
  if (idx < 0) return cart;
  const line = lines[idx]!;
  if (line.qty > 1) {
    line.qty -= 1;
  } else {
    lines.splice(idx, 1);
  }
  return { lines };
}

export function clearCart(): CartState {
  return emptyCart();
}

export function cartTotals(cart: CartState): {
  itemCount: number;
  total: number;
} {
  let itemCount = 0;
  let total = 0;
  for (const l of cart.lines) {
    itemCount += l.qty;
    total += l.unitPrice * l.qty;
  }
  return { itemCount, total };
}

export function formatYen(n: number): string {
  return `${n.toLocaleString("ja-JP")}円`;
}

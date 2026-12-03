/** スキャナフォーカスを奪わない独自ハイライト枠ナビ */

export type NavDir = "up" | "down" | "left" | "right";

/**
 * 操作可能な UI を自動収集するセレクタ。
 * 新規ボタンはここに含まれる限り data-nav を付け忘れてもナビ対象になる。
 * 除外したい要素だけ data-nav-skip を付ける。
 */
const NAV_TARGET_SELECTOR = [
  "button",
  "a.btn",
  'input[type="button"]',
  'input[type="submit"]',
  'input[type="checkbox"]',
  "label.check",
  "[data-nav]",
].join(", ");

export function padKeyToDir(
  key: "ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight",
): NavDir {
  switch (key) {
    case "ArrowUp":
      return "up";
    case "ArrowDown":
      return "down";
    case "ArrowLeft":
      return "left";
    case "ArrowRight":
      return "right";
  }
}

function isElementVisible(el: HTMLElement): boolean {
  if (el.hidden) return false;
  if (el.getAttribute("aria-hidden") === "true") return false;
  const style = window.getComputedStyle(el);
  if (style.display === "none" || style.visibility === "hidden") return false;
  if (Number(style.opacity) === 0) return false;
  if (style.pointerEvents === "none") return false;
  const r = el.getBoundingClientRect();
  return r.width > 2 && r.height > 2;
}

function isOperable(el: HTMLElement): boolean {
  if (el.hasAttribute("disabled") || el.getAttribute("aria-disabled") === "true") {
    return false;
  }
  if (el instanceof HTMLInputElement && el.disabled) return false;
  if (el instanceof HTMLButtonElement && el.disabled) return false;
  if (el.matches("label.check")) {
    const cb = el.querySelector('input[type="checkbox"]');
    if (cb instanceof HTMLInputElement && cb.disabled) return false;
  }
  return true;
}

function shouldSkip(el: HTMLElement): boolean {
  if (el.hasAttribute("data-nav-skip")) return true;
  if (el.closest("[data-nav-skip]")) return true;
  // スキャナ用隠し入力はナビしない
  if (el.id === "scan-input" || el.classList.contains("scan-input")) return true;
  return false;
}

/**
 * checkbox を包む label.check がある場合は、小さな input ではなく label を対象にする。
 * 二重登録を避けるため、label 配下の checkbox は除外する。
 */
function preferLabelOverCheckbox(el: HTMLElement): HTMLElement | null {
  if (el instanceof HTMLInputElement && el.type === "checkbox") {
    const label = el.closest("label.check");
    if (label instanceof HTMLElement) return null;
  }
  return el;
}

/**
 * 表示中のオーバーレイがあればその中だけを対象にする。
 * （背面の中断／フッターへハイライトが逃げないようにする）
 * 入場アニメで opacity が 0 の瞬間があるため、スコープ判定では opacity を見ない。
 */
function resolveNavScope(root: ParentNode): ParentNode {
  const host = root instanceof Element ? root : document;
  const overlays = Array.from(host.querySelectorAll<HTMLElement>(".overlay")).filter(
    (el) => {
      if (el.hidden) return false;
      const style = window.getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden") return false;
      const r = el.getBoundingClientRect();
      return r.width > 2 && r.height > 2;
    },
  );
  if (overlays.length === 0) return root;
  return overlays[overlays.length - 1]!;
}

/** 画面上でナビ可能な要素を収集（表示中かつ操作可能のみ） */
export function collectNavTargets(root: ParentNode): HTMLElement[] {
  const scope = resolveNavScope(root);
  const seen = new Set<HTMLElement>();
  const out: HTMLElement[] = [];
  for (const raw of scope.querySelectorAll<HTMLElement>(NAV_TARGET_SELECTOR)) {
    if (shouldSkip(raw)) continue;
    const el = preferLabelOverCheckbox(raw);
    if (!el || seen.has(el)) continue;
    // data-nav 付きは disabled でも枠候補に残す（空カートのお会計など）
    const keepDisabled = el.hasAttribute("data-nav");
    if ((!isOperable(el) && !keepDisabled) || !isElementVisible(el)) continue;
    seen.add(el);
    out.push(el);
  }
  return out;
}

function centerOf(el: HTMLElement): { x: number; y: number } {
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}

/**
 * 幾何的に近い要素へ移動。候補が無ければリスト順でラップ。
 */
export function moveNavIndex(
  targets: HTMLElement[],
  current: number,
  dir: NavDir,
): number {
  if (targets.length === 0) return 0;
  if (targets.length === 1) return 0;
  const from = Math.max(0, Math.min(current, targets.length - 1));
  const origin = centerOf(targets[from]!);
  let best = -1;
  let bestScore = Infinity;

  for (let i = 0; i < targets.length; i++) {
    if (i === from) continue;
    const c = centerOf(targets[i]!);
    const dx = c.x - origin.x;
    const dy = c.y - origin.y;
    const eps = 4;
    if (dir === "left" && dx >= -eps) continue;
    if (dir === "right" && dx <= eps) continue;
    if (dir === "up" && dy >= -eps) continue;
    if (dir === "down" && dy <= eps) continue;

    const primary = dir === "left" || dir === "right" ? Math.abs(dx) : Math.abs(dy);
    const secondary = dir === "left" || dir === "right" ? Math.abs(dy) : Math.abs(dx);
    const score = primary + secondary * 2.5;
    if (score < bestScore) {
      bestScore = score;
      best = i;
    }
  }

  if (best >= 0) return best;
  if (dir === "right" || dir === "down") {
    return (from + 1) % targets.length;
  }
  return (from - 1 + targets.length) % targets.length;
}

export function clearNavHighlight(root: ParentNode): void {
  root.querySelectorAll(".nav-highlight, .nav-activate").forEach((el) => {
    el.classList.remove("nav-highlight", "nav-activate");
  });
}

export function applyNavHighlightClass(
  targets: HTMLElement[],
  index: number,
): void {
  for (const el of targets) {
    el.classList.remove("nav-highlight", "nav-activate");
  }
  if (targets.length === 0) return;
  const i = ((index % targets.length) + targets.length) % targets.length;
  const el = targets[i]!;
  el.classList.add("nav-highlight");
  try {
    el.scrollIntoView({ block: "nearest", inline: "nearest" });
  } catch {
    /* ignore */
  }
}

/** Enter 押下時の一瞬強調（DOM フォーカスは移さない） */
export function flashNavActivate(el: HTMLElement): void {
  el.classList.add("nav-activate");
  window.setTimeout(() => {
    el.classList.remove("nav-activate");
  }, 200);
}

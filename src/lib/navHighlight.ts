/** スキャナフォーカスを奪わない独自ハイライト枠ナビ */

export type NavDir = "up" | "down" | "left" | "right";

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

/** 画面上でナビ可能な要素（data-nav）を収集 */
export function collectNavTargets(root: ParentNode): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>("[data-nav]")).filter(
    (el) => {
      if (el.hasAttribute("disabled") || el.getAttribute("aria-disabled") === "true") {
        return false;
      }
      const r = el.getBoundingClientRect();
      return r.width > 2 && r.height > 2;
    },
  );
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

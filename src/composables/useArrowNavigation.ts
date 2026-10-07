import { useEventListener } from "@vueuse/core";
import type { Ref } from "vue";

// Arrow key → the direction it moves in, as [x, y]
const DIRECTIONS: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

const center = (r: DOMRect) => [r.left + r.width / 2, r.top + r.height / 2] as const;

/**
 * Moves the focus between items with the arrow keys, by where they are on the
 * screen (the masonry has no rows, so the next item in the list isn't
 * always the one below).
 *
 * 1. Only when an item itself has the focus (not a menu or field inside it),
 *    so arrows still work in menus, pickers and editors.
 * 2. Look at the items whose center lies in that direction.
 * 3. Pick the nearest, where being off to the side counts double, so Down
 *    stays in the same column, and Right goes to the next column at about
 *    the same height.
 * 4. Focus it (the browser scrolls it into view). Nothing there: the key does
 *    what it normally does.
 *
 * Example: in 4 columns, Right on a card in column 1 focuses the card in
 * column 2 whose middle is closest in height.
 *
 * @param {Readonly<Ref<HTMLElement | null>>} container The element the items are in
 * @param {string} selector The focusable items (e.g. "[data-knot-link]")
 */
export function useArrowNavigation(container: Readonly<Ref<HTMLElement | null>>, selector: string) {
  useEventListener(container, "keydown", (e: KeyboardEvent) => {
    const dir = DIRECTIONS[e.key];
    const from = e.target as HTMLElement;
    if (!dir || e.altKey || e.ctrlKey || e.metaKey || !from.matches(selector)) return;
    const [x, y] = center(from.getBoundingClientRect());
    let best: HTMLElement | null = null;
    let bestScore = Infinity;
    for (const el of container.value?.querySelectorAll<HTMLElement>(selector) ?? []) {
      const [cx, cy] = center(el.getBoundingClientRect());
      const along = (cx - x) * dir[0] + (cy - y) * dir[1];
      const aside = Math.abs((cx - x) * dir[1] + (cy - y) * dir[0]);
      if (along <= 1) continue;
      const score = along + 2 * aside;
      if (score < bestScore) [best, bestScore] = [el, score];
    }
    if (!best) return;
    e.preventDefault();
    best.focus();
  });
}

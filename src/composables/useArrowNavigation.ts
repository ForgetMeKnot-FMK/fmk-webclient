import { useEventListener } from "@vueuse/core";
import type { Ref } from "vue";

const DIRECTIONS: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

const center = (r: DOMRect) => [r.left + r.width / 2, r.top + r.height / 2] as const;

/**
 * Uses keyboard arrow navigation to move focus across knot cards.
 *
 * How the next/previous card is picked:
 * 1. Look at the items whose center lies in the given direction.
 * 2. Pick the nearest item among them.
 * 4. Focus it, and bring the browser scroll it into view.
 * 5. In case nothing is in the given direction, we let the event go.
 *
 * Example:
 *
 * If we have 4 columns, pressing "Right" on a card in column 1
 * will move focus to the card in column 2, whose middle is closest
 * to the card currently in focus.
 *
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

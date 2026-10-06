import { onScopeDispose, ref, watch } from "vue";

const DELETE_MS = 30; // per character, backspacing (on average)
const TYPE_MS = 55; // per character, typing (on average)
const MAX_MS = 700; // per phase: long changes speed up instead of dragging on

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const between = (min: number, max: number) => min + Math.random() * (max - min);

/**
 * Random gaps between keystrokes, like a person typing: uneven, and longer after
 * a space or punctuation. Backspacing (`steady`) is more even, like a held key.
 * When the total is over MAX_MS, all gaps shrink to fit.
 *
 * @param {string[]} chars The characters to type or delete
 * @param {number} base The average gap, in ms
 * @param {boolean} [steady=false] Even gaps (backspacing)
 * @returns {number[]} One gap per character, in ms
 */
function keystrokeDelays(chars: string[], base: number, steady = false) {
  const delays = chars.map((_, i) => {
    const jitter = steady ? between(0.7, 1.3) : between(0.4, 1.8);
    const wordGap = !steady && i > 0 && /[\s\p{P}]/u.test(chars[i - 1]!) ? 1.6 : 1;
    return base * jitter * wordGap;
  });
  const total = delays.reduce((a, b) => a + b, 0);
  const scale = total > MAX_MS ? MAX_MS / total : 1;
  return delays.map((d) => d * scale);
}

/**
 * Shows a text as if it were typed: when `source` changes, only the part that
 * differs is backspaced and typed again.
 *
 * 1. Find the start and the end that the old and new text share. They stay.
 * 2. Backspace the old middle, one character at a time.
 * 3. Type the new middle, one character at a time.
 * 4. A newer change stops the running one. With reduced motion, the new text
 *    shows at once.
 *
 * Render it as `before`, then a caret while `typing`, then `after`.
 *
 * Example: "Groceries" to "Grocery list" deletes "ies", then types "y list".
 *
 * @param {() => string} source The text to show
 * @returns {{ before: Ref<string>, after: Ref<string>, typing: Ref<boolean> }} The text on
 *   each side of the caret, and whether it is typing
 */
export function useTypewriter(source: () => string) {
  const before = ref(source());
  const after = ref("");
  const typing = ref(false);
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  let run = 0; // a newer change cancels the running animation

  watch(source, async (target) => {
    const id = ++run;
    if (reducedMotion.matches) {
      [before.value, after.value, typing.value] = [target, "", false];
      return;
    }
    // Code points, so emoji and the like aren't split
    const from = Array.from(before.value + after.value);
    const to = Array.from(target);
    let p = 0;
    while (p < from.length && p < to.length && from[p] === to[p]) p++;
    let s = 0;
    while (s < from.length - p && s < to.length - p && from.at(-1 - s) === to.at(-1 - s)) s++;

    const prefix = from.slice(0, p).join("");
    const removed = from.slice(p, from.length - s);
    const added = to.slice(p, to.length - s);
    before.value = prefix + removed.join("");
    after.value = from.slice(from.length - s).join("");
    typing.value = true;

    // Backspaced from the end of the removed part, so its delays run in reverse
    const deleteDelays = keystrokeDelays(removed, DELETE_MS, true);
    for (let i = removed.length - 1; i >= 0; i--) {
      await sleep(deleteDelays[i]!);
      if (id !== run) return;
      before.value = prefix + removed.slice(0, i).join("");
    }
    const typeDelays = keystrokeDelays(added, TYPE_MS);
    for (let i = 1; i <= added.length; i++) {
      await sleep(typeDelays[i - 1]!);
      if (id !== run) return;
      before.value = prefix + added.slice(0, i).join("");
    }
    [before.value, after.value, typing.value] = [target, "", false];
  });

  onScopeDispose(() => run++);

  return { before, after, typing };
}

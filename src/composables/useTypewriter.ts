import { onScopeDispose, ref, watch, type Ref } from "vue";

/* Backspace interval */
const DELETE_MS = 30;
/* Character addition (typing) interval */
const TYPE_MS = 55;
/* For long changes, a max interval */
const MAX_MS = 700;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const between = (min: number, max: number) => min + Math.random() * (max - min);

/**
 * Adds random gaps between keystroke renders, to simulate natural typing.
 *
 * Notes:
 * + Longer delay after punctuations and spaces
 * + Backspaces are evenly delayed
 * + If the total delay is over `MAX_MS`, the delays are reduced to fit
 *
 * @param {string[]} chars The characters to type or delete
 * @param {number} base The average gap, in ms
 * @param {boolean} [steady=false] Even gaps (e.g. for backspaces)
 * @returns {number[]} One gap per character, in ms
 */
function keystrokeDelays(chars: string[], base: number, steady: boolean = false): number[] {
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
 * The typewriter text effect.
 *
 * It only renders the typewriter effect on the changed part of the `source`.
 *
 * Steps:
 * 1. Find the matching prefix and suffix of the old and new string.
 *    These parts are left alone. The remaining part is the "middle".
 * 2. The old middle part is "backspaced" out.
 * 3. The new middle part is "typed" in.
 * 4. If there is a newer change, the running change is stopped.
 *    In case "reduced motion" is preferred, the new change shows up immediately.
 *
 * Example:
 *
 * If we have the old string "Groceries" renamed to "Grocery list",
 * It will delete the "ies", then types in "y list" in its place.
 *
 * @param {() => string} source The text to show
 * @returns {{ before: Ref<string>, after: Ref<string>, typing: Ref<boolean> }} The text on
 *   each side of the caret, and whether it is typing
 */
export function useTypewriter(source: () => string): {
  before: Ref<string>;
  after: Ref<string>;
  typing: Ref<boolean>;
} {
  const before = ref(source());
  const after = ref("");
  const typing = ref(false);
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

  /* Any newer change will cancel the running animation */
  let run = 0;

  watch(source, async (target) => {
    const id = ++run;
    if (reducedMotion.matches) {
      [before.value, after.value, typing.value] = [target, "", false];
      return;
    }
    /* We identify code points to not end up splitting emojis */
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

    /* Run backspaces from the end of the old middle part */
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

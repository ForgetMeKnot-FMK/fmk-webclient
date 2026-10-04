import { onScopeDispose, ref, watch } from "vue";

const DELETE_MS = 30; // per character, backspacing (on average)
const TYPE_MS = 55; // per character, typing (on average)
const MAX_MS = 700; // per phase: long changes speed up instead of dragging on

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const between = (min: number, max: number) => min + Math.random() * (max - min);

// Random gaps between keystrokes, like a person typing: uneven, and a little longer after
// a space or punctuation (between words). Backspacing is steadier (`steady`): it's mostly key repeat.
// Scaled down to fit MAX_MS when the change is long.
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

// Shows `source` as if typed: when it changes, only the part that differs is backspaced
// and retyped (the common start and end stay put), with the caret where the edit happens.
// Render as `before` + caret (while `typing`) + `after`.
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

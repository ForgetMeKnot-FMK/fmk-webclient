import { useEventListener } from "@vueuse/core";
import type { Ref } from "vue";

// Long press, like Keep: holding a card selects it, and moving on from there drags it instead
// (which ends the selection, see KnotIndexView). One behavior on every device; each press adapts
// to its input, not to the screen size (a tablet is touch, a laptop's touchscreen is touch too):
//   mouse:       press and hold the main button; a native drag needs movement anyway, so it's
//                allowed right away
//   touch / pen: hold (with a short buzz); dragging only becomes possible at that moment
//                (`dragOptions`), so a hold always selects first. The browser's own long-press
//                link menu is suppressed

export const LONG_PRESS_MS = 350;
const CLICK_AFTER_MS = 500; // the click that may follow the release belongs to the long press
const VIBRATE_MS = 15; // a light tick (Android; iOS has no Vibration API)

// How far the pointer may drift while held, by input: fingers jitter more than a mouse
const tolerance = (pointerType: string) => (pointerType === "mouse" ? 5 : 8);

// Sortable options matching the long press. Touch only (Sortable tells by the event type):
// the drag delay is the hold itself; jitter during the hold neither cancels the drag nor starts one
export const dragOptions = {
  delay: LONG_PRESS_MS,
  delayOnTouchOnly: true,
  touchStartThreshold: tolerance("touch"),
  fallbackTolerance: tolerance("touch"),
};

/**
 * Calls `onLongPress` when the element is held, with a mouse, a finger or a pen.
 *
 * 1. A press starts a 350ms timer (main mouse button, or any touch or pen).
 * 2. Moving more than a few pixels cancels it, as does releasing early or a
 *    native drag starting.
 * 3. When it fires, touch and pen also buzz (Vibration API).
 * 4. On touch, the browser's own long-press menu (for links) is blocked.
 *
 * Check `justLongPressed()` in a click handler: the click that ends a long press
 * should not also open the card.
 *
 * @param {Readonly<Ref<HTMLElement | null>>} target The element to hold
 * @param {() => void} onLongPress Called when the hold is long enough
 * @returns {{ justLongPressed: () => boolean }} Whether a long press ended in the last 500ms
 */
export function useLongPress(target: Readonly<Ref<HTMLElement | null>>, onLongPress: () => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let press: { id: number; type: string; x: number; y: number } | null = null;
  let fired = false;
  let endedAt = 0;
  let lastType = "";

  const cancel = () => {
    clearTimeout(timer);
    press = null;
  };

  useEventListener(target, "pointerdown", (e: PointerEvent) => {
    lastType = e.pointerType;
    if (!e.isPrimary || (e.pointerType === "mouse" && e.button !== 0)) return;
    cancel();
    fired = false;
    press = { id: e.pointerId, type: e.pointerType, x: e.clientX, y: e.clientY };
    timer = setTimeout(() => {
      fired = true;
      if (lastType !== "mouse" && "vibrate" in navigator) navigator.vibrate(VIBRATE_MS);
      onLongPress();
    }, LONG_PRESS_MS);
  });

  // On the window: a mouse isn't captured to the card, its button may be released elsewhere
  useEventListener(window, "pointermove", (e: PointerEvent) => {
    if (!press || fired || e.pointerId !== press.id) return;
    if (Math.hypot(e.clientX - press.x, e.clientY - press.y) > tolerance(press.type)) cancel();
  });
  const end = (e: PointerEvent) => {
    if (!press || e.pointerId !== press.id) return;
    if (fired) endedAt = Date.now();
    cancel();
  };
  useEventListener(window, "pointerup", end);
  useEventListener(window, "pointercancel", end); // e.g. the browser took over to scroll
  useEventListener(window, "dragstart", cancel); // a native drag took over before the hold

  // Holding a link opens the browser's link menu (open in new tab, copy link...) on Android:
  // holding is for selecting here. (iOS's callout is off via -webkit-touch-callout: none)
  useEventListener(target, "contextmenu", (e) => lastType !== "mouse" && e.preventDefault());

  // By time, not a flag: a drag that follows swallows the click, and a flag would then
  // eat the next real tap
  const justLongPressed = () => Date.now() - endedAt < CLICK_AFTER_MS;

  return { justLongPressed };
}

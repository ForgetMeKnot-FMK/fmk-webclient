import { useEventListener } from "@vueuse/core";
import type { Ref } from "vue";

/**
 **************************************************************************************************
 ************************************* Knot Card Long Presses *************************************
 **************************************************************************************************
 *
 * Long presses on knot cards will work similarly on touch-input and mouse-input devices, albeit
 * with some minor differences.
 *
 * Mouse:   Pressing and holding the card will select it. Native dragging is immediately doable.
 *
 * Touch:   Pressing and holding will select the card with a short feedback buzz.
 *          Dragging is only possible in this moment. If the user lets go after the buzz, we will
 *          still remain in selection mode, but dragging cannot be done unless the user goes out
 *          of selection mode.
 */
export const LONG_PRESS_MS = 350;

/**
 * Any click that comes after a long-press release,
 * is part of the long press and not a separate click.
 *
 * This duration defines the allowed window for that click to happen without
 * it being counted as a separate click.
 */
const CLICK_AFTER_MS = 500;

/* Short feedback buzz (on Android only, iOS does not have the Vibration API) */
const VIBRATE_MS = 15;

/**
 * How far to allow the pointer to drift while holding a card.
 *
 * Higher value is for touch, as its jitter is higher than that of a mouse.
 *
 * @param {string} pointerType Type of pointer being used
 * @returns {number} The tolerance value
 */
const tolerance = (pointerType: string): number => (pointerType === "mouse" ? 5 : 8);

/**
 * Long-press options for Sortable (`vue-draggable-plus`)
 */
export const dragOptions = {
  delay: LONG_PRESS_MS,
  delayOnTouchOnly: true,
  touchStartThreshold: tolerance("touch"),
  fallbackTolerance: tolerance("touch"),
};

/**
 * Calls the long-press event handler (`onLongPress`) when the element is held.
 *
 * Notes:
 * 1. A press (and hold) starts a 350ms timer (any kind of input).
 * 2. Moving more than a few pixels while holding will cancel the long-press,
 *    as does releasing early or a native drag start (e.g. dragging with a mouse).
 * 3. When the 350ms timer elapses and we are still in long-press mode,
 *    a short feedback buzz occurs using the Vibration API if it's present.
 *
 * @param {Readonly<Ref<HTMLElement | null>>} target The DOM element to hold
 * @param {() => void} onLongPress Called when the hold is long enough
 * @returns {{ justLongPressed: () => boolean }} Whether a long press ended in the last 500ms
 */
export function useLongPress(
  target: Readonly<Ref<HTMLElement | null>>,
  onLongPress: () => void,
): { justLongPressed: () => boolean } {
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

  /**
   * The input is not captured in the card, but the window.
   *
   * Since the event can be caught by some other element, we use the `tolerance` to
   * check if we can allow the input event to go through. Otherwise the timer would
   * keep running if the pointer leaves the card while it's being held, resulting
   * in the events being fired on other elements.
   */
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
  /**
   * The browser's scroll or zoom can interfere with the event listeners,
   * so we treat these events as a release.
   */
  useEventListener(window, "pointercancel", end);
  /* Native drag event started before the long-press hold */
  useEventListener(window, "dragstart", cancel);

  /* Prevent long-pressing the card opening the browser's context menu */
  useEventListener(target, "contextmenu", (e) => lastType !== "mouse" && e.preventDefault());

  /**
   * Whether we are in the allowed window after a long-press, where a click event
   * will not count as a separate click.
   */
  const justLongPressed = () => Date.now() - endedAt < CLICK_AFTER_MS;

  return { justLongPressed };
}

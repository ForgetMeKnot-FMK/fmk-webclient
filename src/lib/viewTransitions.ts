import { nextTick } from "vue";
import type { RouteLocationNormalized, Router } from "vue-router";

// For CSS: html[data-vt="open" | "close" | "page"]
const direction = (to: RouteLocationNormalized, from: RouteLocationNormalized) =>
  to.name === "editor" ? "open" : from.name === "editor" ? "close" : "page";

/**
 * Runs every page change inside a View Transition. Elements with the same
 * `view-transition-name` on both pages (a knot's card and the editor) morph
 * into each other.
 *
 * 1. Before the new page resolves, start a transition, and mark its direction
 *    on `<html data-vt>`: "open" (to the editor), "close" (from it) or "page".
 * 2. The browser keeps the old page on screen until the new one has rendered
 *    (after `afterEach` and a tick).
 * 3. The mark is removed when the transition ends, unless a newer one started.
 *
 * Skipped without browser support, with reduced motion, and when only the
 * params change (/editor to /editor/:id after a first save).
 *
 * @param {Router} router The app's router
 */
export function installViewTransitions(router: Router) {
  let finish: (() => void) | null = null;
  let current = 0;

  router.beforeResolve((to, from) => {
    if (!document.startViewTransition) return;
    // Same route, new params (e.g. /editor → /editor/:id after a first save): nothing to morph
    if (to.matched[0] && to.matched[0] === from.matched[0]) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const root = document.documentElement;
    const id = ++current;
    root.dataset.vt = direction(to, from);
    return new Promise<void>((resolve) => {
      const vt = document.startViewTransition(
        () =>
          new Promise<void>((done) => {
            finish = done; // released once the new page has rendered
            resolve();
          }),
      );
      // A newer transition may have replaced the direction already
      vt.finished.finally(() => id === current && delete root.dataset.vt);
    });
  });

  router.afterEach(async () => {
    await nextTick();
    finish?.();
    finish = null;
  });
}

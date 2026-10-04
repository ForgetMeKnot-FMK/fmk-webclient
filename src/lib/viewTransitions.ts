import { nextTick } from "vue";
import type { RouteLocationNormalized, Router } from "vue-router";

// For CSS: html[data-vt="open" | "close" | "page"]
const direction = (to: RouteLocationNormalized, from: RouteLocationNormalized) =>
  to.name === "editor" ? "open" : from.name === "editor" ? "close" : "page";

// Wrap every navigation in a View Transition. Elements sharing a
// `view-transition-name` on both pages (knot card ↔ editor) morph into each other.
// Browsers without support (or with reduced motion) just navigate normally.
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

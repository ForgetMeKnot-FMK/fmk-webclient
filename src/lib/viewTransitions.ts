import { nextTick } from "vue";
import type { Router } from "vue-router";

// Wrap every navigation in a View Transition. Elements sharing a
// `view-transition-name` on both pages (knot card ↔ editor) morph into each other.
// Browsers without support (or with reduced motion) just navigate normally.
export function installViewTransitions(router: Router) {
  let finish: (() => void) | null = null;

  router.beforeResolve((to, from) => {
    if (!document.startViewTransition) return;
    // Same route, new params (e.g. /editor → /editor/:id after a first save): nothing to morph
    if (to.matched[0] && to.matched[0] === from.matched[0]) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    return new Promise<void>((resolve) => {
      document.startViewTransition(
        () =>
          new Promise<void>((done) => {
            finish = done; // released once the new page has rendered
            resolve();
          }),
      );
    });
  });

  router.afterEach(async () => {
    await nextTick();
    finish?.();
    finish = null;
  });
}

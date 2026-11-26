import { nextTick } from "vue";
import type { RouteLocationNormalized, Router } from "vue-router";

/**
 * View transition direction, for CSS: `html[data-vt="open" | "close" | "page"]
 */
const direction = (to: RouteLocationNormalized, from: RouteLocationNormalized) =>
  to.name === "editor" ? "open" : from.name === "editor" ? "close" : "page";

/**
 * Sets up view transitions (runs every page inside a View Transition).
 *
 * If two elements with the same `view-transition-name` on two pages exist,
 * and one page changes to another, then the element in the first page will
 * "morph" into the element in the second page.
 *
 * An example of this is the knot card and the same knot being opened in the editor.
 * The elements of the card, for example the title, will morph into the title of
 * the editor.
 *
 * Steps:
 * 1. Before new pages are resolved, we start a transition, and mark its direction
 *    on `<html data-vt>` with one of the following:
 *    + "open" (to the editor)
 *    + "close" (from the editor)
 *    + "page".
 * 2. The browser keeps the old page on screen until the new one has has been rendered
 *    (after `afterEach` and a display refresh).
 * 3. The mark is removed when the transition ends, unless a newer one has started.
 *
 * We skip this and add reduced motion if the browser does not support the feature.
 * We also skip it when only the path params change (e.g. `/editor` to `/editor/:id`
 * after the knot is first saved).
 *
 * @param {Router} router The app's router
 */
export function installViewTransitions(router: Router) {
  let finish: (() => void) | null = null;
  let current = 0;

  router.beforeResolve((to, from) => {
    if (!document.startViewTransition) return;

    /* Skip on path param changes (e.g. first save of a knot) */
    if (to.matched[0] && to.matched[0] === from.matched[0]) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const root = document.documentElement;
    const id = ++current;
    root.dataset.vt = direction(to, from);
    return new Promise<void>((resolve) => {
      const vt = document.startViewTransition(
        () =>
          new Promise<void>((done) => {
            /* The new page has been rendered */
            finish = done;
            resolve();
          }),
      );
      /* A fresh transition may have replaced the direction already */
      vt.finished.finally(() => id === current && delete root.dataset.vt);
    });
  });

  router.afterEach(async () => {
    await nextTick();
    finish?.();
    finish = null;
  });
}

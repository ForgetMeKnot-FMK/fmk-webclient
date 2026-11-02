import { installViewTransitions } from "@/lib/viewTransitions";
import { createRouter, createWebHistory } from "vue-router";

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes: [
    { path: "/", redirect: "/home" },
    { path: "/home", name: "home", component: () => import("@/pages/HomeView.vue") },
    {
      path: "/login",
      name: "login",
      component: () => import("@/pages/LoginView.vue"),
      meta: { guestOnly: true },
    },
    {
      path: "/register",
      name: "register",
      component: () => import("@/pages/RegisterView.vue"),
      meta: { guestOnly: true },
    },
    {
      path: "/knots",
      name: "knots",
      component: () => import("@/pages/KnotIndexView.vue"),
      meta: { requiresAuth: true },
    },
    {
      path: "/settings",
      name: "settings",
      component: () => import("@/pages/SettingsView.vue"),
      meta: { requiresAuth: true },
    },
    {
      // PWA Share menu routes: Edit or Quick save (more in src/sw.ts)
      path: "/share",
      name: "share",
      component: () => import("@/pages/ShareView.vue"),
      meta: { requiresAuth: true },
    },
    {
      path: "/editor/:id?",
      name: "editor",
      component: () => import("@/pages/EditorView.vue"),
      meta: { requiresAuth: true },
    },
    // 404
    {
      path: "/:path(.*)*",
      name: "not-found",
      component: () => import("@/pages/NotFoundView.vue"),
    },
  ],
});

import { useSessionStore } from "@/stores/session";

installViewTransitions(router); // after createRouter(...) is called

/**
 * After createRouter(...) is called, these redirects are registered for guests and users:
 *
 * 1. For guests: pages that need auth go to /login
 * 2. For users: /login and /register redirects to a specified page or `/knots`
 */
router.beforeEach((to) => {
  const loggedIn = useSessionStore().isLoggedIn;
  if (to.meta.requiresAuth && !loggedIn) {
    return { path: "/login", query: { redirect: to.fullPath } };
  }
  if (to.meta.guestOnly && loggedIn) {
    return typeof to.query.redirect === "string" ? to.query.redirect : "/knots";
  }
});

export default router;

import { createRouter, createWebHistory } from "vue-router";
// router/index.ts
import { installViewTransitions } from "@/lib/viewTransitions";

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
      // A share from another app (the share menu): Edit or Quick save (see src/sw.ts)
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
    // Any other address
    {
      path: "/:path(.*)*",
      name: "not-found",
      component: () => import("@/pages/NotFoundView.vue"),
    },
  ],
});

import { useSessionStore } from "@/stores/session";

installViewTransitions(router); // after createRouter(...)

// after createRouter(...):
// Logged out: pages that need a login go to it. Logged in: the guest pages (login, register)
// go on to where the login would have gone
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

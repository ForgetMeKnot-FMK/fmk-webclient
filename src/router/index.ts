import { createRouter, createWebHistory } from "vue-router";
// router/index.ts
import { installViewTransitions } from "@/lib/viewTransitions";

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes: [
    { path: "/", redirect: "/home" },
    { path: "/home", name: "home", component: () => import("@/pages/HomeView.vue") },
    { path: "/editor", name: "editor", component: () => import("@/pages/EditorView.vue") },
    { path: "/login", name: "login", component: () => import("@/pages/LoginView.vue") },
    { path: "/register", name: "register", component: () => import("@/pages/RegisterView.vue") },
    {
      path: "/editor",
      name: "editor",
      component: () => import("@/pages/EditorView.vue"),
      meta: { requiresAuth: true },
    },
    {
      path: "/knots",
      name: "knots",
      component: () => import("@/pages/KnotIndexView.vue"),
      meta: { requiresAuth: true },
    },
    {
      path: "/editor/:id?",
      name: "editor",
      component: () => import("@/pages/EditorView.vue"),
      meta: { requiresAuth: true },
    },
  ],
});

import { useSessionStore } from "@/stores/session";

installViewTransitions(router); // after createRouter(...)

// after createRouter(...):
router.beforeEach((to) => {
  if (to.meta.requiresAuth && !useSessionStore().isLoggedIn) {
    return { path: "/login", query: { redirect: to.fullPath } };
  }
});

export default router;

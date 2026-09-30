import { createRouter, createWebHistory } from "vue-router";

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes: [
    { path: "/", redirect: "/home" },
    { path: "/home", name: "home", component: () => import("@/pages/HomeView.vue") },
    { path: "/editor", name: "editor", component: () => import("@/pages/EditorView.vue") },
    { path: "/login", name: "login", component: () => import("@/pages/LoginView.vue") },
    { path: "/register", name: "register", component: () => import("@/pages/RegisterView.vue") },
  ],
});

export default router;

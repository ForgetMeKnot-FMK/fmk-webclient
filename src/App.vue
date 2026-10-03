<script setup lang="ts">
import ThemePicker from "@/components/ThemePicker.vue";
import { useSessionStore } from "@/stores/session";
import { computed } from "vue";
import { useRouter } from "vue-router";
import { useKnotsStore } from "./stores/knots";

const homeRoute: string = "/home";

const session = useSessionStore();
const router = useRouter();

// Recomputed on login/logout
const links = computed(() =>
  session.isLoggedIn
    ? [
        { to: "/knots", label: "Knots" },
        { to: "/editor", label: "Editor" },
      ]
    : [
        { to: "/login", label: "Login" },
        { to: "/register", label: "Register" },
      ],
);
function logout() {
  session.logout(); // clears the session cookie and master key
  // App.vue logout(): drop decrypted data from memory
  useKnotsStore().clear();
  router.push("/login");
}
</script>

<template>
  <div class="h-screen flex flex-col">
    <div class="navbar bg-base-200">
      <div class="flex-1">
        <RouterLink :to="homeRoute">
          <span class="text-lg font-semibold px-2">ForgetMeKnot</span>
        </RouterLink>
      </div>
      <div class="flex-none flex items-center gap-2">
        <nav class="flex gap-1">
          <RouterLink
            v-for="l in links"
            :key="l.to"
            :to="l.to"
            class="btn btn-ghost btn-sm"
            exact-active-class="btn-disabled"
          >
            {{ l.label }}
          </RouterLink>
          <button v-if="session.isLoggedIn" class="btn btn-ghost btn-sm" @click="logout">
            Logout
          </button>
        </nav>
        <ThemePicker />
      </div>
    </div>
    <main class="flex-1 min-h-0">
      <RouterView />
    </main>
  </div>
</template>

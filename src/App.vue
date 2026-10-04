<script setup lang="ts">
import ThemePicker from "@/components/ThemePicker.vue";
import { Icon } from "@iconify/vue";
import { useFullscreen, useTimeoutFn } from "@vueuse/core";
import { useSessionStore } from "@/stores/session";
import { computed, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { useKnotsStore } from "./stores/knots";
import { useSyncStore } from "./stores/sync";
import { useUserAttributesStore } from "./stores/userAttributes";

const homeRoute: string = "/home";

const session = useSessionStore();
const router = useRouter();
const route = useRoute();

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
// Not offered where unsupported (e.g. Safari on iPhone)
const { isFullscreen, isSupported: canFullscreen, toggle: toggleFullscreen } = useFullscreen();

// The logo always reads "ForgetMeKnot". With LOGO_FOLDS on, it would show that for a moment
// when the app starts and after each login, then fold its lowercase letters away to "FMK"
const LOGO_FOLDS = false;
const LOGO = ["F", "orget", "M", "e", "K", "not"];
const logoShort = ref(false);
const { start: foldLogo } = useTimeoutFn(() => (logoShort.value = true), 3000, {
  immediate: LOGO_FOLDS,
});
function playLogoIntro() {
  if (!LOGO_FOLDS) return;
  logoShort.value = false;
  foldLogo();
}
watch(
  () => session.isLoggedIn,
  (now, before) => now && !before && playLogoIntro(),
);

// Close the phone menu (a focus-based dropdown) after picking an entry
const closeMenu = () => (document.activeElement as HTMLElement | null)?.blur();

function logout() {
  session.logout(); // clears the session cookie and master key
  // App.vue logout(): drop decrypted data from memory
  useKnotsStore().clear();
  useUserAttributesStore().clear();
  useSyncStore().clear();
  router.push("/login");
}
</script>

<template>
  <div class="h-screen flex flex-col">
    <div class="app-nav navbar bg-base-200 relative z-30 max-sm:min-h-18 max-sm:px-3">
      <div class="flex-1 flex items-center">
        <!-- Below lg, the index's sidebar is an overlay drawer: this opens it (KnotIndexView) -->
        <label
          v-if="route.path === '/knots'"
          for="knots-drawer"
          class="btn btn-ghost btn-square lg:hidden"
          title="Filters"
        >
          <Icon icon="lucide:panel-left-open" />
        </label>
        <RouterLink :to="homeRoute">
          <span class="logo text-2xl max-[380px]:text-lg sm:text-3xl px-2 max-[380px]:px-1" aria-label="ForgetMeKnot">
            <!-- Lowercase parts shrink to no width (clipped sideways only: descenders stay) -->
            <span
              v-for="(part, i) in LOGO"
              :key="i"
              class="inline-block overflow-x-clip transition-all duration-700 ease-in-out motion-reduce:transition-none"
              :class="i % 2 && logoShort ? 'max-w-0 opacity-0' : 'max-w-[5em]'"
              >{{ part }}</span
            >
          </span>
        </RouterLink>
      </div>
      <div class="flex-none flex items-center gap-2">
        <nav class="hidden sm:flex gap-1">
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
        <div class="dropdown dropdown-end sm:hidden">
          <div tabindex="0" role="button" class="btn btn-ghost btn-sm btn-square" title="Menu">
            <Icon icon="lucide:menu" />
          </div>
          <ul tabindex="0" class="menu dropdown-content bg-base-100 rounded-box z-30 w-40 p-2 shadow-md">
            <li v-for="l in links" :key="l.to">
              <RouterLink :to="l.to" exact-active-class="menu-active" @click="closeMenu">
                {{ l.label }}
              </RouterLink>
            </li>
            <li v-if="session.isLoggedIn">
              <button @click="closeMenu(), logout()">Logout</button>
            </li>
          </ul>
        </div>
        <button
          v-if="canFullscreen"
          class="btn btn-ghost btn-sm btn-square"
          :title="isFullscreen ? 'Exit full screen' : 'Full screen'"
          @click="toggleFullscreen()"
        >
          <Icon :icon="isFullscreen ? 'lucide:minimize' : 'lucide:maximize'" />
        </button>
        <ThemePicker />
      </div>
    </div>
    <main class="flex-1 min-h-0">
      <RouterView />
    </main>
  </div>
</template>

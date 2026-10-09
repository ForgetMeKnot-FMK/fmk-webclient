<script setup lang="ts">
import AppIcon from "@/components/AppIcon.vue";
import ThemePicker from "@/components/ThemePicker.vue";
import ToastHost from "@/components/ToastHost.vue";
import UpdatePrompt from "@/components/UpdatePrompt.vue";
import UserMenu from "@/components/UserMenu.vue";
import { onUnauthorized } from "@/lib/FMK/api";
import { useSessionStore } from "@/stores/session";
import { Icon } from "@iconify/vue/offline";
import { useFullscreen, useTimeoutFn } from "@vueuse/core";
import { computed, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { useOutboxStore } from "./stores/outbox";
import { useUserAttributesStore } from "./stores/userAttributes";
import { useSyncStore } from "./stores/sync";

const homeRoute: string = "/home";

const session = useSessionStore();
const router = useRouter();
const outbox = useOutboxStore();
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

// The logo is the app's icon (AppIcon, in the theme's colors), then "ForgetMeKnot" ("FMK" on phones, where the bar is
// tight). With LOGO_FOLDS on, it would show that for a moment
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

// Every page catches up with other tabs and devices when the tab gets focus (the sync store
// listens for it), not only the ones that use the store themselves
useSyncStore();

// Logged in: the user attributes kept on the device (the theme, labels...) apply at once, on any
// page, before the first sync
const userAttributes = useUserAttributesStore();
watch(
  () => session.isLoggedIn,
  (now) => now && void userAttributes.loadCached(),
  { immediate: true },
);

// Close the phone menu (a focus-based dropdown) after picking an entry
const closeMenu = () => (document.activeElement as HTMLElement | null)?.blur();

// The server rejected the session (it expired, or a new login on this browser replaced it).
// Unlike logout, the data stays: the same user logging in again picks up where they left off,
// and changes that couldn't be sent go out then (see LoginView)
onUnauthorized((rejected) => {
  if (!session.expire(rejected)) return;
  // Before the first navigation is done, the router is still at its start ("/"): use the address
  const current = router.currentRoute.value;
  const redirect = current.matched.length ? current.fullPath : location.pathname + location.search;
  router.replace({ path: "/login", query: { redirect, expired: "1" } });
});
</script>

<template>
  <!-- The visible height (dvh): on phones, 100vh is taller than the screen with the URL bar -->
  <div class="h-dvh flex flex-col">
    <div class="app-nav navbar bg-base-200 relative z-30 max-sm:min-h-18 max-sm:px-3">
      <div class="flex-1 flex items-center">
        <!-- Below lg, the index's sidebar is an overlay drawer: this opens it (KnotIndexView) -->
        <label
          v-if="route.path === '/knots'"
          for="knots-drawer"
          class="btn btn-ghost btn-square lg:hidden text-soft"
          title="Filters"
        >
          <Icon icon="lucide:panel-left-open" />
        </label>
        <RouterLink :to="homeRoute" class="flex items-center gap-1 pl-2 max-[380px]:pl-1">
          <!-- The app's icon (the favicon's knot), in the theme's colors -->
          <AppIcon class="size-7 shrink-0" />
          <span
            class="logo text-2xl max-[380px]:text-lg sm:text-3xl px-2 max-[380px]:px-1"
            aria-label="ForgetMeKnot"
          >
            <!-- Lowercase parts shrink to no width (clipped sideways only: descenders stay) -->
            <span
              v-for="(part, i) in LOGO"
              :key="i"
              class="inline-block transition-all duration-700 ease-in-out motion-reduce:transition-none"
              :class="
                LOGO_FOLDS
                  ? i % 2 && logoShort
                    ? 'max-w-0 opacity-0'
                    : 'overflow-x-clip max-w-[5em]'
                  : i % 2
                    ? 'max-sm:hidden'
                    : ''
              "
              >{{ part }}</span
            >
          </span>
        </RouterLink>
      </div>
      <div class="flex-none flex items-center gap-2">
        <!-- Offline: changes wait on this device (stores/outbox.ts) -->
        <span
          v-if="session.isLoggedIn && !outbox.online"
          class="badge badge-warning gap-1"
          title="Offline. Changes will sync."
          data-offline
        >
          <Icon icon="lucide:cloud-off" />
          <span class="max-sm:hidden">Offline. Changes will sync.</span>
        </span>
        <nav class="hidden sm:flex gap-1">
          <RouterLink
            v-for="l in links"
            :key="l.to"
            :to="l.to"
            class="btn btn-ghost btn-sm not-[.btn-active]:text-soft"
            exact-active-class="btn-active pointer-events-none"
          >
            {{ l.label }}
          </RouterLink>
        </nav>
        <!-- Phones, logged out: the links in a menu (logged in, they are in the avatar menu) -->
        <div v-if="!session.isLoggedIn" class="dropdown dropdown-end sm:hidden">
          <div tabindex="0" role="button" class="btn btn-ghost btn-sm btn-square text-soft" title="Menu">
            <Icon icon="lucide:menu" />
          </div>
          <ul
            tabindex="0"
            class="menu dropdown-content bg-base-100 rounded-box z-30 w-40 p-2 shadow-md"
          >
            <li v-for="l in links" :key="l.to">
              <RouterLink :to="l.to" exact-active-class="menu-active" @click="closeMenu">
                {{ l.label }}
              </RouterLink>
            </li>
          </ul>
        </div>
        <button
          v-if="canFullscreen"
          class="btn btn-ghost btn-sm btn-square text-soft"
          :title="isFullscreen ? 'Exit full screen' : 'Full screen'"
          @click="toggleFullscreen()"
        >
          <Icon :icon="isFullscreen ? 'lucide:minimize' : 'lucide:maximize'" />
        </button>
        <ThemePicker />
        <!-- Settings and logout (UserMenu) -->
        <UserMenu v-if="session.isLoggedIn" :links="links" />
      </div>
    </div>
    <main class="flex-1 min-h-0">
      <RouterView />
    </main>
    <ToastHost />
    <!-- The service worker, and the offer of a new version -->
    <UpdatePrompt />
  </div>
</template>

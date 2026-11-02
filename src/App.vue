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
import { useSyncStore } from "./stores/sync";
import { useUserAttributesStore } from "./stores/userAttributes";

const homeRoute: string = "/home";

/**
 * ------------------------------------------------
 * Pinia stores used:
 * ------------------------------------------------
 * + Session storage
 * + Outbox (client -> server)
 * + User Attributes
 * + Sync (synced states with other clients)
 * ------------------------------------------------
 */

/**
 * ------------------------------------------------
 * Non-pinia composables used:
 * ------------------------------------------------
 * + Fullscreen and timeout utils (from vueuse)
 * + Router and route (from vue-router)
 * ------------------------------------------------
 */

const session = useSessionStore();
const router = useRouter();
const outbox = useOutboxStore();
const route = useRoute();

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

// Does not work across all devices! Unsupported on Safari on iPhone, for example
const { isFullscreen, isSupported: canFullscreen, toggle: toggleFullscreen } = useFullscreen();

// From an older version: A feature where the logo folds into its initials (deprecated)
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

// Sync the current page with other clients and currently running instances
useSyncStore();

/**
 * If logged in: the user attributes are applied on any page,
 * BEFORE the first sync happens
 */
const userAttributes = useUserAttributesStore();
watch(
  () => session.isLoggedIn,
  (now) => now && void userAttributes.loadCached(),
  { immediate: true },
);

// Phones only: Close the menu (dropdown) after picking an entry
const closeMenu = () => (document.activeElement as HTMLElement | null)?.blur();

/**
 * If no explicit logout occurs, i.e. if the session expires or a new login happens,
 * the data is kept on the browser, where if the same user has logged in, they can
 * resume their session.
 *
 * The client must not delete the data unless they explicitly log out,
 * or clear out the data manually.
 */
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
        <!-- Below lg, the index's sidebar turns into an overlay drawer -->
        <label
          v-if="route.path === '/knots'"
          for="knots-drawer"
          class="btn btn-ghost btn-square lg:hidden text-soft"
          title="Filters"
        >
          <Icon icon="lucide:panel-left-open" />
        </label>
        <RouterLink :to="homeRoute" class="flex items-center gap-1 pl-2 max-[380px]:pl-1">
          <!-- App icon (also the favicon), but painted with the theme's colors -->
          <AppIcon class="size-7 shrink-0" />
          <span
            class="logo text-2xl max-[380px]:text-lg sm:text-3xl px-2 max-[380px]:px-1"
            aria-label="ForgetMeKnot"
          >
            <!-- Deprecated, related to the logo folding block above -->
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
        <!-- Offline badge (state from stores/outbox.ts) -->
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
        <!-- Phones only + guest: Menu links -->
        <div v-if="!session.isLoggedIn" class="dropdown dropdown-end sm:hidden">
          <div
            tabindex="0"
            role="button"
            class="btn btn-ghost btn-sm btn-square text-soft"
            title="Menu"
          >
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
    <!-- Service worker + new version offering if available -->
    <UpdatePrompt />
  </div>
</template>

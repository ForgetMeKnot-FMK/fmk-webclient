<script setup lang="ts">
import { useSessionStore } from "@/stores/session";
import { useToastsStore } from "@/stores/toasts";
import { useUserAttributesStore } from "@/stores/userAttributes";
import { Icon } from "@iconify/vue/offline";
import { computed, ref, watch } from "vue";

const themes = [
  "light",
  "dark",
  "cupcake",
  "bumblebee",
  "emerald",
  "corporate",
  "synthwave",
  "retro",
  "cyberpunk",
  "valentine",
  "halloween",
  "garden",
  "forest",
  "aqua",
  "lofi",
  "pastel",
  "fantasy",
  "wireframe",
  "black",
  "luxury",
  "dracula",
  "cmyk",
  "autumn",
  "business",
  "acid",
  "lemonade",
  "night",
  "coffee",
  "winter",
  "dim",
  "nord",
  "sunset",
  "caramellatte",
  "abyss",
  "silk",
];

// The theme: the one the user picked (in the user attributes, so every device has it), or the
// app's default (VITE_DEFAULT_THEME, also index.html's data-theme until the app starts)
const DEFAULT_THEME = import.meta.env.VITE_DEFAULT_THEME;
const session = useSessionStore();
const userAttributes = useUserAttributesStore();
const toasts = useToastsStore();
// Shown at once, until it is saved (or for this page only, logged out)
const picked = ref<string | null>(null);
const current = computed(() => picked.value ?? userAttributes.data.theme ?? DEFAULT_THEME);
// The page's `data-theme` follows it too, not only the menu's radio. With only the radio, the
// built app's CSS let the default theme win over half the themes: its minifier merges DaisyUI's
// "radio checked" and "data-theme" selectors into one `:is(...)`, so both weigh the same, and
// the theme later in the file wins
watch(current, (theme) => (document.documentElement.dataset.theme = theme), { immediate: true });
// Logging in or out: the account's theme (or the default) takes over
watch(
  () => session.isLoggedIn,
  () => (picked.value = null),
);

/**
 * Switches the theme, and saves it for the user.
 *
 * 1. Show it at once.
 * 2. Logged in: save it in the user attributes. On a failure, the saved theme
 *    comes back and a toast says so.
 * 3. Logged out: it stays for this page only.
 *
 * @param {string} theme The DaisyUI theme's name
 * @returns {Promise<void>} Resolves once saved (or given up)
 */
async function pick(theme: string) {
  picked.value = theme;
  if (!session.isLoggedIn) return;
  try {
    await userAttributes.update((d) => {
      d.theme = theme;
    });
  } catch {
    toasts.error("Couldn't save the theme.");
  } finally {
    picked.value = null;
  }
}
</script>

<template>
  <div class="dropdown dropdown-end">
    <div tabindex="0" role="button" class="btn btn-sm text-soft" title="Theme">
      <Icon icon="lucide:sun-moon" />
      <svg
        width="12"
        height="12"
        class="inline-block h-2 w-2 fill-current opacity-60"
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 2048 2048"
      >
        <path d="M1799 349l242 241-1017 1017L7 590l242-241 775 775 775-775z"></path>
      </svg>
    </div>
    <ul
      tabindex="0"
      class="menu flex-nowrap dropdown-content bg-base-300 rounded-box z-30 w-52 p-2 shadow-2xl max-h-96 overflow-y-auto"
    >
      <!-- The radio does the switching (DaisyUI theme-controller); the label shows it, ticking the current theme -->
      <li v-for="t in themes" :key="t">
        <label class="justify-between" :class="{ 'menu-active': t === current }">
          <input
            type="radio"
            name="theme-dropdown"
            class="theme-controller sr-only"
            :aria-label="t"
            :value="t"
            :checked="t === current"
            @change="pick(t)"
          />
          {{ t }}
          <Icon v-if="t === current" icon="lucide:check" />
        </label>
      </li>
    </ul>
  </div>
</template>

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

const DEFAULT_THEME = import.meta.env.VITE_DEFAULT_THEME;
const session = useSessionStore();
const userAttributes = useUserAttributesStore();
const toasts = useToastsStore();

const picked = ref<string | null>(null);
const current = computed(() => picked.value ?? userAttributes.data.theme ?? DEFAULT_THEME);

watch(current, (theme) => (document.documentElement.dataset.theme = theme), { immediate: true });

watch(
  () => session.isLoggedIn,
  () => (picked.value = null),
);

/**
 * Switches the theme, and saves it in the user attributes.
 *
 * @param {string} theme The DaisyUI theme's name
 * @returns {Promise<void>} Resolves once completed/failed
 */
async function pick(theme: string): Promise<void> {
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
      <svg width="12" height="12" class="inline-block h-2 w-2 fill-current opacity-60"
        xmlns="http://www.w3.org/2000/svg" viewBox="0 0 2048 2048">
        <path d="M1799 349l242 241-1017 1017L7 590l242-241 775 775 775-775z"></path>
      </svg>
    </div>
    <ul tabindex="0"
      class="menu flex-nowrap dropdown-content bg-base-300 rounded-box z-30 w-52 p-2 shadow-2xl max-h-96 overflow-y-auto">
      <!-- The radio does the switching (DaisyUI theme-controller); the label shows it, ticking the current theme -->
      <li v-for="t in themes" :key="t">
        <label class="justify-between" :class="{ 'menu-active': t === current }">
          <input type="radio" name="theme-dropdown" class="theme-controller sr-only" :aria-label="t" :value="t"
            :checked="t === current" @change="pick(t)" />
          {{ t }}
          <Icon v-if="t === current" icon="lucide:check" />
        </label>
      </li>
    </ul>
  </div>
</template>

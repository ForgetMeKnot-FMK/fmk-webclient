<script setup lang="ts">
import KnotLoader from "@/components/KnotLoader.vue";
import { useTypewriter } from "@/composables/useTypewriter";
import type { AuthStep } from "@/lib/FMK/api";
import { useIntervalFn } from "@vueuse/core";
import { reactive, ref, watch } from "vue";

// What login or registration is doing, while it works: knots being tied along a thread
// (KnotLoader) and a short line for each step, typed out like the editor's title, then dots. The line
// has a fixed width, so the knot doesn't move when it changes. Nothing shows without a step
const props = defineProps<{ step: AuthStep | null }>();

const MESSAGES: Record<AuthStep, string> = {
  prelogin: "Finding your account",
  derive: "Stretching your password",
  verify: "Checking it's really you",
  unlock: "Untangling your keys",
  send: "Tying your first knot",
  save: "Saving your new password",
};
const line = reactive(useTypewriter(() => (props.step ? MESSAGES[props.step] : "")));

// Once a line is fully typed, dots follow it one at a time (1, 2, 3, then none again)
const DOT_MS = 400;
const dots = ref(0);
useIntervalFn(() => (dots.value = line.typing ? 0 : (dots.value + 1) % 4), DOT_MS);
watch(
  () => props.step,
  () => (dots.value = 0),
);
</script>

<template>
  <div
    v-if="step"
    class="flex items-center justify-center gap-2 text-sm text-soft"
    role="status"
  >
    <KnotLoader class="text-base-content shrink-0" :height="28" />
    <!-- Same caret as the editor's title (RichEditor) -->
    <span class="w-52 whitespace-nowrap"
      >{{ line.before
      }}<span
        v-if="line.typing"
        class="inline-block w-0.5 h-[1.1em] -mb-[0.2em] mx-px bg-current"
      ></span
      >{{ line.after }}{{ line.typing ? "" : ".".repeat(dots) }}</span
    >
  </div>
</template>

<script setup lang="ts">
import { useToastsStore } from "@/stores/toasts";
import { Icon } from "@iconify/vue/offline";

// The toasts (stores/toasts.ts), bottom right: DaisyUI's toast and alert. Click one to dismiss it
const store = useToastsStore();
</script>

<template>
  <div v-if="store.toasts.length" class="toast toast-end z-50">
    <div
      v-for="t in store.toasts"
      :key="t.id"
      role="alert"
      class="alert cursor-pointer"
      :class="t.kind === 'error' ? 'alert-error' : 'alert-info'"
      data-toast
      @click="store.dismiss(t.id)"
    >
      <Icon :icon="t.kind === 'error' ? 'lucide:circle-alert' : 'lucide:info'" />
      <span>{{ t.message }}</span>
    </div>
  </div>
</template>

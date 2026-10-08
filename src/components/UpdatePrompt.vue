<script setup lang="ts">
import { useKnotsStore } from "@/stores/knots";
import { Icon } from "@iconify/vue/offline";
import { ref } from "vue";
import { useRegisterSW } from "virtual:pwa-register/vue";

// Registers the service worker (src/sw.ts; production builds only), and offers a new version
// when one is ready: it waits until Reload, which saves the open knot first. Without a click,
// the new version starts the next time the app opens
const CHECK_MS = 60 * 60 * 1000; // looks for a new version every hour (and at each start)

const { needRefresh, updateServiceWorker } = useRegisterSW({
  onRegisteredSW: (_url, registration) =>
    registration && setInterval(() => void registration.update(), CHECK_MS),
});

const knots = useKnotsStore();
const reloading = ref(false);
async function reload() {
  reloading.value = true;
  await knots.saveOpen();
  await updateServiceWorker(true); // the new version takes over, and the page reloads
}
</script>

<template>
  <div v-if="needRefresh" class="toast toast-start z-50">
    <div role="alert" class="alert alert-info" data-update>
      <Icon icon="lucide:sparkles" />
      <span>A new version is ready.</span>
      <button class="btn btn-sm" :disabled="reloading" @click="reload">Reload</button>
    </div>
  </div>
</template>

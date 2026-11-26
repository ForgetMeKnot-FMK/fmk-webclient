<script setup lang="ts">
import KnotLoader from "@/components/KnotLoader.vue";
import { useSessionStore } from "@/stores/session";

const session = useSessionStore();
</script>

<template>
  <div class="hero h-full" data-not-found>
    <div class="hero-content flex-col text-center">
      <KnotLoader mode="still" class="text-base-content" :height="48" />
      <h1 class="text-xl font-semibold">This thread leads nowhere.</h1>
      <p class="text-soft">There is no page at this address.</p>
      <RouterLink v-if="session.isLoggedIn" to="/knots" class="btn btn-primary">
        Open your knots
      </RouterLink>
      <RouterLink v-else to="/home" class="btn btn-primary">Go home</RouterLink>
    </div>
  </div>
</template>

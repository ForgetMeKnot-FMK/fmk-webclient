<script setup lang="ts">
import KnotLoader from "@/components/KnotLoader.vue";
import { useSessionStore } from "@/stores/session";
import { Icon } from "@iconify/vue/offline";

// The front page: what the app is, in a few lines, and the way in (or back to the knots)
const session = useSessionStore();

const points = [
  {
    icon: "lucide:lock-keyhole",
    title: "Only you can read them",
    text: "Knots are encrypted on your device. The server keeps only what it can't open.",
  },
  {
    icon: "lucide:cloud-off",
    title: "Works offline",
    text: "Write anywhere. Changes wait on the device and tie in once you're back online.",
  },
  {
    icon: "lucide:pen-line",
    title: "Rich or plain",
    text: "Format as you go, or write Markdown by hand. Both edit the same text.",
  },
];
</script>

<template>
  <div class="h-full overflow-auto">
    <div class="hero min-h-full py-10">
      <div class="hero-content max-w-3xl flex-col gap-8 text-center">
        <KnotLoader class="text-base-content" :height="56" />
        <div class="flex flex-col gap-3">
          <h1 class="logo text-5xl">ForgetMeKnot</h1>
          <p class="text-lg text-soft">Notes that stay tied to you.</p>
        </div>
        <div class="flex flex-wrap justify-center gap-2">
          <template v-if="session.isLoggedIn">
            <RouterLink to="/knots" class="btn btn-primary">Open your knots</RouterLink>
            <RouterLink to="/editor" class="btn">New knot</RouterLink>
          </template>
          <template v-else>
            <RouterLink to="/register" class="btn btn-primary">Create an account</RouterLink>
            <RouterLink to="/login" class="btn">Log in</RouterLink>
          </template>
        </div>
        <div class="grid gap-4 text-left sm:grid-cols-3">
          <div v-for="p in points" :key="p.title" class="card card-border bg-base-100">
            <div class="card-body gap-2 p-5">
              <span class="w-fit rounded-field bg-primary p-2 text-primary-content">
                <Icon :icon="p.icon" class="size-5" />
              </span>
              <h2 class="card-title text-base">{{ p.title }}</h2>
              <p class="text-sm text-soft">{{ p.text }}</p>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

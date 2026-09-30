<script setup lang="ts">
import ThemePicker from "@/components/ThemePicker.vue";

const homeRoute: string = "/home";

const links = [
  { to: "/editor", label: "Editor" },
  { to: "/login", label: "Login" },
  { to: "/register", label: "Register" },
];
</script>

<template>
  <div class="h-screen flex flex-col">
    <div class="navbar bg-base-200">
      <div class="flex-1">
        <RouterLink :to="homeRoute">
          <span class="text-lg font-semibold px-2">FMK</span>
        </RouterLink>
      </div>
      <div class="flex-none flex items-center gap-2">
        <nav class="flex gap-1">
          <RouterLink
            v-for="l in links"
            :key="l.to"
            :to="l.to"
            class="btn btn-ghost btn-sm"
            active-class="btn-disabled"
          >
            {{ l.label }}
          </RouterLink>
        </nav>
        <ThemePicker />
      </div>
    </div>
    <main class="flex-1 min-h-0">
      <RouterView />
    </main>
  </div>
</template>

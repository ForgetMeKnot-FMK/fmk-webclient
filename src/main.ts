import { createPinia } from "pinia";
import { createApp } from "vue";

import "@/lib/FMK";
import icons from "@/assets/icons.json"; // written by scripts/icon-bundle.ts (via vite.config.ts)
import { addCollection, type IconifyJSON } from "@iconify/vue/offline";
import "@fontsource/pacifico"; // the logo font
import sodium from "libsodium-wrappers-sumo";
import App from "./App.vue";
import "./assets/main.css";
import router from "./router";
import { useSessionStore } from "./stores/session";

// The icons the app uses ship with it: nothing is fetched at runtime
for (const set of icons as unknown as IconifyJSON[]) addCollection(set);

sodium.ready.then(async () => {
  const pinia = createPinia();
  // A new tab without "Remember me" gets the master key from an open tab first
  await useSessionStore(pinia).restore();
  createApp(App).use(pinia).use(router).mount("#app");
});

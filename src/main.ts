import { createPinia } from "pinia";
import { createApp } from "vue";

import icons from "@/assets/icons.json"; // Generated using scripts/icon-bundle.ts
import "@/lib/FMK";
import "@fontsource/pacifico"; //logo font
import { addCollection, type IconifyJSON } from "@iconify/vue/offline";
import sodium from "libsodium-wrappers-sumo";
import App from "./App.vue";
import "./assets/main.css";
import router from "./router";
import { useSessionStore } from "./stores/session";

/**
 * The icons should be in a JSON bundle, from which its fetched before the app starts
 * Therefore, during runtime, the icons are not fetched
 */
for (const set of icons as unknown as IconifyJSON[]) addCollection(set);

sodium.ready.then(async () => {
  const pinia = createPinia();
  await useSessionStore(pinia).restore();
  createApp(App).use(pinia).use(router).mount("#app");
});

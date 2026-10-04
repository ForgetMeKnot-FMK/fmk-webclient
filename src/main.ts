import { createPinia } from "pinia";
import { createApp } from "vue";

import "@/lib/FMK";
import "@fontsource/pacifico"; // the logo font
import "@vizel/core/styles.css";
import sodium from "libsodium-wrappers-sumo";
import App from "./App.vue";
import "./assets/main.css";
import router from "./router";

sodium.ready.then(() => {
  createApp(App).use(createPinia()).use(router).mount("#app");
});

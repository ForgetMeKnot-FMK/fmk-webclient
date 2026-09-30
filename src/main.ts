import { createPinia } from "pinia";
import { createApp } from "vue";

import "@/lib/FMK";
import "@vizel/core/styles.css";
import App from "./App.vue";
import "./assets/main.css";
import "./root.css";
import router from "./router";

// const app = createApp(App)
const app = createApp(App);

app.use(createPinia());
app.use(router);

app.mount("#app");

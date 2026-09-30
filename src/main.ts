import { createPinia } from "pinia";
import { createApp } from "vue";

// import App from './App.vue'
import "@/lib/FMK";
import LoginPage from "./pages/LoginPage.vue";
import "./root.css";
import router from "./router";

// const app = createApp(App)
const app = createApp(LoginPage);

app.use(createPinia());
app.use(router);

app.mount("#app");

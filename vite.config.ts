import { fileURLToPath, URL } from "node:url";

import tailwindcss from "@tailwindcss/vite";
import vue from "@vitejs/plugin-vue";
import { existsSync, readFileSync } from "node:fs";
import { defineConfig, loadEnv } from "vite";
import { VitePWA } from "vite-plugin-pwa";
import vueDevTools from "vite-plugin-vue-devtools";
import { writeIconBundle } from "./scripts/icon-bundle.ts";

/**
 * The Content Security Policy: where the app may load scripts, styles, data and frames from.
 *
 * Enforced (`Content-Security-Policy`) by the dev server and `vite preview`: the browser blocks
 * what it doesn't allow. A host serving the build must send the same header (`frame-ancestors`
 * only works as a header, not in a `<meta>` tag).
 *
 * In development, Vue DevTools tries to put a small inline script into each iframe (a YouTube
 * embed): it is blocked, which only stops DevTools from looking for Vue apps in iframes.
 *
 * Example: with VITE_API_BASE_URL="http://host:8000", `connect-src` allows "http://host:8000".
 *
 * @param {string} apiBaseUrl VITE_API_BASE_URL: the API's origin is allowed for requests
 * @param {boolean} dev The dev server: also allows its hot reload connection
 * @returns {string} The policy
 */
function contentSecurityPolicy(apiBaseUrl: string, dev: boolean) {
  const api = apiBaseUrl ? new URL(apiBaseUrl).origin : "";
  const directives: Record<string, string[]> = {
    "default-src": ["'self'"],
    // No inline scripts or eval. libsodium compiles WebAssembly
    "script-src": ["'self'", "'wasm-unsafe-eval'"],
    // Vue, Tiptap and the masonry set style attributes
    "style-src": ["'self'", "'unsafe-inline'"],
    // Images in knots can come from any HTTPS address; data: for small inline ones
    "img-src": ["'self'", "data:", "blob:", "https:"],
    "font-src": ["'self'", "data:"],
    // The API (icons are bundled: see scripts/icon-bundle.ts)
    "connect-src": ["'self'", api, ...(dev ? ["ws:", "wss:"] : [])].filter(Boolean),
    // YouTube embeds (the extension uses youtube-nocookie.com)
    "frame-src": ["https://www.youtube-nocookie.com"],
    // The Argon2 worker
    "worker-src": ["'self'"],
    "object-src": ["'none'"],
    "base-uri": ["'self'"],
    "form-action": ["'self'"],
    "frame-ancestors": ["'none'"],
  };
  return Object.entries(directives)
    .map(([name, sources]) => `${name} ${sources.join(" ")}`)
    .join("; ");
}

/**
 * The installable app (see docs/plans/pwa.md): the manifest and the service worker
 * (`src/sw.ts`), with vite-plugin-pwa. The plugin adds the list of the built files to the
 * service worker, which caches them. Off in the dev server (it would cache files Vite changes
 * on every edit): it is built and tried with `vite preview`.
 *
 * The app registers the service worker itself (`UpdatePrompt.vue`): the plugin's own
 * registration is an inline script, which the CSP blocks.
 *
 * @returns {import("vite").PluginOption} The plugin
 */
function pwa() {
  return VitePWA({
    strategies: "injectManifest",
    srcDir: "src",
    filename: "sw.ts",
    registerType: "prompt",
    injectRegister: false,
    // Cached at install: the app, its fonts and its icons
    injectManifest: { globPatterns: ["**/*.{js,css,html,woff2,ico,png,svg}"] },
    devOptions: { enabled: false },
    manifest: {
      name: "ForgetMeKnot",
      short_name: "FMK",
      description: "Notes that stay tied to you.",
      start_url: "/knots",
      scope: "/",
      display: "standalone",
      // The lemonade theme's base-200 and base-100 (oklch 91.8% 0.018 123.72, 98.71% 0.02 123.72)
      theme_color: "#e1e6d9",
      background_color: "#f8fdef",
      icons: [
        { src: "pwa-64x64.png", sizes: "64x64", type: "image/png" },
        { src: "pwa-192x192.png", sizes: "192x192", type: "image/png" },
        { src: "pwa-512x512.png", sizes: "512x512", type: "image/png" },
        { src: "maskable-icon-512x512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
      ],
      // The share menu (Android, once installed): src/sw.ts answers POST /share
      share_target: {
        action: "/share",
        method: "POST",
        enctype: "multipart/form-data",
        params: {
          title: "title",
          text: "text",
          url: "url",
          files: [{ name: "images", accept: ["image/*"] }],
        },
      },
    },
  });
}

// The HTTPS certificate and key (see DEV_HTTPS_URL below): git-ignored
const CERT = "certs/dev.crt";
const KEY = "certs/dev.key";

// https://vite.dev/config/
export default defineConfig(({ command, mode }) => {
  // The icons the app uses, bundled (no runtime fetch): rewritten when they change
  const src = fileURLToPath(new URL("./src", import.meta.url));
  writeIconBundle(src, `${src}/assets/icons.json`);

  // Every variable of .env, also the ones without the VITE_ prefix (those stay out of the app)
  const env = loadEnv(mode, process.cwd(), "");
  const api = env.VITE_API_BASE_URL ?? "";
  const csp = (dev: boolean) => ({ "Content-Security-Policy": contentSecurityPolicy(api, dev) });

  // HTTPS for the dev server and `vite preview`, at DEV_HTTPS_URL (e.g.
  // "https://my-pc.example.com"), with its certificate in certs/. Without either, they stay on
  // plain HTTP
  const httpsHost = env.DEV_HTTPS_URL ? new URL(env.DEV_HTTPS_URL).hostname : null;
  const https =
    httpsHost && existsSync(CERT) && existsSync(KEY)
      ? { cert: readFileSync(CERT), key: readFileSync(KEY) }
      : undefined;

  return {
    plugins: [vue(), tailwindcss(), vueDevTools(), pwa()],
    resolve: {
      alias: {
        "@": fileURLToPath(new URL("./src", import.meta.url)),
      },
    },
    optimizeDeps: {
      include: ["libsodium-wrappers-sumo"],
    },
    server: {
      // Only DEV_HTTPS_URL's host, besides localhost (Vite always allows it)
      allowedHosts: httpsHost ? [httpsHost] : [],
      headers: csp(command === "serve"),
      https,
    },
    // `vite preview` serves the production build: the closest to how it will be hosted
    preview: { headers: csp(false), https },
  };
});

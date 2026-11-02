import { fileURLToPath, URL } from "node:url";

import tailwindcss from "@tailwindcss/vite";
import vue from "@vitejs/plugin-vue";
import { existsSync, readFileSync } from "node:fs";
import { defineConfig, loadEnv, PluginOption } from "vite";
import { VitePWA } from "vite-plugin-pwa";
import vueDevTools from "vite-plugin-vue-devtools";
import { writeIconBundle } from "./scripts/icon-bundle.ts";

/**
 * The Content Security Policy
 *
 * Example:
 * if VITE_API_BASE_URL="http://<host>:8000",
 * then `connect-src` allows "http://<host>:8000"
 *
 * @param {string} apiBaseUrl VITE_API_BASE_URL: the API's origin
 * @param {boolean} dev set to true for local dev builds (should work with hot-reloads)
 * @returns {string} The [security policy](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/CSP#fetch_directives)
 */
function contentSecurityPolicy(apiBaseUrl: string, dev: boolean): string {
  const api = apiBaseUrl ? new URL(apiBaseUrl).origin : "";
  const directives: Record<string, string[]> = {
    "default-src": ["'self'"],
    // No inline scripts or eval. libsodium compiles WebAssembly
    "script-src": ["'self'", "'wasm-unsafe-eval'"],
    // Vue, Tiptap and the masonry set style attributes
    "style-src": ["'self'", "'unsafe-inline'"],
    // Images in knots can come from any HTTPS address.
    // data: for inline ones
    "img-src": ["'self'", "data:", "blob:", "https:"],
    "font-src": ["'self'", "data:"],
    // API
    "connect-src": ["'self'", api, ...(dev ? ["ws:", "wss:"] : [])].filter(Boolean),
    // YouTube embeds (the extension uses youtube-nocookie.com)
    "frame-src": ["https://www.youtube-nocookie.com"],
    // Argon2 worker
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
 * The manifest and the service worker (`src/sw.ts`), using vite-plugin-pwa.
 * The plugin adds the list of the built files to the
 *
 * For dev: Use `vite preview`
 *
 * The app registers the service worker itself (`UpdatePrompt.vue`):
 * the plugin's own registration is an inline script, which the CSP would block.
 *
 * @returns {PluginOption} The plugin
 */
function pwa(): PluginOption {
  return VitePWA({
    strategies: "injectManifest",
    srcDir: "src",
    filename: "sw.ts",
    registerType: "prompt",
    injectRegister: false,
    // Cache at install: app + fonts + icons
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
        {
          src: "maskable-icon-512x512.png",
          sizes: "512x512",
          type: "image/png",
          purpose: "maskable",
        },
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

// The HTTPS certificate and key (see DEV_HTTPS_URL below)
const CERT = "certs/dev.crt";
const KEY = "certs/dev.key";

// https://vite.dev/config/
export default defineConfig(({ command, mode }) => {
  const src = fileURLToPath(new URL("./src", import.meta.url));
  writeIconBundle(src, `${src}/assets/icons.json`);
  const env = loadEnv(mode, process.cwd(), "");
  const api = env.VITE_API_BASE_URL ?? "";
  const csp = (dev: boolean) => ({ "Content-Security-Policy": contentSecurityPolicy(api, dev) });

  /**
   * HTTPS for the dev server and `vite preview`, at DEV_HTTPS_URL (e.g.
   * "https://my-pc.example.com"), with its certificate in certs/
   * If they are not present, we fallback to HTTP
   */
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
      // Only DEV_HTTPS_URL's host, besides localhost (which is allowed by Vite)
      allowedHosts: httpsHost ? [httpsHost] : [],
      headers: csp(command === "serve"),
      https,
    },
    // `vite preview` serves the production build
    preview: { headers: csp(false), https },
  };
});

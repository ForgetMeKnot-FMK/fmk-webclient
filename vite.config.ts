import { fileURLToPath, URL } from "node:url";

import tailwindcss from "@tailwindcss/vite";
import vue from "@vitejs/plugin-vue";
import { defineConfig, loadEnv } from "vite";
import vueDevTools from "vite-plugin-vue-devtools";
import { writeIconBundle } from "./scripts/icon-bundle";

/**
 * The Content Security Policy: where the app may load scripts, styles, data and frames from.
 *
 * It is sent as `Content-Security-Policy-Report-Only` for now: the browser reports what it
 * would block (in the console) but blocks nothing. Once no reports are left, it can be sent
 * as `Content-Security-Policy` by the server that hosts the build.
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

// https://vite.dev/config/
export default defineConfig(({ command, mode }) => {
  // The icons the app uses, bundled (no runtime fetch): rewritten when they change
  const src = fileURLToPath(new URL("./src", import.meta.url));
  writeIconBundle(src, `${src}/assets/icons.json`);

  const api = loadEnv(mode, process.cwd()).VITE_API_BASE_URL ?? "";
  const reportOnly = (dev: boolean) => ({
    "Content-Security-Policy-Report-Only": contentSecurityPolicy(api, dev),
  });
  return {
    plugins: [vue(), tailwindcss(), vueDevTools()],
    resolve: {
      alias: {
        "@": fileURLToPath(new URL("./src", import.meta.url)),
      },
    },
    optimizeDeps: {
      include: ["libsodium-wrappers-sumo"],
    },
    server: {
      allowedHosts: [],
      headers: reportOnly(command === "serve"),
    },
    // `vite preview` serves the production build: the closest to how it will be hosted
    preview: { headers: reportOnly(false) },
  };
});

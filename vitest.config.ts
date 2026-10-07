import { fileURLToPath, URL } from "node:url";
import { defineConfig } from "vitest/config";

// Unit tests: plain functions and composables, without the app's Vite plugins. They live in
// `__tests__` folders next to the code (the Playwright suite in e2e/ is separate)
export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: { include: ["src/**/__tests__/*.spec.ts"] },
});

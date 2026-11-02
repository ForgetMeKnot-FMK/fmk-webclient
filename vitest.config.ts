import { fileURLToPath, URL } from "node:url";
import { defineConfig } from "vitest/config";

/**
 * Unit tests for library functions and composables.
 * They live in `__tests__` folders alongside the source files
 * (the Playwright suite in e2e/ is separate)
 *
 * Example: `src/lib/__tests__/crypto.spec.ts`
 */
export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: { include: ["src/**/__tests__/*.spec.ts"] },
});

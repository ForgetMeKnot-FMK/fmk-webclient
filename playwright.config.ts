import { defineConfig, devices } from "@playwright/test";
import { loadEnv } from "vite";

// The dev server's port, and `vite preview`'s (the production build, for the PWA tests)
const DEV_PORT = 5173;
const PREVIEW_PORT = 4173;

/**
 * Where the tests open the app: PW_BASE_URL when set (dev server tests only); otherwise
 * DEV_HTTPS_URL (from .env, as vite.config.ts serves it), on the port; else plain HTTP on
 * localhost.
 *
 * Example: DEV_HTTPS_URL="https://my-pc.example.com" gives "https://my-pc.example.com:5173".
 *
 * @param {number} port The server's port
 * @returns {string} The app's address
 */
function appUrl(port: number) {
  if (process.env.PW_BASE_URL && port === DEV_PORT) return process.env.PW_BASE_URL;
  const https = loadEnv("development", process.cwd(), "").DEV_HTTPS_URL;
  if (!https) return `http://localhost:${port}`;
  const url = new URL(https);
  url.port = String(port);
  return url.origin;
}
const baseURL = appUrl(DEV_PORT);
const previewURL = appUrl(PREVIEW_PORT);
// On another host name than localhost (DEV_HTTPS_URL), the servers must listen beyond localhost
const host = new URL(baseURL).hostname === "localhost" ? "" : " --host";

export default defineConfig({
  testDir: "e2e",
  // Makes the placeholder images (e2e/.images) when they are missing
  globalSetup: "./e2e/global-setup.ts",
  timeout: 60_000,
  expect: { timeout: 10_000 },
  // No retries: a test that fails now and then is a bug to fix, not to hide. Timing tests use
  // Playwright's clock (`page.clock`), and layout checks retry until the page settles
  retries: 0,
  reporter: [["list"]],
  use: {
    baseURL,
    // Optional: point at a locally installed Chromium instead of Playwright's download
    launchOptions: process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {},
  },
  // Starts the Vite dev server, and builds and serves the production build for the PWA tests
  // (each is reused when it's already running)
  webServer: [
    { command: `bun run dev${host}`, url: baseURL, reuseExistingServer: true },
    {
      command: `bun run build-only && bunx vite preview --port ${PREVIEW_PORT} --strictPort${host}`,
      url: previewURL,
      reuseExistingServer: true,
      timeout: 180_000,
    },
  ],
  projects: [
    // Logs in once through the real login form; the session is reused by every test
    { name: "setup", testMatch: /auth\.setup\.ts/ },
    {
      name: "chromium",
      testIgnore: /pwa\.spec\.ts/,
      use: { ...devices["Desktop Chrome"], storageState: "e2e/.auth/state.json" },
      dependencies: ["setup"],
    },
    // The installable app (service worker, manifest, share menu): only in the production build.
    // Its own origin, so each test logs in itself
    {
      name: "pwa",
      testMatch: /pwa\.spec\.ts/,
      use: { ...devices["Desktop Chrome"], baseURL: previewURL },
    },
  ],
});

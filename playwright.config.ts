import { defineConfig, devices } from "@playwright/test";
import { loadEnv } from "vite";

/* Ports for the dev server and `vite preview` (production build, for the PWA tests) */
const DEV_PORT = 5173;
const PREVIEW_PORT = 4173;

/**
 * The app's address for the tests.
 *
 * 1. `PW_BASE_URL`, when set (dev server only)
 * 2. Otherwise, `DEV_HTTPS_URL` from .env, on the given port
 * 3. Otherwise, plain HTTP on localhost
 *
 * Example: DEV_HTTPS_URL="https://my-pc.example.com" gives "https://my-pc.example.com:5173"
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

/* With a host other than localhost (DEV_HTTPS_URL), the servers must listen beyond localhost */
const host = new URL(baseURL).hostname === "localhost" ? "" : " --host";

export default defineConfig({
  testDir: "e2e",

  /* Makes the placeholder images in e2e/.images, if missing */
  globalSetup: "./e2e/global-setup.ts",

  timeout: 60_000,
  expect: { timeout: 10_000 },

  /**
   * No retries: a flaky test is a bug to fix, not to hide.
   *
   * Notes:
   * + Timing tests use Playwright's clock (`page.clock`)
   * + Layout checks retry until the page settles
   */
  retries: 0,
  reporter: [["list"]],

  use: {
    baseURL,

    /* Optional: use a locally installed Chromium instead of Playwright's download */
    launchOptions: process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {},
  },

  /**
   * Servers (each is reused if it's already running):
   * + The Vite dev server
   * + The production build, served by `vite preview` (for the PWA tests)
   */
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
    /* Logs in once with the real login form, and every test reuses the session */
    { name: "setup", testMatch: /auth\.setup\.ts/ },

    {
      name: "chromium",
      testIgnore: /pwa\.spec\.ts/,
      use: { ...devices["Desktop Chrome"], storageState: "e2e/.auth/state.json" },
      dependencies: ["setup"],
    },

    /**
     * The installable app (service worker, manifest, share menu), only in the production build.
     * It has its own origin, so each test logs in by itself
     */
    {
      name: "pwa",
      testMatch: /pwa\.spec\.ts/,
      use: { ...devices["Desktop Chrome"], baseURL: previewURL },
    },
  ],
});

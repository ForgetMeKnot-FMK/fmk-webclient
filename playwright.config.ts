import { defineConfig, devices } from "@playwright/test";

const baseURL = process.env.PW_BASE_URL ?? "http://localhost:5173";

export default defineConfig({
  testDir: "e2e",
  // Makes the placeholder images (e2e/.images) when they are missing
  globalSetup: "./e2e/global-setup.ts",
  timeout: 60_000,
  expect: { timeout: 10_000 },
  // A few tests fail now and then under many parallel workers, and pass on a rerun: retried
  // (reported as "flaky") until that is looked into
  retries: 3,
  reporter: [["list"]],
  use: {
    baseURL,
    // Optional: point at a locally installed Chromium instead of Playwright's download
    launchOptions: process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {},
  },
  // Starts the Vite dev server (or reuses one that's already running)
  webServer: { command: "bun run dev", url: baseURL, reuseExistingServer: true },
  projects: [
    // Logs in once through the real login form; the session is reused by every test
    { name: "setup", testMatch: /auth\.setup\.ts/ },
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"], storageState: "e2e/.auth/state.json" },
      dependencies: ["setup"],
    },
  ],
});

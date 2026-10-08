# E2E tests (Playwright)

Runs the browser tests against `bun run dev`, with an in-memory mock of the Go API
(`mock-api.ts`). No backend or database is needed.

## Setup (once)

```bash
bun add -d @playwright/test
bunx playwright install chromium
```

Add to `package.json` scripts:

```json
"test:e2e": "playwright test"
```

Add to `.gitignore`:

```gitignore
e2e/.auth/
test-results/
playwright-report/
```

## Run

```bash
bun run test:e2e                 # everything (starts the dev server if needed)
bun run test:e2e -g "19\."       # one test by number
bun run test:e2e --ui            # interactive runner
```

The app URL is `PW_BASE_URL` when set, else `DEV_HTTPS_URL` (`.env`) on port
5173, else `http://localhost:5173`.

## How it works

- `auth.setup.ts` logs in once through the real login form (`FMK.auth.login`
  against the mock), then saves the cookie + `masterKey` for every other test.
- Each test gets a fresh, empty mock backend; `api.calls` records every request.
- Timing tests control the page's clock (`page.clock`) instead of waiting
  real time (tests 9 and 69). No test is retried: one that fails now and then
  is a bug.

## Assumptions about the app

- The master key is stored in localStorage under `masterKey`.
- Icon buttons keep their `title` attributes (`Pin`, `Unpin`, `Color`,
  `Close`, `Delete`, and the table menu's).

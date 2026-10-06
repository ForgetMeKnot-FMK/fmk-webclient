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

`PW_BASE_URL` overrides the app URL (default `http://localhost:5173`).

## How it works

- `auth.setup.ts` logs in once through the real login form (`FMK.auth.login`
  against the mock), then saves the cookie + `masterKey` for every other test.
- Each test gets a fresh, empty mock backend; `api.calls` records every request.
- Tests 9 and 20 are slow by design (they wait out the real autosave timings).

## Assumptions about the app

- The master key is stored in localStorage under `masterKey`.
- Icon buttons keep their `title` attributes (`Pin`, `Unpin`, `Color`,
  `Close`, `Delete`, and the table menu's).

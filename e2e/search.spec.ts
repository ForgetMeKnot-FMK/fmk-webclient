import type { Page } from "@playwright/test";
import { clientMasterKey, expect, test } from "./fixtures";
import { seed } from "./seed";

const KNOTS = [
  { title: "Lunch", category: "c1", labels: ["l1"] },
  { title: "Dal", category: "c2", tags: ["Recipe", "food"] },
  { title: "Piranesi", category: "c3", tags: ["books"] },
  { title: "Loose" },
];
const titles = async (page: Page) => (await page.locator(".card .card-title").allInnerTexts()).sort();
const expectTitles = (page: Page, want: string[]) => expect.poll(() => titles(page)).toEqual(want.sort());

test("52. search: Ctrl+K, #tags, plain words (also tags), category and label", async ({ page, api }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seed(page, api, KNOTS);
  const bar = page.locator("[data-knot-search]:visible");
  const input = bar.getByPlaceholder("Search, or #tag");

  await page.keyboard.press("ControlOrMeta+k");
  await expect(input).toBeFocused();
  await page.keyboard.type("#REC"); // tag prefix, any case
  await expectTitles(page, ["Dal"]);
  await page.screenshot({ path: "test-results/search.png", clip: { x: 0, y: 60, width: 1280, height: 320 } });

  await input.fill("body of"); // plain words: title and preview
  await expectTitles(page, ["Lunch", "Dal", "Piranesi", "Loose"]);
  await input.fill("books"); // a plain word also finds tags
  await expectTitles(page, ["Piranesi"]);
  await input.fill("#food dal");
  await expectTitles(page, ["Dal"]);

  // Escape clears the text
  await input.press("Escape");
  await expect(input).toHaveValue("");
  await expectTitles(page, ["Lunch", "Dal", "Piranesi", "Loose"]);

  // Narrow to a category (with its subcategories), then a label
  await bar.getByTitle("Search in a category or label").click();
  await bar.getByLabel("Category").selectOption({ label: "Life" });
  await expectTitles(page, ["Lunch", "Dal"]);
  await bar.getByLabel("Label").selectOption({ label: "Work" });
  await expectTitles(page, ["Lunch"]);
  await bar.getByRole("button", { name: "Clear search" }).click();
  await expectTitles(page, ["Lunch", "Dal", "Piranesi", "Loose"]);
});

test("53. phones: the search bar sits above the cards", async ({ page, api }) => {
  await page.setViewportSize({ width: 390, height: 760 });
  await seed(page, api, KNOTS);
  await page.locator("[data-knot-search]:visible").getByPlaceholder("Search, or #tag").fill("pira");
  await expectTitles(page, ["Piranesi"]);
  await page.screenshot({ path: "test-results/search-phone.png", clip: { x: 0, y: 0, width: 390, height: 360 } });
});

test("56. search with 200 knots: typing stays quick, with placeholders until the result", async ({ page, api }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/home");
  api.masterKey = await clientMasterKey(page);
  // Index rows only (no content): enough for the cards
  for (let i = 0; i < 200; i++) {
    const id = `p${i}`;
    const attrs = { color: null, pinned: i < 10, order: 1000 - i, title: `Note ${i}`, preview: `- item ${i}\n- more text here`, tags: [`t${i % 5}`], labels: [], category: null };
    api.knots.set(id, { id, revision: ++api.revision });
    api.attrs.set(id, { ...api.seal(attrs, "knot_attributes"), owner_id: "u1", key_version: 1, revision: ++api.revision, updated_at: new Date().toISOString() });
  }
  await page.goto("/knots");
  await expect(page.locator(".card", { hasText: "Note 0" })).toBeVisible({ timeout: 30_000 });
  // Virtualized: only the cards near the view are in the page
  expect(await page.locator(".card").count()).toBeLessThan(120);
  await page.evaluate(() => {
    const w = window as unknown as { slow: number[] };
    w.slow = [];
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) if (e.name === "keydown") w.slow.push(e.duration);
    }).observe({ type: "event", durationThreshold: 16 } as PerformanceObserverInit);
  });

  const input = page.locator("[data-knot-search]:visible input");
  await input.click();
  // Style work for the whole search (typing and the result). It was ~300 ms when cards were
  // measured one by one as they were added (one page restyle each)
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Performance.enable");
  const styleMs = async () =>
    1000 * ((await cdp.send("Performance.getMetrics")).metrics.find((m) => m.name === "RecalcStyleDuration")?.value ?? 0);
  const before = await styleMs();
  await page.keyboard.type("note 1", { delay: 50 });
  await expect(page.locator("[data-search-loading]")).toBeVisible(); // pending: placeholders
  await expect(page.locator("[data-search-loading]")).toBeHidden();
  expect((await styleMs()) - before).toBeLessThan(150);
  // Note 1, Note 10-19, Note 100-199: every rendered card matches, and the last one is reachable
  const titles = page.locator(".card .card-title");
  await expect.poll(async () => (await titles.allInnerTexts()).every((t) => /^Note 1/.test(t))).toBe(true);
  await page.locator(".drawer-content").evaluate((el) => (el.scrollTop = el.scrollHeight));
  await expect(page.locator(".card", { hasText: "Note 199" })).toBeVisible();
  // No keystroke took more than a few frames (it used to wait for the whole grid)
  const slowest = await page.evaluate(() => Math.max(0, ...(window as unknown as { slow: number[] }).slow));
  expect(slowest).toBeLessThan(60);
});

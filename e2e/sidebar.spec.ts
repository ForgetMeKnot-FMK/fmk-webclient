import type { Page } from "@playwright/test";
import { expect, longPress, test } from "./fixtures";
import { seed } from "./seed";

const titles = (page: Page) => page.locator(".card .card-title").allInnerTexts();
const sidebar = (page: Page) => page.locator("nav[aria-label=Filters]");

/* The breadcrumbs on screen (the header's on desktop, the one above the cards on phones) */
const crumbs = (page: Page) => page.locator("nav[aria-label=Breadcrumbs]:visible li").allInnerTexts();

const KNOTS = [
  { title: "Lunch", category: "c1", labels: ["l1"] },
  { title: "Dal", category: "c2", tags: ["recipe"], labels: ["l2"], color: "warning" },
  { title: "Piranesi", category: "c3" },
  { title: "Loose" },
];

test("49. sidebar: the category tree, labels, tags and Uncategorized filter the index (in the URL)", async ({ page, api }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seed(page, api, KNOTS);
  const nav = sidebar(page);
  const expectTitles = async (want: string[]) => expect.poll(async () => (await titles(page)).sort()).toEqual(want.sort());

  /* Collapsed to icons at first; the toggle expands it */
  await expect(nav.getByText("Baskets")).toBeHidden();
  await nav.getByTitle("Toggle sidebar").click();
  await expect(nav.getByText("Baskets")).toBeVisible();

  /* A parent category includes its subcategories */
  await nav.getByRole("link", { name: "Life" }).click();
  await expect(page).toHaveURL(/\?category=c1$/);
  await expectTitles(["Lunch", "Dal"]);
  await nav.getByRole("link", { name: "Food" }).click();
  await expectTitles(["Dal"]);
  await expect.poll(() => crumbs(page)).toEqual(["All knots", "Life", "Food"]);

  /* The drawer slides */
  await page.waitForTimeout(500);
  await page.screenshot({ path: "test-results/crumbs-category.png", clip: { x: 0, y: 60, width: 1280, height: 120 } });

  /* A crumb goes back up the tree */
  await page.locator("nav[aria-label=Breadcrumbs]").getByRole("link", { name: "Life" }).click();
  await expectTitles(["Lunch", "Dal"]);
  await nav.getByRole("link", { name: "Food" }).click();
  await nav.getByRole("link", { name: "Unsorted" }).click();
  await expectTitles(["Loose"]);
  await nav.getByRole("link", { name: "Work" }).click();
  await expectTitles(["Lunch"]);
  await expect.poll(() => crumbs(page)).toEqual(["All knots", "Ribbons", "Work"]);
  await nav.getByRole("link", { name: "recipe" }).click();
  await expectTitles(["Dal"]);

  /* The arrow folds a branch without changing the filter */
  await nav.locator("summary", { hasText: "Life" }).click({ position: { x: 200, y: 10 } });
  await expect(nav.getByRole("link", { name: "Food" })).toBeHidden();
  await expect(page).toHaveURL(/\?tag=recipe$/);

  /* Reload keeps the filter; All knots clears it */
  await page.reload();
  await expectTitles(["Dal"]);
  await page.getByTitle("Toggle sidebar").click();
  await sidebar(page).getByRole("link", { name: "All knots" }).click();
  await expectTitles(["Lunch", "Dal", "Piranesi", "Loose"]);

  /* The drawer slides */
  await page.waitForTimeout(500);
  await page.screenshot({ path: "test-results/sidebar-desktop.png" });
});

test("50. trash: deleted knots are listed there and can be restored", async ({ page, api }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seed(page, api, KNOTS);
  await longPress(page, page.locator(".card", { hasText: "Dal" }));
  await page.getByTitle("Delete").click();
  await page.getByRole("button", { name: "Cut loose" }).click();
  await expect(page.locator(".card", { hasText: "Dal" })).toHaveCount(0);

  await sidebar(page).getByRole("link", { name: "Trash" }).click();
  const item = page.locator("[data-trash-item]", { hasText: "Dal" });
  await expect(item).toBeVisible();
  await expect.poll(() => crumbs(page)).toEqual(["All knots", "Trash"]);

  /* The drawer slides */
  await page.waitForTimeout(500);
  await page.screenshot({ path: "test-results/sidebar-trash.png" });
  await item.getByRole("button", { name: "Restore" }).click();
  await expect(item).toHaveCount(0);
  await expect(page.getByText("The trash is empty. Nothing has been cut loose.")).toBeVisible();

  await sidebar(page).getByRole("link", { name: "All knots" }).click();
  await expect(page.locator(".card", { hasText: "Dal" })).toBeVisible();
  expect(api.find("POST", "/knot/k2/restore")).toHaveLength(1);
});

test("51. phones: the app bar button opens the sidebar; picking a filter closes it", async ({ page, api }) => {
  await page.setViewportSize({ width: 390, height: 760 });
  await seed(page, api, KNOTS);
  const nav = sidebar(page);
  await expect(nav).toBeHidden();
  await page.locator(".app-nav").getByTitle("Filters").click();
  await expect(nav.getByRole("link", { name: "Reading" })).toBeVisible();

  /* The drawer slides */
  await page.waitForTimeout(500);
  await page.screenshot({ path: "test-results/sidebar-phone.png" });
  await nav.getByRole("link", { name: "Reading" }).click();
  await expect(nav).toBeHidden();
  await expect.poll(() => titles(page)).toEqual(["Piranesi"]);
  await expect.poll(() => crumbs(page)).toEqual(["All knots", "Reading"]);
  await page.screenshot({ path: "test-results/crumbs-phone.png", clip: { x: 0, y: 0, width: 390, height: 300 } });
});

test("87. expanding the sidebar (fewer columns) keeps every card's height: no overlaps", async ({ page, api }) => {
  await page.setViewportSize({ width: 1400, height: 900 });

  /* Cards of different heights, most taller than a card's 160px before it is measured */
  const knots = Array.from({ length: 8 }, (_, i) => ({
    title: `Card ${i + 1}`,
    preview: Array.from({ length: 3 + i * 2 }, (_, l) => `- line ${l + 1}`).join("\n"),
  }));
  await seed(page, api, knots);
  const boxes = () =>
    page.locator(".card").evaluateAll((els) =>
      els.map((e) => {
        const r = e.getBoundingClientRect();
        return { x: Math.round(r.left), top: r.top, bottom: r.bottom };
      }),
    );

  /* Within each column, every card starts below the one above it */
  const overlaps = async () => {
    const byColumn = new Map<number, { top: number; bottom: number }[]>();
    for (const b of await boxes()) byColumn.set(b.x, [...(byColumn.get(b.x) ?? []), b]);
    return [...byColumn.values()].flatMap((col) =>
      col.sort((a, b) => a.top - b.top).slice(1).filter((b, i) => b.top < col[i]!.bottom),
    ).length;
  };
  const columns = async () => new Set((await boxes()).map((b) => b.x)).size;

  const before = await columns();
  expect(await overlaps()).toBe(0);
  await sidebar(page).getByTitle("Toggle sidebar").click();

  /* The sidebar takes a column's room */
  await expect.poll(columns).toBeLessThan(before);

  /* The cards glide to their new columns */
  await page.waitForTimeout(400);
  expect(await overlaps()).toBe(0);

  /* And back */
  await sidebar(page).getByTitle("Toggle sidebar").click();
  await expect.poll(columns).toBe(before);
  await page.waitForTimeout(400);
  expect(await overlaps()).toBe(0);
});

test("100. archive: knots leave the index, keep their category, and the search can bring them back", async ({ page, api }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seed(page, api, KNOTS);

  /* Archive "Dal" from its menu */
  const dal = page.locator(".card", { hasText: "Dal" }).first();
  await dal.hover();
  await dal.getByTitle("More").click();
  await dal.getByRole("button", { name: "Archive" }).click();
  await expect.poll(async () => (await titles(page)).sort()).toEqual(["Loose", "Lunch", "Piranesi"]);

  /* The archive view: only archived knots, with their category */
  await sidebar(page).locator("a[data-tip=Archive]").click();
  await expect(page).toHaveURL(/\?archive=1$/);
  expect(await crumbs(page)).toEqual(["All knots", "Archive"]);
  await expect.poll(() => titles(page)).toEqual(["Dal"]);
  await expect(page.locator(".card [data-category]")).toHaveText("Life / Food");

  /* Every card here is archived */
  await expect(page.locator(".card [data-archived]")).toHaveCount(0);

  /* Elsewhere, the search can include archived knots, or show only them */
  await sidebar(page).getByRole("link", { name: "All knots" }).click();
  await page.getByTitle(/Search in a basket/).filter({ visible: true }).click();
  const archive = page.getByLabel("Archive", { exact: true }).filter({ visible: true });
  await archive.selectOption("include");
  await expect.poll(async () => (await titles(page)).length).toBe(4);
  await expect(page.locator(".card", { hasText: "Dal" }).locator("[data-archived]")).toBeVisible();
  await archive.selectOption("only");
  await expect.poll(() => titles(page)).toEqual(["Dal"]);

  /* Unarchive from the selection bar */
  await longPress(page, page.locator(".card", { hasText: "Dal" }).first());
  await page.getByTitle("Unarchive").click();

  /* The header is back */
  await page.getByTitle(/Search in a basket/).filter({ visible: true }).click();
  await archive.selectOption("exclude");
  await expect.poll(async () => (await titles(page)).length).toBe(4);
});

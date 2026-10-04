import type { Page } from "@playwright/test";
import { expect, longPress, test } from "./fixtures";
import { seed } from "./seed";

const titles = (page: Page) => page.locator(".card .card-title").allInnerTexts();
const sidebar = (page: Page) => page.locator("nav[aria-label=Filters]");
// The breadcrumbs on screen (the header's on desktop, the one above the cards on phones)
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

  // Collapsed to icons at first; the toggle expands it
  await expect(nav.getByText("Categories")).toBeHidden();
  await nav.getByTitle("Toggle sidebar").click();
  await expect(nav.getByText("Categories")).toBeVisible();

  // A parent category includes its subcategories
  await nav.getByRole("link", { name: "Life" }).click();
  await expect(page).toHaveURL(/\?category=c1$/);
  await expectTitles(["Lunch", "Dal"]);
  await nav.getByRole("link", { name: "Food" }).click();
  await expectTitles(["Dal"]);
  await expect.poll(() => crumbs(page)).toEqual(["All knots", "Life", "Food"]);
  await page.waitForTimeout(500); // the drawer slides
  await page.screenshot({ path: "test-results/crumbs-category.png", clip: { x: 0, y: 60, width: 1280, height: 120 } });
  // A crumb goes back up the tree
  await page.locator("nav[aria-label=Breadcrumbs]").getByRole("link", { name: "Life" }).click();
  await expectTitles(["Lunch", "Dal"]);
  await nav.getByRole("link", { name: "Food" }).click();
  await nav.getByRole("link", { name: "Uncategorized" }).click();
  await expectTitles(["Loose"]);
  await nav.getByRole("link", { name: "Work" }).click();
  await expectTitles(["Lunch"]);
  await expect.poll(() => crumbs(page)).toEqual(["All knots", "Labels", "Work"]);
  await nav.getByRole("link", { name: "recipe" }).click();
  await expectTitles(["Dal"]);

  // The arrow folds a branch without changing the filter
  await nav.locator("summary", { hasText: "Life" }).click({ position: { x: 200, y: 10 } });
  await expect(nav.getByRole("link", { name: "Food" })).toBeHidden();
  await expect(page).toHaveURL(/\?tag=recipe$/);

  // Reload keeps the filter; All knots clears it
  await page.reload();
  await expectTitles(["Dal"]);
  await page.getByTitle("Toggle sidebar").click();
  await sidebar(page).getByRole("link", { name: "All knots" }).click();
  await expectTitles(["Lunch", "Dal", "Piranesi", "Loose"]);
  await page.waitForTimeout(500); // the drawer slides
  await page.screenshot({ path: "test-results/sidebar-desktop.png" });
});

test("50. trash: deleted knots are listed there and can be restored", async ({ page, api }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seed(page, api, KNOTS);
  await longPress(page, page.locator(".card", { hasText: "Dal" }));
  await page.getByTitle("Delete").click();
  await page.getByRole("button", { name: "Delete" }).last().click();
  await expect(page.locator(".card", { hasText: "Dal" })).toHaveCount(0);

  await sidebar(page).getByRole("link", { name: "Trash" }).click();
  const item = page.locator("[data-trash-item]", { hasText: "Dal" });
  await expect(item).toBeVisible();
  await expect.poll(() => crumbs(page)).toEqual(["All knots", "Trash"]);
  await page.waitForTimeout(500); // the drawer slides
  await page.screenshot({ path: "test-results/sidebar-trash.png" });
  await item.getByRole("button", { name: "Restore" }).click();
  await expect(item).toHaveCount(0);
  await expect(page.getByText("The trash is empty.")).toBeVisible();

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
  await page.waitForTimeout(500); // the drawer slides
  await page.screenshot({ path: "test-results/sidebar-phone.png" });
  await nav.getByRole("link", { name: "Reading" }).click();
  await expect(nav).toBeHidden();
  await expect.poll(() => titles(page)).toEqual(["Piranesi"]);
  await expect.poll(() => crumbs(page)).toEqual(["All knots", "Reading"]);
  await page.screenshot({ path: "test-results/crumbs-phone.png", clip: { x: 0, y: 0, width: 390, height: 300 } });
});

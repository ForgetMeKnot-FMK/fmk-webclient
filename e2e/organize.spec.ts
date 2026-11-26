import type { Page } from "@playwright/test";
import { card, expect, test } from "./fixtures";
import type { MockApi } from "./mock-api";
import { REGISTRY, seed, type Attrs } from "./seed";

const savedAttrs = (api: MockApi, id: string) => api.open(api.attrs.get(id)!, "knot_attributes") as Required<Attrs> & { pinned: boolean };
const userAttrs = (api: MockApi) => api.open(api.userAttrs!, "user_attributes") as typeof REGISTRY;
const menu = (page: Page, title: string) => {
  const c = card(page, title);
  return { open: async () => (await c.hover(), await c.locator("[title=More]").click()), content: c.locator("[data-knot-menu]") };
};

test("46. cards show the category, tags and label chips (+N after 3)", async ({ page, api }) => {
  await seed(page, api, [
    { title: "Dal", tags: ["recipe", "food"], labels: ["l1", "l2", "l3", "l4", "gone"], category: "c2" },
    { title: "Plain" },
  ]);
  const dal = card(page, "Dal");
  await expect(dal.locator("[data-category]")).toHaveText("Life / Food");
  await expect(dal.locator("[data-tags]")).toHaveText("#recipe#food");

  /* By name; an unknown id (a deleted label) is skipped */
  await expect(dal.locator("[data-labels] .knot-chip")).toHaveText(["Home", "Ideas", "Urgent", "+1"]);
  await expect(card(page, "Plain").locator("[data-category], [data-tags], [data-labels]")).toHaveCount(0);
  await page.screenshot({ path: "test-results/organize-cards.png" });
});

test("47. the card menu changes labels, category and tags; pinning keeps them", async ({ page, api }) => {
  await seed(page, api, [{ title: "Dal" }]);
  const m = menu(page, "Dal");

  /* Labels: tick one, create one */
  await m.open();
  await m.content.getByRole("button", { name: "Change ribbons" }).click();

  /* Work (sorted: Home, Ideas, Urgent, Work) */
  await m.content.getByRole("checkbox").nth(3).check();
  await m.content.getByPlaceholder("Enter ribbon name").fill("Errands");
  await m.content.getByPlaceholder("Enter ribbon name").press("Enter");
  await expect(card(page, "Dal").locator("[data-labels] .knot-chip")).toHaveText(["Errands", "Work"]);
  await page.screenshot({ path: "test-results/organize-menu.png" });

  /* Category: a new nested one */
  await m.content.getByTitle("Back").click();
  await m.content.getByRole("button", { name: "Change basket" }).click();
  await m.content.getByPlaceholder(/Find or create/).fill("life / dinner");
  await m.content.getByRole("button", { name: /Create/ }).click();
  await expect(card(page, "Dal").locator("[data-category]")).toHaveText("Life / dinner");

  /* Tags */
  await m.content.getByTitle("Back").click();
  await m.content.getByRole("button", { name: "Edit stitches" }).click();
  await m.content.getByPlaceholder("Add a stitch").fill("#recipe");
  await m.content.getByPlaceholder("Add a stitch").press("Enter");
  await expect(card(page, "Dal").locator("[data-tags]")).toHaveText("#recipe");

  const registry = userAttrs(api);
  expect(Object.values(registry.knots.labels).map((l) => l.name)).toContain("Errands");
  expect(Object.values(registry.knots.categories)).toContainEqual({ name: "dinner", parentId: "c1", order: 1 });

  /* Pinning saves all attributes again: nothing is lost */
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await card(page, "Dal").hover();
  await card(page, "Dal").locator("[title=Pin]").click();
  await expect.poll(() => savedAttrs(api, "k1").pinned).toBe(true);
  const saved = savedAttrs(api, "k1");
  expect(saved.tags).toEqual(["recipe"]);
  expect(saved.labels).toHaveLength(2);
  expect(registry.knots.categories[saved.category as keyof typeof registry.knots.categories]).toBeDefined();
});

test("48. Info shows the details and edits; on phones, the selection bar opens it", async ({ page, api }) => {
  await seed(page, api, [{ title: "Dal", tags: ["food"], labels: ["l2"], category: "c2" }]);
  const m = menu(page, "Dal");
  await m.open();
  await m.content.getByRole("button", { name: "Info" }).click();
  const info = page.locator("dialog[data-knot-info]");
  await expect(info).toBeVisible();
  await expect(info).toContainText("4 words");
  await expect(info.locator("dd").first()).not.toHaveText("…");
  await expect(info.locator("[data-section=category]")).toContainText("Life / Food");
  await page.screenshot({ path: "test-results/organize-info.png" });

  await info.getByTitle("Remove Home").click();
  await info.getByTitle("Remove #food").click();
  await info.locator("[data-section=tags]").getByRole("button", { name: "Edit" }).click();
  await info.getByPlaceholder("Add a stitch").fill("dinner");
  await info.getByPlaceholder("Add a stitch").press("Enter");
  await expect.poll(() => savedAttrs(api, "k1").tags).toEqual(["dinner"]);
  expect(savedAttrs(api, "k1").labels).toEqual([]);
  await info.getByTitle("Close").click();
  await expect(info).toBeHidden();
  await expect(card(page, "Dal").locator("[data-tags]")).toHaveText("#dinner");

  /* Phone: hold to select one knot, then the tags button */
  await page.setViewportSize({ width: 390, height: 760 });
  await card(page, "Dal").locator(".card-title").click({ modifiers: ["ControlOrMeta"] });
  await page.getByTitle("Ribbons & details").click();
  await expect(info).toBeVisible();
  await expect(info.locator("[data-section=category]")).toContainText("Life / Food");
  await page.screenshot({ path: "test-results/organize-info-phone.png" });
});

test("54. right-clicking a card opens its menu", async ({ page, api }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seed(page, api, [{ title: "Dal" }]);
  await card(page, "Dal").locator(".card-title").click({ button: "right" });
  const content = card(page, "Dal").locator("[data-knot-menu]");
  await expect(content.getByRole("button", { name: "Change ribbons" })).toBeVisible();
  await content.getByRole("button", { name: "Info" }).click();
  await expect(page.locator("dialog[data-knot-info]")).toBeVisible();
});

test("99. the editor shows the knot's category, labels and tags, and its ⋮ menu changes them", async ({ page, api }) => {
  await seed(page, api, [{ title: "Dal", tags: ["food"], labels: ["l2"], category: "c2" }]);
  await card(page, "Dal").locator(".card-title").click();
  const line = page.locator("[data-editor-taxonomy]");
  await expect(line).toContainText("Life / Food");
  await expect(line.locator(".knot-chip")).toHaveText(["Home"]);
  await expect(line).toContainText("#food");

  await page.getByTitle("More").click();
  const content = page.locator("[data-knot-menu]");

  /* Not in the editor */
  await expect(content.getByRole("button", { name: "Info" })).toHaveCount(0);
  await content.getByRole("button", { name: "Change ribbons" }).click();

  /* Work */
  await content.getByRole("checkbox").nth(3).check();
  await expect(line.locator(".knot-chip")).toHaveText(["Home", "Work"]);

  /* Saved with the knot (on leaving here) */
  await page.getByTitle("Close").last().click();
  await expect.poll(() => savedAttrs(api, "k1").labels.sort()).toEqual(["l1", "l2"]);
});

test("101. labels and categories can be renamed, recolored, moved and deleted", async ({ page, api }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seed(page, api, [{ title: "Dal", labels: ["l2"], category: "c2" }]);
  const nav = page.locator("nav[aria-label=Filters]");
  await nav.getByTitle("Toggle sidebar").click();

  /* Labels: rename, a name in use is refused, recolor, delete (asks on the same button) */
  await nav.getByTitle("Edit ribbons").click();
  const dialog = page.locator("[data-taxonomy-dialog]");
  const row = (name: string) => dialog.locator("[data-row]", { has: page.locator(`input[value="${name}"]`) });
  await row("Home").getByLabel("Name").fill("House");
  await row("Home").getByLabel("Name").press("Enter");
  await expect(card(page, "Dal").locator(".knot-chip")).toHaveText(["House"]);
  await row("Work").getByLabel("Name").fill("house");
  await row("Work").getByLabel("Name").press("Enter");
  await expect(page.locator("[data-toast]")).toContainText('already a ribbon "house"');
  await expect(row("Work").getByLabel("Name")).toHaveValue("Work");
  await row("House").getByTitle("Color").click();
  await row("House").getByTitle("success").click();
  await expect.poll(() => userAttrs(api).knots.labels.l2).toEqual({ name: "House", color: "success" });
  await row("Ideas").getByTitle("Delete").click();
  await row("Ideas").getByTitle("Delete it").click();
  await expect.poll(() => Object.keys(userAttrs(api).knots.labels)).not.toContain("l4");
  await dialog.getByTitle("Close").click();

  /* Categories: move Food to the top, rename it, delete Life */
  await nav.getByTitle("Edit baskets").click();
  await row("Food").getByLabel("Inside").selectOption({ label: "Top level" });
  await expect(card(page, "Dal").locator("[data-category]")).toHaveText("Food");
  await row("Food").getByLabel("Name").fill("Meals");
  await row("Food").getByLabel("Name").press("Enter");
  await expect(card(page, "Dal").locator("[data-category]")).toHaveText("Meals");
  await row("Life").getByTitle("Delete").click();
  await row("Life").getByTitle("Delete it").click();
  await expect.poll(() => Object.keys(userAttrs(api).knots.categories).sort()).toEqual(["c2", "c3"]);
});

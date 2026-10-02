import { editor, expect, showMarkdownPreview, test } from "./fixtures";

const cm = (page: import("@playwright/test").Page) => page.locator(".cm-content");

test.beforeEach(async ({ page }) => {
  await page.goto("/editor");
  await editor(page).click();
  await page.keyboard.type("Hello\nworld");
});

test("2. rich ↔ plain mode stay in sync", async ({ page }) => {
  await showMarkdownPreview(page);
  await page.getByRole("tab", { name: /^Plain/ }).click();
  await expect(cm(page)).toContainText("Hello");
  await page.locator(".cm-content").click();
  await page.keyboard.press("Escape"); // make sure we're in normal mode
  await page.keyboard.press("G");
  await page.keyboard.press("o");
  await page.keyboard.type("- from plain");
  await page.keyboard.press("Escape");
  await expect(page.locator("pre")).toContainText("- from plain");
  await page.getByRole("tab", { name: /^Rich/ }).click();
  await expect(editor(page)).toContainText("from plain");
});

test("3. vim a / i / A enter insert mode and append", async ({ page }) => {
  await page.getByRole("tab", { name: /^Plain/ }).click();
  await page.getByRole("button", { name: "Vim" }).click();
  await page.locator(".cm-line").first().click({ position: { x: 1, y: 5 } }); // focus, cursor at line start
  for (const [key, ch] of [["a", "X"], ["i", "Y"], ["A", "Z"]] as const) {
    await page.keyboard.press(key);
    await expect(page.locator(".cm-vim-panel")).toContainText("INSERT");
    await page.keyboard.type(ch);
    await page.keyboard.press("Escape");
    await expect(page.locator(".cm-vim-panel")).toContainText("NORMAL");
  }
  // a: after "H"; i: before the cursor; A: end of line
  await expect(page.locator(".cm-line").first()).toHaveText("HYXelloZ");
  await expect(cm(page)).not.toContainText("\u0000");
});

test("4. VS Code ↔ Vim keybindings switch", async ({ page }) => {
  await page.getByRole("tab", { name: /^Plain/ }).click();
  await page.getByRole("button", { name: "VS Code" }).click();
  await expect(page.locator(".cm-vim-panel")).toHaveCount(0);
  await page.locator(".cm-line").first().click();
  await page.keyboard.press("Alt+ArrowDown"); // move line down
  await expect(page.locator(".cm-line").first()).not.toContainText("Hello");
  await page.getByRole("button", { name: "Vim" }).click();
  await expect(page.locator(".cm-vim-panel")).toBeVisible();
});

test("5. split pane divider drags (side by side and stacked)", async ({ page }) => {
  await page.getByRole("button", { name: "Preview" }).click();
  const panes = page.locator(".splitpanes__pane");
  await expect(panes).toHaveCount(2);
  await page.waitForTimeout(300); // let the new pane settle
  const drag = async (dx: number, dy: number) => {
    const s = (await page.locator(".splitpanes__splitter").boundingBox())!;
    await page.mouse.move(s.x + s.width / 2, s.y + s.height / 2);
    await page.mouse.down();
    await page.mouse.move(s.x + s.width / 2 + dx, s.y + s.height / 2 + dy, { steps: 10 });
    await page.mouse.up();
  };
  const w0 = (await panes.first().boundingBox())!.width;
  await drag(-200, 0);
  expect((await panes.first().boundingBox())!.width).toBeLessThan(w0 - 100);

  await page.setViewportSize({ width: 500, height: 900 });
  await page.waitForTimeout(300);
  const h0 = (await panes.first().boundingBox())!.height;
  await drag(0, -150);
  expect((await panes.first().boundingBox())!.height).toBeLessThan(h0 - 80);
});

test("6. themes restyle the app and split panes", async ({ page }) => {
  await page.getByRole("button", { name: "Preview" }).click();
  const base = () => page.evaluate(() => getComputedStyle(document.body).getPropertyValue("--color-base-100"));
  const before = await base();
  for (const theme of ["dracula", "synthwave"]) {
    // DaisyUI theme controller: checking the radio applies the theme
    await page.locator(`input.theme-controller[value=${theme}]`).evaluate((el) => (el as HTMLInputElement).click());
    await expect.poll(base).not.toBe(before);
    const splitterBg = await page
      .locator(".splitpanes__splitter")
      .evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(splitterBg).toBe("rgba(0, 0, 0, 0)"); // no hardcoded white splitter
  }
});

test("7. spellcheck is off in code blocks", async ({ page }) => {
  await page.keyboard.press("Enter");
  await page.keyboard.type("```js ");
  await page.keyboard.type("constt fooo = 1");
  const blocks = page.locator(".vizel-code-block");
  await expect(blocks).toHaveCount(1);
  await expect(blocks.first()).toHaveAttribute("spellcheck", "false");
});

test.describe("22. visualizer copy", () => {
  test.use({ permissions: ["clipboard-read", "clipboard-write"] });
  test("copies the current JSON / Markdown", async ({ page }) => {
    await showMarkdownPreview(page);
    await page.getByRole("button", { name: /copy/i }).click();
    const clipboard = () => page.evaluate(() => navigator.clipboard.readText());
    await expect.poll(clipboard).toContain("Hello"); // copying is async
    expect(await clipboard()).not.toContain('"type"'); // Markdown, not JSON
  });
});

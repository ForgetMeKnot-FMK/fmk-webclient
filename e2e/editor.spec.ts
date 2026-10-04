import { editor, expect, newKnot, showMarkdownPreview, test } from "./fixtures";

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

test("30. long knots: header and toolbar stay visible, only the contents scroll", async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 600 });
  for (let i = 0; i < 40; i++) await page.keyboard.type(`\nline ${i}`);
  const header = page.locator("[title=Close]");
  const toolbar = page.getByRole("button", { name: "Undo" });
  const y = async () => [(await header.boundingBox())!.y, (await toolbar.boundingBox())!.y];
  const before = await y();
  await page.keyboard.press("ControlOrMeta+End");
  await page.mouse.wheel(0, 2000);
  await page.waitForTimeout(200);
  expect(await y()).toEqual(before);
  await expect(page.locator(".ProseMirror p").last()).toBeInViewport();

  await page.getByRole("tab", { name: /^Plain/ }).click();
  await page.locator(".cm-content").click();
  await page.keyboard.press("G"); // vim: last line
  await page.waitForTimeout(200);
  expect((await header.boundingBox())!.y).toBe(before[0]);
  await expect(page.locator(".cm-line").last()).toBeInViewport();
});

test("31. the formatting toolbar collapses: open on desktop, collapsed on phones", async ({ page }) => {
  const undo = page.getByRole("button", { name: "Undo" });
  await expect(undo).toBeVisible();
  await page.locator("[title='Hide toolbar']").click();
  await expect(undo).toHaveCount(0);
  await page.locator("[title='Show toolbar']").click();
  await expect(undo).toBeVisible();

  await page.setViewportSize({ width: 360, height: 700 });
  await page.goto("/editor");
  await expect(editor(page)).toBeVisible();
  await expect(undo).toHaveCount(0);
  await page.locator("[title='Show toolbar']").click();
  await expect(undo).toBeVisible();
});

test("35. the drag handle stays hidden until a block is hovered", async ({ page }) => {
  await page.goto("/editor");
  await expect(editor(page)).toBeVisible();
  await page.mouse.move(5, 5); // away from the editor
  const handle = page.locator(".vizel-drag-handle");
  await expect(handle).toBeHidden(); // not parked at the top-left before the first hover

  await editor(page).click();
  await page.keyboard.type("First block");
  await editor(page).locator("p").first().hover();
  await expect(handle).toBeVisible();
  const p = (await editor(page).locator("p").first().boundingBox())!;
  const h = (await handle.boundingBox())!;
  expect(Math.abs(h.y + h.height / 2 - (p.y + p.height / 2))).toBeLessThan(p.height); // beside the block
  expect(h.x).toBeLessThan(p.x);
});

test.describe("40. plain editor keymap: per-device default, remembered once switched", () => {
  const stored = (page: import("@playwright/test").Page) =>
    page.evaluate(() => localStorage.getItem("plainEditorVim"));
  const active = (page: import("@playwright/test").Page) => page.locator(".join .btn-active").innerText();

  test("mouse: Vim by default", async ({ page }) => {
    await page.getByRole("tab", { name: /^Plain/ }).click();
    expect(await active(page)).toBe("Vim");
    await page.getByRole("button", { name: "Vim" }).click(); // re-picking the default stores nothing
    expect(await stored(page)).toBeNull();

    await page.getByRole("button", { name: "VS Code" }).click();
    expect(await stored(page)).toBe("false");
    await page.reload();
    await page.getByRole("tab", { name: /^Plain/ }).click();
    expect(await active(page)).toBe("VS Code");
    await expect(page.locator(".cm-vim-panel")).toHaveCount(0);
  });

  test.describe("touch", () => {
    test.use({ hasTouch: true, isMobile: true, viewport: { width: 412, height: 860 } });
    test("VS Code by default; a switch to Vim is remembered", async ({ page }) => {
      await page.getByRole("tab", { name: /^Plain/ }).click();
      expect(await active(page)).toBe("VS Code");
      expect(await stored(page)).toBeNull();

      await page.getByRole("button", { name: "Vim" }).click();
      expect(await stored(page)).toBe("true");
      await page.reload();
      await page.getByRole("tab", { name: /^Plain/ }).click();
      expect(await active(page)).toBe("Vim");
    });
  });
});

test("41. the last editor used (rich / plain) is the one knots open in", async ({ page, api }) => {
  const stored = () => page.evaluate(() => localStorage.getItem("preferredEditor"));
  const plain = page.getByRole("tab", { name: /^Plain/ });
  expect(await stored()).toBeNull(); // rich by default, nothing stored
  await newKnot(page, api, "Opened in plain\nbody"); // (typed in rich)

  await plain.click();
  expect(await stored()).toBe("plain");
  await page.goto("/editor");
  await expect(plain).toHaveClass(/tab-active/); // a new knot opens in plain
  await expect(page.locator(".cm-content")).toBeVisible();
  await page.goto("/editor/k1");
  await expect(page.locator(".cm-content")).toContainText("Opened in plain"); // so does an existing one

  await page.getByRole("tab", { name: /^Rich/ }).click();
  expect(await stored()).toBe("rich");
  await page.reload();
  await expect(editor(page)).toContainText("Opened in plain");
  await expect(page.getByRole("tab", { name: /^Rich/ })).toHaveClass(/tab-active/);
});

test("42. task lists: the drag handle sits left of the checkbox, which stays clickable", async ({ page }) => {
  await page.keyboard.press("Enter");
  await page.keyboard.type("[ ] first item\nsecond item");
  const item = editor(page).locator("li.vizel-task-item").first();
  const checkbox = item.locator("input[type=checkbox]");
  await item.hover();
  const handle = page.locator(".vizel-drag-handle");
  await expect(handle).toBeVisible();
  const h = (await handle.boundingBox())!;
  const c = (await checkbox.boundingBox())!;
  expect(h.x + h.width).toBeLessThanOrEqual(c.x + 1); // beside it, not on top
  // Lined up with a paragraph's start, like any other block
  const p = (await editor(page).locator("p").first().boundingBox())!;
  expect(Math.abs(c.x - p.x)).toBeLessThan(2);
  // Vertically centered on the item's first text line
  const line = (await item.locator("p").boundingBox())!;
  const lineHeight = await item.locator("p").evaluate((el) => parseFloat(getComputedStyle(el).lineHeight));
  expect(Math.abs(c.y + c.height / 2 - (line.y + lineHeight / 2))).toBeLessThan(1.5);

  await checkbox.click();
  await expect(item).toHaveAttribute("data-checked", "true");
});

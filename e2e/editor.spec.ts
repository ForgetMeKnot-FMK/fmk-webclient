import { editor, expect, newKnot, showMarkdownPreview, test } from "./fixtures";

const cm = (page: import("@playwright/test").Page) => page.locator(".cm-content");

/* Plain mode's text, once it has loaded (it loads the first time it's opened) */
async function plainText(page: import("@playwright/test").Page) {
  await expect(cm(page)).toBeVisible();
  return cm(page).locator(".cm-line").allTextContents().then((l) => l.join("\n"));
}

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

  /* Make sure we're in normal mode */
  await page.keyboard.press("Escape");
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

  /* Focus, cursor at line start */
  await page.locator(".cm-line").first().click({ position: { x: 1, y: 5 } });
  for (const [key, ch] of [["a", "X"], ["i", "Y"], ["A", "Z"]] as const) {
    await page.keyboard.press(key);
    await expect(page.locator(".cm-vim-panel")).toContainText("INSERT");
    await page.keyboard.type(ch);
    await page.keyboard.press("Escape");
    await expect(page.locator(".cm-vim-panel")).toContainText("NORMAL");
  }

  /* a: after "H"; i: before the cursor; A: end of line */
  await expect(page.locator(".cm-line").first()).toHaveText("HYXelloZ");
  await expect(cm(page)).not.toContainText("\u0000");
});

test("4. VS Code ↔ Vim keybindings switch", async ({ page }) => {
  await page.getByRole("tab", { name: /^Plain/ }).click();
  await page.getByRole("button", { name: "VS Code" }).click();
  await expect(page.locator(".cm-vim-panel")).toHaveCount(0);
  await page.locator(".cm-line").first().click();

  /* Move line down */
  await page.keyboard.press("Alt+ArrowDown");
  await expect(page.locator(".cm-line").first()).not.toContainText("Hello");
  await page.getByRole("button", { name: "Vim" }).click();
  await expect(page.locator(".cm-vim-panel")).toBeVisible();
});

test("5. split pane divider drags (side by side and stacked)", async ({ page }) => {
  await page.getByRole("button", { name: "Preview" }).click();
  const panes = page.locator(".splitpanes__pane");
  await expect(panes).toHaveCount(2);

  /* Let the new pane settle */
  await page.waitForTimeout(300);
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
    /* DaisyUI theme controller: checking the radio applies the theme */
    await page.locator(`input.theme-controller[value=${theme}]`).evaluate((el) => (el as HTMLInputElement).click());
    await expect.poll(base).not.toBe(before);
    const splitterBg = await page
      .locator(".splitpanes__splitter")
      .evaluate((el) => getComputedStyle(el).backgroundColor);

    /* No hardcoded white splitter */
    expect(splitterBg).toBe("rgba(0, 0, 0, 0)");
  }
});

test("7. spellcheck is off in code blocks", async ({ page }) => {
  await page.keyboard.press("Enter");
  await page.keyboard.type("```js ");
  await page.keyboard.type("constt fooo = 1");
  const blocks = editor(page).locator("pre");
  await expect(blocks).toHaveCount(1);
  await expect(blocks.first()).toHaveAttribute("spellcheck", "false");
});

test.describe("22. visualizer copy", () => {
  test.use({ permissions: ["clipboard-read", "clipboard-write"] });
  test("copies the current JSON / Markdown", async ({ page }) => {
    await showMarkdownPreview(page);
    await page.getByRole("button", { name: /copy/i }).click();
    const clipboard = () => page.evaluate(() => navigator.clipboard.readText());

    /* Copying is async */
    await expect.poll(clipboard).toContain("Hello");

    /* Markdown, not JSON */
    expect(await clipboard()).not.toContain('"type"');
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

  /* Vim: last line */
  await page.keyboard.press("G");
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

test.describe("40. plain editor keymap: per-device default, remembered once switched", () => {
  const stored = (page: import("@playwright/test").Page) =>
    page.evaluate(() => localStorage.getItem("plainEditorVim"));
  const active = (page: import("@playwright/test").Page) => page.locator(".join .btn-active").innerText();

  test("mouse: Vim by default", async ({ page }) => {
    await page.getByRole("tab", { name: /^Plain/ }).click();
    expect(await active(page)).toBe("Vim");

    /* Re-picking the default stores nothing */
    await page.getByRole("button", { name: "Vim" }).click();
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

  /* Rich by default, nothing stored */
  expect(await stored()).toBeNull();

  /* Typed in rich */
  await newKnot(page, api, "Opened in plain\nbody");

  await plain.click();
  expect(await stored()).toBe("plain");
  await page.goto("/editor");

  /* A new knot opens in plain */
  await expect(plain).toHaveClass(/tab-active/);
  await expect(page.locator(".cm-content")).toBeVisible();
  await page.goto("/editor/k1");

  /* So does an existing one */
  await expect(page.locator(".cm-content")).toContainText("Opened in plain");

  await page.getByRole("tab", { name: /^Rich/ }).click();
  expect(await stored()).toBe("rich");
  await page.reload();
  await expect(editor(page)).toContainText("Opened in plain");
  await expect(page.getByRole("tab", { name: /^Rich/ })).toHaveClass(/tab-active/);
});

test("42. task lists: the checkbox sits on the item's first line and stays clickable", async ({ page }) => {
  await page.keyboard.press("Enter");
  await page.keyboard.type("[ ] first item\nsecond item");
  const item = editor(page).locator("li[data-checked]").first();
  const checkbox = item.locator("input[type=checkbox]");

  /* Lined up with a paragraph's start, like any other block */
  const c = (await checkbox.boundingBox())!;
  const p = (await editor(page).locator("p").first().boundingBox())!;
  expect(Math.abs(c.x - p.x)).toBeLessThan(2);

  /* On the same line as its text, not above it */
  const line = (await item.locator("p").boundingBox())!;
  expect(c.y + c.height / 2).toBeGreaterThan(line.y);
  expect(c.y + c.height / 2).toBeLessThan(line.y + line.height);

  await checkbox.click();
  await expect(item).toHaveAttribute("data-checked", "true");
});

test("75. the table menu adds and deletes rows and columns, and the table saves as Markdown", async ({ page, api }) => {
  await page.getByTitle("Insert table").click();
  await page.getByRole("button", { name: "Insert 3 × 3 table" }).click();
  const table = editor(page).locator("table");
  await expect(table.locator("tr")).toHaveCount(3);
  const menu = page.getByTitle("Add row below");

  /* Shown while the cursor is in a table */
  await expect(menu).toBeVisible();
  await menu.click();
  await expect(table.locator("tr")).toHaveCount(4);
  await page.getByTitle("Add column right").click();
  await expect(table.locator("tr").first().locator("th")).toHaveCount(4);
  await page.getByTitle("Delete column").click();
  await expect(table.locator("tr").first().locator("th")).toHaveCount(3);
  await page.getByTitle("Delete row").click();
  await expect(table.locator("tr")).toHaveCount(3);

  await page.keyboard.press("ControlOrMeta+s");
  await expect.poll(() => api.knots.size).toBe(1);
  await expect.poll(() => page.evaluate(() => (window as unknown as { editor: { getMarkdown(): string } }).editor.getMarkdown())).toMatch(/^\| .* \|\n\| -{3,} \|/m);

  /* Outside the table, the menu goes away */
  await editor(page).locator("p").first().click();
  await expect(page.getByTitle("Add row below")).toBeHidden();
});

test("76. what is written is saved as written: Plain text exactly, and Rich keeps every feature", async ({ page, api }) => {
  const written = [
    "# Kept", "", "* star bullets", "", "**bold** ++under++ ==marked== $x^2$", "",
    "- [x] done", "", "| A | B |", "|---|---|", "| 1 | 2 |", "", "$$", "E = mc^2", "$$",
  ].join("\n");
  await page.getByRole("tab", { name: /^Plain/ }).click();
  await page.getByRole("button", { name: "VS Code" }).click();
  await cm(page).click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.insertText(written);
  await page.keyboard.press("ControlOrMeta+s");
  await expect.poll(() => api.knots.size).toBe(1);

  /* Saved exactly as typed, also after a mode switch (Rich would write "-" bullets) */
  await page.getByRole("tab", { name: /^Rich/ }).click();
  await page.getByRole("tab", { name: /^Plain/ }).click();
  await page.reload();
  await expect.poll(() => cm(page).locator(".cm-line").allTextContents().then((l) => l.join("\n"))).toBe(written);

  /* An edit in Rich saves the editor's Markdown: every feature is still there */
  await page.getByRole("tab", { name: /^Rich/ }).click();
  await editor(page).locator("h1").click();
  await page.keyboard.press("End");
  await page.keyboard.type("!");
  await page.keyboard.press("ControlOrMeta+s");
  await page.waitForTimeout(500);
  await page.reload();
  await page.getByRole("tab", { name: /^Plain/ }).click();
  const md = await plainText(page);
  for (const kept of ["# Kept!", "**bold**", "++under++", "==marked==", "$x^2$", "- [x] done", "| 1 ", "E = mc^2"])
    expect(md).toContain(kept);
});

test("77. the Fold button toggles: a second click removes the section and keeps its text", async ({ page }) => {
  const fold = page.getByTitle("Collapsible section");
  await fold.click();
  await page.keyboard.type("Summary");
  await expect(editor(page).locator("[data-type=details]")).toHaveCount(1);
  await expect(fold).toHaveClass(/btn-active/);
  await fold.click();
  await expect(editor(page).locator("[data-type=details]")).toHaveCount(0);
  await expect(editor(page)).toContainText("Summary");

  /* The folded body is back too */
  await expect(editor(page)).toContainText("world");
});

test("78. a knot's title is the text of its first line, without any Markdown marks", async ({ page, api }) => {
  const titleOf = (md: string) =>
    page.evaluate((m) => (window as unknown as { FMK: { crypto: { titleOf(md: string): string } } }).FMK.crypto.titleOf(m), md);
  const cases: [string, string][] = [
    ["# Groceries\n\n- Eggs", "Groceries"],
    ["> A quote first\nmore", "A quote first"],
    ["- [ ] task first", "task first"],
    ["**Big** *news* ==marked== ++under++ `code`", "Big news marked under code"],
    ["[a link](https://example.com) text", "a link text"],
    ["Math $x^2$, price $5 and $6", "Math x^2, price $5 and $6"],
    ["```js\nconst a = 1;\n```\n\nAfter code", "After code"],
    [":::details\n:::detailsSummary\nMore\n:::", "More"],
    ["Title\nbody line", "Title"],
  ];
  for (const [md, title] of cases) expect(await titleOf(md)).toBe(title);

  /* The editor and the card show it */
  await editor(page).press("ControlOrMeta+a");
  await page.keyboard.type("> Quoted title\n");
  await page.keyboard.press("ControlOrMeta+s");
  await expect(page.locator(".card-title").first()).toHaveText("Quoted title");
  await expect.poll(() => api.attrs.size).toBe(1);
});

test("79. the Table button offers sizes; rows include the heading, and the menu closes", async ({ page }) => {
  const sizes = page.getByRole("button", { name: /^Insert \d × \d table$/ });
  await page.getByTitle("Insert table").click();
  expect(await sizes.evaluateAll((bs) => bs.map((b) => b.getAttribute("aria-label")))).toEqual(
    ["2 × 2", "3 × 3", "2 × 3", "3 × 2", "2 × 4", "3 × 4"].map((d) => `Insert ${d} table`),
  );
  await page.getByRole("button", { name: "Insert 2 × 4 table" }).click();
  const table = editor(page).locator("table");

  /* The heading and one row */
  await expect(table.locator("tr")).toHaveCount(2);
  await expect(table.locator("th")).toHaveCount(4);

  /* Closed after picking */
  await expect(sizes.first()).toBeHidden();

  /* A click elsewhere, or Escape, closes it too */
  await page.getByTitle("Insert table").click();
  await expect(sizes.first()).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(sizes.first()).toBeHidden();
  await page.getByTitle("Insert table").click();

  /* In the editor, away from the menu */
  await page.mouse.click(1200, 650);
  await expect(sizes.first()).toBeHidden();
});

test("88. single newlines stay line breaks after an edit in Rich, and are saved as plain newlines", async ({ page, api }) => {
  const written = ["Shopping", "", "Milk", "Eggs", "", "> one", "> two"].join("\n");
  await page.getByRole("tab", { name: /^Plain/ }).click();
  await page.getByRole("button", { name: "VS Code" }).click();
  await cm(page).click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.insertText(written);

  /* Shown as two lines in Rich, not "Milk Eggs" */
  await page.getByRole("tab", { name: /^Rich/ }).click();
  await expect(editor(page).locator("p", { hasText: "Milk" }).locator("br")).toHaveCount(1);

  /* An edit in Rich keeps them, as plain newlines (not Markdown's "  \n") */
  await editor(page).locator("p", { hasText: "Shopping" }).click();
  await page.keyboard.press("End");
  await page.keyboard.type("!");
  await page.keyboard.press("ControlOrMeta+s");
  await expect.poll(() => api.knots.size).toBe(1);
  await page.getByRole("tab", { name: /^Plain/ }).click();
  const md = await plainText(page);
  expect(md).toContain("Milk\nEggs");
  expect(md).toMatch(/> one\n> two/);
  expect(md).not.toMatch(/ {2}$/m);
});

test("90. Delete in the editor's ⋮ menu asks first, saves what's typed, deletes the knot and goes back", async ({ page, api }) => {
  const openDelete = async () => {
    await page.getByTitle("More").click();
    await page.locator("[data-knot-menu]").getByRole("button", { name: "Delete" }).click();
  };
  await openDelete();
  const dialog = page.locator("dialog[open]");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(page).toHaveURL(/\/editor/);

  await openDelete();
  await dialog.getByRole("button", { name: "Cut loose" }).click();
  await expect(page).toHaveURL(/\/knots$/);

  /* Typed but not saved yet: saved first, then deleted */
  expect(api.summary().filter((c) => !c.startsWith("GET"))).toEqual(["POST /knot", "POST /knot/k1/attr", "DELETE /knot/k1"]);
  await expect(page.locator(".card")).toHaveCount(0);
  expect(api.trash.has("k1")).toBe(true);
});

test("91. Plain mode's line numbers can be turned off: no gutter at all, remembered", async ({ page }) => {
  await page.getByRole("tab", { name: /^Plain/ }).click();
  const toggle = page.getByTitle("Line numbers");
  await expect(page.locator(".cm-gutters")).toHaveCount(1);
  await expect(page.locator(".cm-lineNumbers")).toHaveCount(1);
  await expect(page.locator(".cm-foldGutter")).toHaveCount(1);
  await expect(toggle).toHaveClass(/btn-active/);

  await toggle.click();
  await expect(page.locator(".cm-gutters")).toHaveCount(0);
  await page.reload();
  await page.getByRole("tab", { name: /^Plain/ }).click();
  await expect(page.locator(".cm-content")).toBeVisible();
  await expect(page.locator(".cm-gutters")).toHaveCount(0);
  await expect(toggle).not.toHaveClass(/btn-active/);

  await toggle.click();
  await expect(page.locator(".cm-lineNumbers")).toHaveCount(1);
});

test.describe("95. touch", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 412, height: 860 } });
  test("opening Plain mode doesn't focus it (no keyboard popping up)", async ({ page }) => {
    await page.getByRole("tab", { name: /^Plain/ }).click();
    await expect(page.locator(".cm-content")).toBeVisible();
    expect(await page.evaluate(() => !!document.activeElement?.closest(".cm-editor"))).toBe(false);
  });
});

test("96. Plain reaches Rich a moment after typing, and at once when switching back", async ({ page }) => {
  await page.getByRole("tab", { name: /^Plain/ }).click();
  await page.getByRole("button", { name: "VS Code" }).click();
  await cm(page).click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.type("\n\nTyped in plain");

  /* Right away: Rich has it (the switch brings it in), not just after the pause */
  await page.getByRole("tab", { name: /^Rich/ }).click();
  await expect(editor(page)).toContainText("Typed in plain");
});

test("97. switching modes keeps the cursor's place", async ({ page }) => {
  /* Rich → Plain: the cursor is at the end of "world" */
  await page.getByRole("tab", { name: /^Plain/ }).click();
  await page.getByRole("button", { name: "VS Code" }).click();
  await page.keyboard.type("!");
  await expect(page.locator(".cm-line").last()).toHaveText("world!");

  /* Plain → Rich: after "Hello" */
  await page.keyboard.press("ControlOrMeta+Home");
  await page.keyboard.press("End");
  await page.getByRole("tab", { name: /^Rich/ }).click();

  /* Tiptap focuses on the next frame */
  await expect(editor(page)).toBeFocused();
  await page.keyboard.type("?");
  await expect(editor(page).locator("p").first()).toHaveText("Hello?");
});

test("98. an edit in Rich keeps the other blocks as written", async ({ page, api }) => {
  await page.getByRole("tab", { name: /^Plain/ }).click();
  await page.getByRole("button", { name: "VS Code" }).click();
  await cm(page).click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.insertText("* star\n* list\n\n__Bold__ text\n\nEdit me");
  await page.getByRole("tab", { name: /^Rich/ }).click();
  await editor(page).locator("p", { hasText: "Edit me" }).click();
  await page.keyboard.press("End");
  await page.keyboard.type("!");
  await page.keyboard.press("ControlOrMeta+s");
  await expect.poll(() => api.knots.size).toBe(1);
  await page.getByRole("tab", { name: /^Plain/ }).click();
  const md = await plainText(page);

  /* The editor would write "- star" and "**Bold**": only the edited block takes its form */
  expect(md).toBe("* star\n* list\n\n__Bold__ text\n\nEdit me!");
});

test.describe("155. touch", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 412, height: 860 } });

  test("155. tapping a collapsible section's arrow opens and closes it, without the keyboard (no focus)", async ({ page }) => {
    await page.goto("/editor");
    await page.getByRole("tab", { name: "Plain" }).tap();
    await page.locator(".cm-content").tap();
    await page.keyboard.insertText(
      "Fold test\n\n:::details\n\n:::detailsSummary\n\nWatch\n\n:::\n\n:::detailsContent\n\nHidden inside\n\n:::\n\n:::",
    );
    await page.getByRole("tab", { name: "Rich" }).tap();
    const arrow = page.locator(".ProseMirror [data-type=details] > button");
    const inside = page.locator(".ProseMirror [data-type=detailsContent]");
    await expect(inside).toBeHidden();

    /* A finger-sized target, level with the summary's line */
    const box = (await arrow.boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(28);
    expect(box.height).toBeGreaterThanOrEqual(28);

    /* Nothing has the focus (as after opening a knot on a phone) */
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    const editorFocused = () => page.evaluate(() => !!document.activeElement?.closest(".ProseMirror"));

    await arrow.tap();
    await expect(inside).toBeVisible();
    await expect(inside).toContainText("Hidden inside");

    /* Tiptap focused a moment later, when it did */
    await page.waitForTimeout(200);
    expect(await editorFocused()).toBe(false);

    await arrow.tap();
    await expect(inside).toBeHidden();
    await page.waitForTimeout(200);
    expect(await editorFocused()).toBe(false);
  });
});

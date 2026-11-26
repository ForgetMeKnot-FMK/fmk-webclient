import { card, clientMasterKey, editor, expect, longPress, newKnot, test } from "./fixtures";
import type { Page } from "@playwright/test";

const titles = (page: Page, section: number) =>
  page.locator("section").nth(section).locator(".card-title").allInnerTexts();

async function seed(page: Page, api: import("./mock-api").MockApi, names: string[]) {
  for (const n of names) await newKnot(page, api, `${n}\nbody of ${n}`);
  await page.goto("/knots");
  await expect(page.locator(".card")).toHaveCount(names.length);

  /* Let the view transition finish (positions and clicks during it are unreliable) */
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.vt)).toBeUndefined();
  api.reset();
}

test("14. index loads only attributes (one /sync); opening fetches one knot", async ({ page, api }) => {
  for (const n of ["Alpha", "Beta"]) await newKnot(page, api, `${n}\nbody`);
  api.reset();
  await page.goto("/knots");
  await expect(page.locator(".card")).toHaveCount(2);

  /* GET /user is the avatar's profile, not knot data */
  expect(api.summary().filter((c) => c !== "GET /user")).toEqual(["GET /sync"]);

  api.reset();
  await card(page, "Alpha").locator(".card-title").click();
  await expect(editor(page)).toContainText("Alpha");
  expect(api.summary().sort()).toEqual(["GET /knot/k1", "GET /knot/k1/attr"]);

  /* Direct link */
  await page.goto("/editor/k2");
  await expect(editor(page)).toContainText("Beta");
});

test("15. pins and colors persist and sort after reload", async ({ page, api }) => {
  await seed(page, api, ["Alpha", "Beta", "Gamma"]);
  await card(page, "Alpha").locator("button[title=Pin]").click();
  await card(page, "Beta").locator("[title=Color]").click();
  await card(page, "Beta").locator("button[title=warning]").click();
  await expect.poll(() => api.find("PUT", /\/attr$/).length).toBe(2);

  await page.reload();
  await expect.poll(() => titles(page, 0)).toEqual(["Alpha"]);

  /* A color change doesn't move Beta */
  await expect.poll(() => titles(page, 1)).toEqual(["Gamma", "Beta"]);
  await expect(card(page, "Beta")).toHaveClass(/bg-warning/);
});

test("16. drag reorders pinned cards", async ({ page, api }) => {
  await seed(page, api, ["Alpha", "Beta", "Gamma"]);
  for (const n of ["Alpha", "Beta", "Gamma"]) await card(page, n).locator("button[title=Pin]").click();
  await expect.poll(() => titles(page, 0)).toEqual(["Gamma", "Beta", "Alpha"]);

  api.reset();
  await card(page, "Gamma").dragTo(card(page, "Alpha"), { targetPosition: { x: 200, y: 40 } });
  await expect.poll(() => titles(page, 0)).toEqual(["Beta", "Alpha", "Gamma"]);
  expect(api.summary()).toEqual(["PUT /knot/k3/attr"]);

  await page.reload();
  await expect.poll(() => titles(page, 0)).toEqual(["Beta", "Alpha", "Gamma"]);

  await card(page, "Beta").dragTo(card(page, "Beta"), { targetPosition: { x: 60, y: 40 } });

  /* Releasing doesn't open it */
  await expect(page).toHaveURL(/\/knots$/);
  await card(page, "Beta").locator(".card-title").click();

  /* Next click still works */
  await expect(page).toHaveURL(/\/editor\/k2$/);
});

test("36. drag reorders unpinned cards", async ({ page, api }) => {
  await seed(page, api, ["Alpha", "Beta", "Gamma"]);

  /* Newest on top */
  await expect.poll(() => titles(page, 0)).toEqual(["Gamma", "Beta", "Alpha"]);

  await card(page, "Gamma").dragTo(card(page, "Alpha"), { targetPosition: { x: 200, y: 40 } });
  await expect.poll(() => titles(page, 0)).toEqual(["Beta", "Alpha", "Gamma"]);
  expect(api.summary()).toEqual(["PUT /knot/k3/attr"]);

  await page.reload();
  await expect.poll(() => titles(page, 0)).toEqual(["Beta", "Alpha", "Gamma"]);
});

test("37. order is manual: edits don't move cards, new and unpinned knots go on top", async ({ page, api }) => {
  await seed(page, api, ["Alpha", "Beta", "Gamma"]);
  await card(page, "Alpha").locator(".card-title").click();
  await editor(page).locator("p").last().click();
  await page.keyboard.type(" edited");
  await page.locator("button[title=Close]").click();
  await expect(page).toHaveURL(/\/knots$/);
  await card(page, "Alpha").locator("[title=Color]").click();
  await card(page, "Alpha").locator("button[title=info]").click();
  await page.reload();
  await expect.poll(() => titles(page, 0)).toEqual(["Gamma", "Beta", "Alpha"]);

  await newKnot(page, api, "Delta\nbody");
  await page.goto("/knots");
  await expect.poll(() => titles(page, 0)).toEqual(["Delta", "Gamma", "Beta", "Alpha"]);

  await card(page, "Alpha").locator("button[title=Pin]").click();
  await card(page, "Alpha").locator("button[title=Unpin]").click();
  await expect.poll(() => titles(page, 0)).toEqual(["Alpha", "Delta", "Gamma", "Beta"]);
});

test("38. older attributes (pinOrder, no order) keep their positions", async ({ page, api }) => {
  await page.goto("/knots");

  /* Rows saved before `order` existed: pinned ones by pinOrder, the rest by last edit */
  const legacy = (attrs: object) =>
    page.evaluate(async (a) => {
      const FMK = window.FMK;
      const key = FMK.b64dec(localStorage.getItem("masterKey"));
      const knot = await FMK.api.post("/knot", {});
      const { data, iv } = FMK.crypto.seal(JSON.stringify(a), key, "knot_attributes");
      await FMK.api.post(`/knot/${knot.id}/attr`, { data, data_iv: iv });
    }, attrs);
  const row = (title: string, pinned: boolean, pinOrder: number | null) =>
    legacy({ color: null, pinned, pinOrder, title, preview: "" });
  await row("P-low", true, 1000);
  await row("P-high", true, 2000);
  await row("Older", false, null);

  /* Distinct updated_at */
  await page.waitForTimeout(20);
  await row("Newer", false, null);

  await page.reload();
  await expect.poll(() => titles(page, 0)).toEqual(["P-high", "P-low"]);
  await expect.poll(() => titles(page, 1)).toEqual(["Newer", "Older"]);

  /* A save stores the position it had, so it doesn't jump to the top */
  await card(page, "Older").locator("[title=Color]").click();
  await card(page, "Older").locator("button[title=error]").click();
  await expect.poll(() => api.find("PUT", /\/attr$/).length).toBe(1);
  await page.reload();
  await expect.poll(() => titles(page, 1)).toEqual(["Newer", "Older"]);
});

test("17. hover prefetch, cached open, view transition, cached return", async ({ page, api }) => {
  await page.addInitScript(() => {
    window.__vt = 0;
    const start = document.startViewTransition?.bind(document);
    if (start)
      document.startViewTransition = ((cb?: ViewTransitionUpdateCallback) => (window.__vt++, start(cb))) as typeof document.startViewTransition;
  });
  await seed(page, api, ["Alpha", "Beta"]);

  await card(page, "Alpha").hover();
  await expect.poll(() => api.summary().sort()).toEqual(["GET /knot/k1", "GET /knot/k1/attr"]);

  api.reset();
  const vt = await page.evaluate(() => window.__vt);
  await card(page, "Alpha").locator(".card-title").click();
  await expect(editor(page)).toContainText("Alpha");

  /* Opened from the prefetch cache */
  expect(api.summary()).toEqual([]);
  expect(await page.evaluate(() => window.__vt)).toBeGreaterThan(vt);

  await page.locator("button[title=Close]").click();
  await expect(page).toHaveURL(/\/knots$/);
  await expect(card(page, "Alpha")).toBeVisible();

  /* A pin made on the index reaches the already-prefetched editor */
  await card(page, "Alpha").locator("button[title=Pin]").click();
  await card(page, "Alpha").locator(".card-title").click();
  await expect(page.locator("button[title=Unpin]")).toBeVisible();
});

test("18. editor close button", async ({ page, api }) => {
  await seed(page, api, ["Alpha"]);
  await card(page, "Alpha").locator(".card-title").click();
  await editor(page).locator("p").last().click();
  await page.keyboard.type(" edited");
  api.reset();
  await page.locator("button[title=Close]").click();
  await expect(page).toHaveURL(/\/knots$/);

  /* Saved on the way out */
  expect(api.find("PUT", "/knot/k1")).toHaveLength(1);

  /* Direct link: close goes to the index */
  await page.goto("/editor/k1");
  await page.locator("button[title=Close]").click();
  await expect(page).toHaveURL(/\/knots$/);
});

test("19. multi-select and bulk actions", async ({ page, api }) => {
  await seed(page, api, ["Alpha", "Beta", "Gamma", "Delta"]);
  const bar = page.locator(".navbar", { hasText: "selected" });

  await card(page, "Alpha").locator(".card-title").click({ modifiers: ["ControlOrMeta"] });
  await expect(bar).toContainText("1 selected");
  await expect(page).toHaveURL(/\/knots$/);

  /* Plain click toggles while selecting */
  await card(page, "Beta").locator(".card-title").click();
  await longPress(page, card(page, "Gamma").locator(".card-title"));
  await expect(bar).toContainText("3 selected");

  await bar.locator("button[title=Pin]").click();
  await expect(bar).toHaveCount(0);

  /* On-screen order kept */
  expect(await titles(page, 0)).toEqual(["Gamma", "Beta", "Alpha"]);

  await card(page, "Delta").locator(".card-title").click({ modifiers: ["ControlOrMeta"] });
  await card(page, "Delta").locator(".card-title").click();

  /* Deselecting all hides the bar */
  await expect(bar).toHaveCount(0);

  await card(page, "Delta").locator(".card-title").click({ modifiers: ["ControlOrMeta"] });
  await card(page, "Alpha").locator(".card-title").click();
  await bar.locator("[title=Color]").click();
  await bar.locator("button[title=success]").click();
  await expect(card(page, "Delta")).toHaveClass(/bg-success/);
  await expect(card(page, "Alpha")).toHaveClass(/bg-success/);

  await card(page, "Gamma").locator(".card-title").click({ modifiers: ["ControlOrMeta"] });
  await bar.locator("button[title=Delete]").click();
  await page.locator("dialog[open] .btn-error").click();
  await expect(card(page, "Gamma")).toHaveCount(0);
  expect(api.find("DELETE", "/knot/k3")).toHaveLength(1);

  await card(page, "Beta").locator(".card-title").click({ modifiers: ["ControlOrMeta"] });
  await page.keyboard.press("Escape");
  await expect(bar).toHaveCount(0);
  await card(page, "Beta").locator(".card-title").click();
  await expect(page).toHaveURL(/\/editor\/k2$/);
});

test("20. index header: fixed height, opaque while scrolling", async ({ page, api }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 420 });
  await seed(page, api, ["N1", "N2", "N3", "N4", "N5", "N6", "N7", "N8"]);

  /* The index header, not the app navbar */
  const header = page.locator("main .sticky").first();
  const h = (await header.boundingBox())!.height;
  const firstCardY = (await page.locator(".card").first().boundingBox())!.y;

  /* Select the top card (clicking a lower one would scroll the list) */
  await page.locator(".card").first().locator(".card-title").click({ modifiers: ["ControlOrMeta"] });
  expect((await header.boundingBox())!.height).toBe(h);
  expect((await page.locator(".card").first().boundingBox())!.y).toBe(firstCardY);
  await page.keyboard.press("Escape");

  await page.locator(".overflow-auto").first().evaluate((el) => (el.scrollTop = 300));
  const box = (await header.boundingBox())!;

  /* Flush with the navbar: no gap above the header for cards to show through */
  const scroller = (await page.locator("main .overflow-auto").first().boundingBox())!;
  expect(box.y).toBe(scroller.y);

  /* Within the index's own area: the sidebar is to its left */
  const [left, right] = [scroller.x + 10, scroller.x + scroller.width - 10];
  for (const [x, y] of [[left, box.y + 4], [scroller.x + scroller.width / 2, box.y + box.height / 2], [right, box.y + box.height - 3]]) {
    const hit = await page.evaluate(([px, py]) => !!document.elementFromPoint(px!, py!)?.closest("main .sticky"), [x, y]);

    /* Cards slide under, never over, the header */
    expect(hit).toBe(true);
  }
});

test("24. editor changes made right before closing show on the index", async ({ page, api }) => {
  await page.goto("/knots");
  await page.locator("[data-new-knot-menu]").click();
  await page.getByRole("link", { name: "Text" }).click();
  await editor(page).click();
  await page.keyboard.type("Fresh\nbody");
  await page.keyboard.press("ControlOrMeta+s");
  await expect(page).toHaveURL(/\/editor\/k1$/);

  /* The index reads before the save lands, but its response arrives after the save's */
  api.writeDelayMs = 300;
  api.indexDelayMs = 800;
  await page.locator("[title=Color]").click();
  await page.locator("button[title=warning]").click();
  await page.locator("button[title=Close]").click();
  await expect(page).toHaveURL(/\/knots$/);
  await page.waitForTimeout(2_000);
  await expect(card(page, "Fresh")).toHaveClass(/bg-warning/);
});

test("34. masonry: cards keep their own heights; the last-opened card's color menu is on top", async ({ page, api }) => {
  await seed(page, api, ["Short", "Long\nline\nline\nline\nline\nline\nline", "Third", "Fourth"]);
  const h = async (n: string) => (await card(page, n).boundingBox())!.height;

  /* Not stretched to a row height */
  expect(await h("Long")).toBeGreaterThan((await h("Short")) + 50);

  /* Open a card and come back: its color menu must not end up under the cards after it */
  await card(page, "Short").hover();
  await card(page, "Short").locator(".card-title").click();
  await expect(editor(page)).toContainText("Short");
  await page.locator("button[title=Close]").click();
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.vt)).toBeUndefined();
  await card(page, "Short").locator("[title=Color]").click();
  await card(page, "Short").locator("button[title=success]").click({ timeout: 5_000 });
  await expect(card(page, "Short")).toHaveClass(/bg-success/);
});

test("57. 200 knots on a phone: cards never pile up (virtualized masonry)", async ({ page, api }) => {
  await page.setViewportSize({ width: 390, height: 760 });
  await page.goto("/home");
  api.masterKey = await clientMasterKey(page);
  for (let i = 0; i < 200; i++) {
    const id = `p${i}`;
    const lines = Array.from({ length: (i % 6) + 1 }, (_, j) => `- line ${j}`).join("\n");
    const attrs = { color: null, pinned: false, order: 1000 - i, title: `Note ${i}`, preview: lines, tags: [], labels: [], category: null };
    api.knots.set(id, { id, revision: ++api.revision });
    api.attrs.set(id, { ...api.seal(attrs, "knot_attributes"), owner_id: "u1", key_version: 1, revision: ++api.revision, updated_at: new Date().toISOString() });
  }
  await page.goto("/knots");
  await expect(card(page, "Note 0")).toBeVisible({ timeout: 30_000 });
  const scroller = page.locator(".drawer-content");
  for (const at of [0.5, 1]) {
    await scroller.evaluate((el, f) => (el.scrollTop = (el.scrollHeight - el.clientHeight) * f), at);
    await page.waitForTimeout(300);
    const boxes = await page.locator(".card").evaluateAll((cards) => cards.map((c) => c.getBoundingClientRect().toJSON()));
    for (let a = 0; a < boxes.length; a++)
      for (let b = a + 1; b < boxes.length; b++) {
        const [p, q] = [boxes[a]!, boxes[b]!];
        const overlap = p.left < q.right - 1 && q.left < p.right - 1 && p.top < q.bottom - 1 && q.top < p.bottom - 1;
        expect(overlap, `cards ${a} and ${b} overlap at ${at}`).toBe(false);
      }
  }
  await expect(card(page, "Note 199")).toBeVisible();
  await page.screenshot({ path: "test-results/virtual-phone-bottom.png" });
});

test("58. at most 20 opened knots stay decrypted in memory; the oldest is fetched again", async ({ page, api }) => {
  await page.goto("/home");
  const key = await clientMasterKey(page);

  /* Real knots (encrypted like the app does), straight into the mock */
  const sodium = (await import("libsodium-wrappers-sumo")).default;
  await sodium.ready;
  const b64 = (b: Uint8Array) => sodium.to_base64(b, sodium.base64_variants.ORIGINAL);
  const seal = (plain: string | Uint8Array, k: Uint8Array, ad: string) => {
    const iv = sodium.randombytes_buf(sodium.crypto_aead_xchacha20poly1305_ietf_NPUBBYTES);
    return [b64(sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(plain, ad, null, iv, k)), b64(iv)];
  };
  for (let i = 0; i < 21; i++) {
    const id = `p${i}`;
    const knotKey = sodium.crypto_aead_xchacha20poly1305_ietf_keygen();
    const [content, content_iv] = seal(`Note ${i}\nbody`, knotKey, "content");
    const [title, title_iv] = seal(`Note ${i}`, knotKey, "title");
    const [wrapped, wrapped_iv] = seal(knotKey, key, "knot_key");
    api.knots.set(id, {
      id, owner_id: "u1", key_version: 1, revision: ++api.revision,
      encrypted_content: content, encrypted_content_iv: content_iv,
      encrypted_title: title, encrypted_title_iv: title_iv,
      wrapped_knot_key: wrapped, wrapped_knot_key_iv: wrapped_iv,
    });
  }
  await page.goto("/knots");

  /* The first sync is done (it drops cached knots) */
  await expect(page.locator("[data-empty-index]")).toBeVisible();

  /* Open (prefetch) all 21 through the app's store */
  const prefetch = (ids: string[]) =>
    page.evaluate(async (list) => {
      const mod = (await import(/* @vite-ignore */ "/src/stores/knots.ts" as string)) as {
        useKnotsStore: () => { prefetch: (id: string) => Promise<unknown> };
      };
      for (const id of list) await mod.useKnotsStore().prefetch(id);
    }, ids);
  await prefetch(Array.from({ length: 21 }, (_, i) => `p${i}`));
  expect(api.find("GET", /^\/knot\/p\d+$/)).toHaveLength(21);

  api.reset();

  /* Still cached: no request */
  await prefetch(["p20", "p1"]);
  expect(api.find("GET", /^\/knot\/p\d+$/)).toHaveLength(0);

  /* The oldest was dropped: fetched again */
  await prefetch(["p0"]);
  expect(api.summary()).toContain("GET /knot/p0");
});

test("93. a change the server refuses shows a toast, and the card goes back", async ({ page, api }) => {
  await seed(page, api, ["Alpha"]);
  api.writesFail = true;
  await card(page, "Alpha").hover();
  await card(page, "Alpha").getByTitle("Pin").click();
  const toast = page.locator("[data-toast]");
  await expect(toast).toHaveText("Couldn't save that change. It slipped loose.");

  /* No Pinned section: the pin was undone */
  await expect(page.locator("section")).toHaveCount(1);
  await toast.click();
  await expect(toast).toHaveCount(0);
});

test("94. arrow keys move between cards by where they are on screen", async ({ page, api }) => {
  /* Several columns */
  await page.setViewportSize({ width: 1400, height: 900 });
  await seed(page, api, ["A", "B", "C", "D", "E", "F"]);
  const link = (title: string) => card(page, title).locator("[data-knot-link]");
  const focused = () => page.evaluate(() => document.activeElement?.querySelector(".card-title")?.textContent);

  /* Newest first: F E D C B A, one per column on the first row */
  await link("F").focus();
  await page.keyboard.press("ArrowRight");
  expect(await focused()).toBe("E");
  await page.keyboard.press("ArrowLeft");
  expect(await focused()).toBe("F");

  /* Nothing there: stays */
  await page.keyboard.press("ArrowLeft");
  expect(await focused()).toBe("F");
  await page.keyboard.press("Enter");
  await expect(editor(page)).toContainText("F");
});

test("103. a new account's empty index offers example knots; home leads to the knots", async ({ page, api }) => {
  await page.goto("/home");
  await page.getByRole("link", { name: "Open your knots" }).click();
  const empty = page.locator("[data-empty-index]");
  await expect(empty).toContainText("No knots yet");
  await empty.getByRole("button", { name: "Add example knots" }).click();
  await expect(page.locator(".card")).toHaveCount(4);
  await expect(empty).toHaveCount(0);

  /* The first one pinned, all with the example label and category */
  await expect(page.locator("section").first().locator(".card-title")).toHaveText(["Welcome to ForgetMeKnot"]);
  await expect(page.locator(".card [data-category]").first()).toHaveText("Getting started");
  await expect(page.locator(".card", { hasText: "Fold it away" }).locator(".knot-chip")).toHaveText(["Example"]);
  expect(api.knots.size).toBe(4);

  /* Every feature they show renders in the editor */
  await card(page, "Fold it away").locator(".card-title").click();
  await expect(editor(page).locator("[data-type=details]")).toHaveCount(1);
  await page.goto("/knots");
  await card(page, "Tables, math and code").locator(".card-title").click();
  await expect(editor(page).locator("table")).toHaveCount(1);
  await expect(editor(page).locator(".katex, [data-type=inline-math]").first()).toBeVisible();
});

test("146. a card shows a YouTube embed as a badge, on a line of its own", async ({ page, api }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/editor");
  await page.getByRole("tab", { name: "Plain" }).click();
  await page.locator(".cm-content").click();
  await page.keyboard.insertText(
    'Movie night\n\n:::youtube {src="https://www.youtube.com/watch?v=aqz-KE-bpKQ" width="919"} :::\n\nSome caption\nSome text here',
  );
  await page.keyboard.press("ControlOrMeta+s");
  await expect.poll(() => api.find("POST", /\/attr$/).length).toBe(1);
  await page.goto("/knots");
  const preview = card(page, "Movie night").locator(".knot-preview");
  await expect(preview.locator("[data-youtube]")).toHaveText("YouTube");

  /* Alone on its line */
  await expect(preview.locator("p", { has: page.locator("[data-youtube]") })).toHaveText("YouTube");
  await expect(preview.locator("p").nth(1)).toHaveText(/^Some caption/);
  await expect(preview).not.toContainText(":::");
  await card(page, "Movie night").screenshot({ path: "test-results/youtube-card.png" });

  /* After a table: below it, not a row of it */
  await page.goto("/editor");
  await page.getByRole("tab", { name: "Plain" }).click();
  await page.locator(".cm-content").click();
  await page.keyboard.insertText(
    '# Runtimes\n\n| Film | Minutes |\n| --- | --- |\n| Big Buck Bunny | 10 |\n\n:::youtube {src="https://www.youtube.com/watch?v=R6MlUcmOul8"} :::',
  );
  await page.keyboard.press("ControlOrMeta+s");
  await expect.poll(() => api.find("POST", /\/attr$/).length).toBe(2);
  await page.goto("/knots");
  const runtimes = card(page, "Runtimes").locator(".knot-preview");
  await expect(runtimes.locator("table [data-youtube]")).toHaveCount(0);
  await expect(runtimes.locator("table + p [data-youtube]")).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.vt)).toBeUndefined();
  await card(page, "Runtimes").screenshot({ path: "test-results/youtube-table-card.png" });
});

test("148. a card shows a collapsible section as a heading and an indented block, not its ::: lines", async ({ page, api }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/editor");
  await page.getByRole("tab", { name: "Plain" }).click();
  await page.locator(".cm-content").click();
  await page.keyboard.insertText(
    "# Folded away\n\n:::details\n\n:::detailsSummary\n\nWatch\n\n:::\n\n:::detailsContent\n\n" +
      ':::youtube {src="https://www.youtube.com/watch?v=Y-rmzh0PI3c"} :::\n\nThe laundromat one.\n\n:::\n\n:::\n\nAfter the fold',
  );
  await page.keyboard.press("ControlOrMeta+s");
  await expect.poll(() => api.find("POST", /\/attr$/).length).toBe(1);
  await page.goto("/knots");
  const preview = card(page, "Folded away").locator(".knot-preview");
  await expect(preview).not.toContainText(":::");
  await expect(preview.locator("[data-fold-summary]")).toHaveText("▾ Watch");
  const fold = preview.locator("[data-fold]");
  await expect(fold.locator("[data-youtube]")).toBeVisible();
  await expect(fold).toContainText("The laundromat one.");

  /* After the section */
  await expect(preview.locator("[data-fold] + p")).toHaveText("After the fold");
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.vt)).toBeUndefined();
  await card(page, "Folded away").screenshot({ path: "test-results/fold-card.png" });
});

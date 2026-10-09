import { editor, expect, newKnot, test } from "./fixtures";
import type { Page } from "@playwright/test";
import sodium from "libsodium-wrappers-sumo";

const saves = (api: import("./mock-api").MockApi) => api.calls.filter((c) => c.method !== "GET").length;

async function typeInEditor(page: Page, text: string) {
  await editor(page).locator("p").last().click();
  await page.keyboard.press("End");
  await page.keyboard.type(text);
}

// Decrypt request payloads in Node with the logged-in user's master key
const masterKey = async (page: Page) => {
  await sodium.ready;
  return d((await page.evaluate(() => localStorage.getItem("masterKey")))!);
};
const d = (x: string) => sodium.from_base64(x, sodium.base64_variants.ORIGINAL);
const open = (data: unknown, iv: unknown, key: Uint8Array, ad: string) =>
  sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(null, d(data as string), ad, d(iv as string), key);

async function decryptPayload(page: Page, b: Record<string, unknown>) {
  const knotKey = open(b.wrapped_knot_key, b.wrapped_knot_key_iv, await masterKey(page), "knot_key");
  return {
    content: sodium.to_string(open(b.encrypted_content, b.encrypted_content_iv, knotKey, "content")),
    title: sodium.to_string(open(b.encrypted_title, b.encrypted_title_iv, knotKey, "title")),
  };
}

test("8. autosave triggers and redundancy check", async ({ page, api }) => {
  test.setTimeout(90_000);
  await newKnot(page, api, "Autosave\nbody");

  // 10s interval
  await typeInEditor(page, " interval");
  api.reset();
  await expect.poll(() => api.find("PUT", /^\/knot\/[^/]+$/).length, { timeout: 15_000 }).toBe(1);

  // Ctrl+S with nothing new is skipped
  api.reset();
  await page.keyboard.press("ControlOrMeta+s");
  await page.waitForTimeout(500);
  expect(saves(api)).toBe(0);

  // Ctrl+S, click outside, route change
  for (const trigger of [
    () => page.keyboard.press("ControlOrMeta+s"),
    () => page.locator(".navbar").first().click({ position: { x: 5, y: 5 } }),
    () => page.getByRole("navigation").getByRole("link", { name: "Knots" }).click(), // route change
  ]) {
    await typeInEditor(page, " more");
    api.reset();
    await trigger();
    await expect.poll(() => api.find("PUT", /^\/knot\/[^/]+$/).length).toBe(1);
  }
});

// The page's own time (with the controlled clock, see `pauseClock`)
const pageNow = (page: Page) => page.evaluate(() => Date.now());

/**
 * Takes over the page's timers from here: they only run when the test moves the clock
 * (`page.clock.runFor`), so timings don't depend on how busy the machine is. The clock must be
 * installed before the page loads (`page.clock.install()`).
 *
 * 1. Stop the clock, then run it `ms` forward: each timer runs at its own time. (Jumping
 *    there with `pauseAt` would run them all at the end time, so a throttle would take the
 *    setup's last save as just now.)
 * 2. Wait until the saves they started have reached the mock API.
 *
 * @param {Page} page The page
 * @param {MockApi} api The mock API
 * @param {number} ms How far to run first
 * @returns {Promise<void>} Resolves once paused and settled
 */
async function pauseClock(page: Page, api: import("./mock-api").MockApi, ms: number) {
  await page.clock.pauseAt((await pageNow(page)) + 50);
  await page.clock.runFor(ms);
  await settled(page, api);
}

// Until no request has reached the mock API for 300 ms: a save is two (the knot, its attributes)
async function settled(page: Page, api: import("./mock-api").MockApi) {
  await expect.poll(async () => {
    const before = api.calls.length;
    await page.waitForTimeout(300);
    return api.calls.length === before;
  }).toBe(true);
}

// No save reaches the mock API within a short real-time wait (a save started would be quick)
async function noSave(page: Page, api: import("./mock-api").MockApi) {
  await page.waitForTimeout(300);
  expect(saves(api)).toBe(0);
}

test("9. typing defers the autosave; 2s after the last key it saves at once", async ({ page, api }) => {
  await page.clock.install();
  await newKnot(page, api, "Debounce\nbody");
  await typeInEditor(page, " ");
  await pauseClock(page, api, 6_000); // past the first save after typing
  api.reset();
  // ~12 s of typing, a key every half second: never saved meanwhile
  for (let i = 0; i < 24; i++) {
    await page.keyboard.type("x");
    await page.clock.runFor(500);
  }
  await noSave(page, api);
  // 2 s after the last key: 1.9 s isn't enough, 2.1 s is
  await page.clock.runFor(1_400);
  await noSave(page, api);
  await page.clock.runFor(200);
  await expect.poll(() => saves(api)).toBeGreaterThan(0);
});

test("69. saves after typing are throttled: one too soon after the last waits for the clock", async ({ page, api }) => {
  await page.clock.install();
  await newKnot(page, api, "Throttle\nbody");
  await pauseClock(page, api, 6_000);
  await typeInEditor(page, " a");
  api.reset();
  await page.clock.runFor(2_100); // 2 s after typing
  await expect.poll(() => saves(api)).toBeGreaterThan(0);
  const firstAt = await pageNow(page);
  await settled(page, api);
  api.reset();

  await typeInEditor(page, " b"); // stops again right away: its 2 s come within 5 s of the last
  await page.clock.runFor(3_500);
  await noSave(page, api); // skipped
  // The 10 s clock saves instead: step until it does
  let savedAt = 0;
  for (let i = 0; i < 30 && !savedAt; i++) {
    await page.clock.runFor(500);
    await page.waitForTimeout(50);
    if (saves(api)) savedAt = await pageNow(page);
  }
  expect(savedAt - firstAt).toBeGreaterThan(9_000);
  expect(savedAt - firstAt).toBeLessThan(13_500);
});

test("10. POST first, then PUT; a fresh editor POSTs again", async ({ page, api }) => {
  await newKnot(page, api, "First\nbody");
  await typeInEditor(page, " edit");
  await page.keyboard.press("ControlOrMeta+s");
  await expect.poll(() => api.find("PUT", "/knot/k1").length).toBe(1);
  await newKnot(page, api, "Second\nbody");
  expect(api.find("POST", "/knot")).toHaveLength(2);
});

test("11. saved content and title decrypt to the original", async ({ page, api }) => {
  await newKnot(page, api, "Secret title\nsecret body");
  const body = api.find("POST", "/knot")[0]!.body!;
  const plain = await decryptPayload(page, body);
  expect(plain.title).toBe("Secret title");
  expect(plain.content).toContain("secret body");
});

test("12. attributes: created after the knot, updated only on change", async ({ page, api }) => {
  await newKnot(page, api, "Attrs\nbody");
  expect(api.summary().slice(-2)).toEqual(["POST /knot", "POST /knot/k1/attr"]);

  api.reset();
  await page.locator("button[title=Pin]").click(); // meta-only change
  await page.keyboard.press("ControlOrMeta+s");
  await expect.poll(() => api.summary()).toEqual(["PUT /knot/k1/attr"]);

  const body = api.find("PUT", "/knot/k1/attr")[0]!.body!;
  const attrs = JSON.parse(sodium.to_string(open(body.data, body.data_iv, await masterKey(page), "knot_attributes")));
  expect(attrs).toMatchObject({ title: "Attrs", pinned: true });
});

test("23. first save moves the URL to /editor/:id without remounting", async ({ page, api }) => {
  await newKnot(page, api, "Fresh\nbody");
  await expect(page).toHaveURL(/\/editor\/k1$/);
  await page.keyboard.type(" kept typing"); // focus survived the URL swap
  await page.keyboard.press("ControlOrMeta+s");
  await expect.poll(() => api.find("PUT", "/knot/k1").length).toBe(1);
  expect(api.find("POST", "/knot")).toHaveLength(1);

  await page.reload();
  await expect(editor(page)).toContainText("kept typing");
  await page.getByRole("navigation").getByRole("link", { name: "Editor" }).click();
  await expect(page).toHaveURL(/\/editor$/);
  await expect(editor(page)).not.toContainText("Fresh");
});

test("26. a blank new knot is never saved; an emptied existing one is", async ({ page, api }) => {
  await page.goto("/editor");
  await editor(page).click();
  await page.keyboard.type("   ");
  await page.keyboard.press("Enter");
  await page.locator("[title=Color]").click();
  await page.locator("button[title=warning]").click(); // meta alone doesn't create it either
  await page.keyboard.press("ControlOrMeta+s");
  await page.getByRole("navigation").getByRole("link", { name: "Knots" }).click();
  await expect(page).toHaveURL(/\/knots$/);
  await page.waitForTimeout(500);
  expect(saves(api)).toBe(0);

  await newKnot(page, api, "Gone soon");
  await editor(page).click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("Backspace");
  api.reset();
  await page.keyboard.press("ControlOrMeta+s");
  await expect.poll(() => api.find("PUT", "/knot/k1").length).toBe(1);
});

test("29. the editor's title changes only after the attributes are saved", async ({ page, api }) => {
  const title = page.locator(".card-body h2");
  await page.goto("/editor");
  await editor(page).click();
  await page.keyboard.type("First title");
  await page.waitForTimeout(300);
  await expect(title).toHaveCount(0); // typed, not saved yet
  await page.keyboard.press("ControlOrMeta+s");
  await expect.poll(() => api.find("POST", "/knot/k1/attr").length).toBe(1);
  await expect(title).toHaveText("First title");

  await page.keyboard.press("Home");
  await page.keyboard.type("New ");
  await page.waitForTimeout(300);
  await expect(title).toHaveText("First title");
  await page.keyboard.press("ControlOrMeta+s");
  await expect.poll(() => api.find("PUT", "/knot/k1/attr").length).toBe(1);
  await expect(title).toHaveText("New First title");

  await page.goto("/editor/k1"); // an opened knot shows its title right away
  await expect(title).toHaveText("New First title");
});

// Plain-HTTP pages (the dev server by hostname or LAN IP) have no crypto.randomUUID, and some
// private windows block IndexedDB: a new knot must still save
for (const [name, script] of [
  ["without crypto.randomUUID (a plain-HTTP page)", "delete Crypto.prototype.randomUUID;"],
  ["with IndexedDB blocked", "Object.defineProperty(window, 'indexedDB', { get() { throw new Error('blocked'); } });"],
] as const)
  test(`68. a new knot saves ${name}`, async ({ page, api }) => {
    await page.addInitScript(script);
    await page.goto("/editor");
    await editor(page).click();
    await page.keyboard.type("Fresh knot\nbody");
    await page.keyboard.press("ControlOrMeta+s");
    await expect.poll(() => api.find("POST", /\/attr$/).length).toBe(1);
    expect(api.find("POST", "/knot")).toHaveLength(1);
    await expect(page.getByText("Couldn't save")).toHaveCount(0);
  });

test("74. closing the tab after a failed save asks first; after a good save it doesn't", async ({ page, api }) => {
  const asked: string[] = [];
  page.on("dialog", (d) => (asked.push(d.type()), void d.dismiss())); // dismiss: stay on the page

  await page.goto("/editor");
  await editor(page).click();
  await page.keyboard.type("Will not save");
  api.writesFail = true;
  await page.keyboard.press("ControlOrMeta+s");
  await expect(page.getByText("Couldn't save")).toBeVisible();
  await page.close({ runBeforeUnload: true });
  await expect.poll(() => asked).toEqual(["beforeunload"]);
  expect(page.isClosed()).toBe(false); // stayed

  api.writesFail = false;
  await page.keyboard.press("ControlOrMeta+s");
  await expect.poll(() => api.attrs.size).toBe(1); // saved, attributes included
  await expect(page.getByText(/Couldn't save|Tying it up/)).toHaveCount(0);
  await page.close({ runBeforeUnload: true });
  await expect.poll(() => page.isClosed()).toBe(true);
  expect(asked).toEqual(["beforeunload"]); // not asked again
});

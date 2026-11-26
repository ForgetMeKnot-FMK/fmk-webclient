import type { BrowserContext, Page } from "@playwright/test";
import { card, clientMasterKey, editor, expect, logOut, longPress, newKnot, test } from "./fixtures";
import type { MockApi } from "./mock-api";

/* The network goes down: requests fail, and the browser knows it is offline */
async function goOffline(context: BrowserContext, api: MockApi) {
  api.offline = true;
  await context.setOffline(true);
}
async function goOnline(context: BrowserContext, api: MockApi) {
  api.offline = false;

  /* Fires "online": the outbox sends what's waiting */
  await context.setOffline(false);
}
const savedAttrs = async (page: Page, api: MockApi, id: string) => {
  api.masterKey = await clientMasterKey(page);
  return api.open(api.attrs.get(id)!, "knot_attributes") as { pinned: boolean; title: string };
};

test("61. offline, pin and delete wait on the device and are sent when back online", async ({ page, api, context }) => {
  for (const n of ["Alpha", "Beta"]) await newKnot(page, api, `${n}\nbody`);
  await page.goto("/knots");
  await expect(page.locator(".card")).toHaveCount(2);

  await goOffline(context, api);
  await expect(page.locator("[data-offline]")).toBeVisible();
  await card(page, "Alpha").hover();
  await card(page, "Alpha").locator("[title=Pin]").click();
  await longPress(page, card(page, "Beta"));
  await page.getByTitle("Delete").click();
  await page.getByRole("button", { name: "Cut loose" }).click();

  /* Shown at once, no error */
  await expect(page.getByText("Pinned")).toBeVisible();
  await expect(page.locator(".card", { hasText: "Beta" })).toHaveCount(0);
  await expect(page.getByRole("alert")).toHaveCount(0);

  api.reset();
  await goOnline(context, api);
  await expect(page.locator("[data-offline]")).toBeHidden();
  await expect.poll(() => api.find("DELETE", "/knot/k2").length).toBe(1);
  expect(api.find("PUT", "/knot/k1/attr")).toHaveLength(1);
  expect((await savedAttrs(page, api, "k1")).pinned).toBe(true);
});

test("62. a knot made offline gets its server id when back online", async ({ page, api, context }) => {
  await page.goto("/editor");

  /* Loaded before the network goes */
  await expect(editor(page)).toBeVisible();
  await goOffline(context, api);
  await editor(page).click();
  await page.keyboard.type("Made offline\nbody");
  await page.keyboard.press("ControlOrMeta+s");
  await expect(page.getByText("Tied on this device, will sync")).toBeVisible();
  await expect(page).toHaveURL(/\/editor\/local-/);

  await goOnline(context, api);
  await expect(page).toHaveURL(/\/editor\/k1$/);
  await expect(page.getByText("Tied on this device, will sync")).toBeHidden();
  expect(api.find("POST", "/knot")).toHaveLength(1);
  expect((await savedAttrs(page, api, "k1")).title).toBe("Made offline");

  /* Later edits go to the server's id */
  await editor(page).click();
  await page.keyboard.type(" more");
  await page.keyboard.press("ControlOrMeta+s");
  await expect.poll(() => api.find("PUT", "/knot/k1").length).toBe(1);
  expect(api.find("POST", "/knot")).toHaveLength(1);
});

test("63. waiting changes survive a reload, and are shown until sent", async ({ page, api }) => {
  await newKnot(page, api, "Alpha\nbody");
  await page.goto("/knots");
  await expect(page.locator(".card")).toHaveCount(1);

  /* The server can't be reached (the browser doesn't know): the pin waits */
  api.offline = true;
  await card(page, "Alpha").hover();
  await card(page, "Alpha").locator("[title=Pin]").click();
  await expect(page.getByText("Pinned")).toBeVisible();

  await page.reload();

  /* Kept index */
  await expect(card(page, "Alpha")).toBeVisible();

  /* Plus the waiting pin */
  await expect(page.getByText("Pinned")).toBeVisible();
  api.offline = false;
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect.poll(async () => (await savedAttrs(page, api, "k1")).pinned).toBe(true);
});

test("64. logout with changes waiting asks first, and drops them if confirmed", async ({ page, api }) => {
  await newKnot(page, api, "Alpha\nbody");
  await page.goto("/knots");
  await expect(card(page, "Alpha")).toBeVisible();
  api.offline = true;
  await card(page, "Alpha").hover();
  await card(page, "Alpha").locator("[title=Pin]").click();
  await expect(page.getByText("Pinned")).toBeVisible();

  /* The confirmation warns about them */
  await page.getByTitle("Account").click();
  await page.getByRole("button", { name: "Logout" }).first().click();
  await expect(page.locator("dialog[open]")).toContainText("1 change(s) haven't reached the server yet");
  await page.locator("dialog[open]").getByRole("button", { name: "Cancel" }).click();

  /* Stayed */
  await expect(page).toHaveURL(/\/knots/);

  await logOut(page);
  await expect(page).toHaveURL(/\/login/);
  const waiting = await page.evaluate(async () => {
    const mod = (await import(/* @vite-ignore */ "/src/stores/outbox.ts" as string)) as {
      useOutboxStore: () => { count: number };
    };
    return mod.useOutboxStore().count;
  });
  expect(waiting).toBe(0);
});

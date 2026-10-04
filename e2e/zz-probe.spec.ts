import { editor, test } from "./fixtures";
import type { Page } from "@playwright/test";
const handle = (page: Page) => page.locator(".vizel-drag-handle");
async function state(page: Page) {
  return page.evaluate(() => {
    const h = document.querySelector(".vizel-drag-handle") as HTMLElement | null;
    if (!h) return "no handle";
    const r = h.getBoundingClientRect();
    return `cls=${h.className} style.vis=${h.style.visibility} computed=${getComputedStyle(h).visibility} y=${Math.round(r.y)} x=${Math.round(r.x)}`;
  });
}
const md = (page: Page) => page.evaluate(() => (window as any).editor.getMarkdown?.() ?? (window as any).editor.storage.markdown?.getMarkdown());
test("probe", async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 800 });
  await page.goto("/editor");
  await editor(page).click();
  await page.keyboard.type("# Title\nIntro paragraph\n[ ] one\ntwo\nthree\n");
  await page.keyboard.press("Enter"); // leave the list
  await page.keyboard.type("Outro paragraph");
  await page.mouse.move(990, 790);
  await page.waitForTimeout(200);
  console.log("MD0", JSON.stringify(await md(page)));
  const targets: [string, any][] = [
    ["h1", editor(page).locator("h1")],
    ["intro p", editor(page).locator("> p").first()],
    ["task one text", editor(page).locator("li p").nth(0)],
    ["task two text", editor(page).locator("li p").nth(1)],
    ["task three text", editor(page).locator("li p").nth(2)],
    ["task two checkbox", editor(page).locator("li input").nth(1)],
    ["outro p", editor(page).locator("> p").last()],
  ];
  for (const [n, loc] of targets) {
    await loc.hover();
    await page.waitForTimeout(150);
    const b = await loc.boundingBox();
    console.log("HOVER", n, "elY", Math.round(b.y), "|", await state(page));
  }
  // Moving from item text to the handle (to grab it): does it stay?
  await editor(page).locator("li p").nth(0).hover();
  await page.waitForTimeout(150);
  const hb = (await handle(page).boundingBox())!;
  await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2, { steps: 8 });
  await page.waitForTimeout(150);
  console.log("ON HANDLE (from task one)", await state(page));
  // Drag task one below task three
  const three = (await editor(page).locator("li").nth(2).boundingBox())!;
  await page.mouse.down();
  await page.mouse.move(three.x + 40, three.y + three.height - 3, { steps: 15 });
  await page.waitForTimeout(100);
  console.log("MID DRAG", await state(page));
  await page.mouse.up();
  await page.waitForTimeout(300);
  console.log("MD1", JSON.stringify(await md(page)));
  // Paragraph drag for comparison: intro below outro
  await editor(page).locator("> p").first().hover();
  await page.waitForTimeout(150);
  const hb2 = (await handle(page).boundingBox())!;
  await page.mouse.move(hb2.x + hb2.width / 2, hb2.y + hb2.height / 2, { steps: 8 });
  await page.mouse.down();
  const outro = (await editor(page).locator("> p").last().boundingBox())!;
  await page.mouse.move(outro.x + 40, outro.y + outro.height - 2, { steps: 15 });
  await page.mouse.up();
  await page.waitForTimeout(300);
  console.log("MD2", JSON.stringify(await md(page)));
});

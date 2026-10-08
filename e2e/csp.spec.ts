import { editor, expect, test } from "./fixtures";
import { seed } from "./seed";
import { testImage } from "./test-images";

test("131. the Content Security Policy is enforced, and nothing the app does breaks it", async ({ page, api }) => {
  test.setTimeout(120_000);
  // Every violation in the app's own page (an iframe's are its own: DevTools tries one in
  // development, see vite.config.ts)
  const violations: string[] = [];
  await page.exposeFunction("__cspViolation", (v: string) => violations.push(v));
  await page.addInitScript(() =>
    window === window.top && document.addEventListener("securitypolicyviolation", (e) =>
      (window as unknown as { __cspViolation(v: string): void }).__cspViolation(
        `${location.pathname}: ${e.effectiveDirective} ${e.blockedURI}`,
      ),
    ),
  );

  // Enforced, not only reported
  const res = await page.goto("/home");
  expect(res!.headers()["content-security-policy"]).toContain("script-src 'self' 'wasm-unsafe-eval'");
  expect(res!.headers()["content-security-policy-report-only"]).toBeUndefined();

  // The index, its views and the search
  await seed(page, api, [{ title: "Groceries", color: "warning", tags: ["food"], labels: ["l1"], category: "c2" }]);
  for (const view of ["/knots?archive=1", "/knots?trash=1", "/knots"]) await page.goto(view);
  await page.locator("[data-knot-search] input").first().fill("gro");

  // The editor with every feature: math, code, a table, a task, a YouTube embed, an image from
  // the web and an encrypted one, Plain mode and the Visualizer
  await page.goto("/editor/k1");
  await page.getByRole("tab", { name: "Plain" }).click();
  await page.locator(".cm-content").click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.insertText(
    "\n\nInline $E = mc^2$\n\n```ts\nconst a = 1;\n```\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\n- [ ] task\n\n" +
      ':::youtube {src="https://www.youtube.com/watch?v=dQw4w9WgXcQ"} :::\n\n![web](https://example.com/a.png)\n',
  );
  await page.getByRole("tab", { name: "Rich" }).click();
  await expect(editor(page).locator(".katex").first()).toBeVisible();
  await expect(editor(page).locator("iframe[src*='youtube-nocookie.com']")).toHaveCount(1);
  await editor(page).locator("p").last().click();
  await page.locator("[data-image-picker]").setInputFiles(testImage("small.png"));
  await expect(editor(page).locator("img[data-blob]")).toHaveAttribute("src", /^blob:/);
  await page.getByRole("button", { name: "Preview" }).click();
  await page.getByRole("tab", { name: "Markdown" }).click();
  await page.keyboard.press("ControlOrMeta+s");
  await expect.poll(() => api.knotBlobs.get("k1")?.length ?? 0).toBeGreaterThan(0);

  await page.goto("/settings");
  await expect(page.locator("[data-session]").first()).toBeVisible();
  expect(violations).toEqual([]);

  // An inline script (what an injection would add) is blocked
  const ran = await page.evaluate(() => {
    const script = document.createElement("script");
    script.textContent = "window.__injected = true";
    document.body.append(script);
    return (window as unknown as { __injected?: boolean }).__injected ?? false;
  });
  expect(ran).toBe(false);
  await expect.poll(() => violations).toEqual(["/settings: script-src-elem inline"]);
});

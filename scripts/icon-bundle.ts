import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { getIcons } from "@iconify/utils";
import type { IconifyJSON } from "@iconify/types";

// The icon sets the app uses (each is an @iconify-json/<prefix> package)
const PREFIXES = ["lucide", "tabler"];
// "lucide:pin" or 'tabler:row-remove' in the source: every icon is named in full
const ICON_NAME = new RegExp(`["'\`](${PREFIXES.join("|")}):([a-z0-9-]+)["'\`]`, "g");

/**
 * Lists the source files (.vue and .ts) under a directory.
 *
 * @param {string} dir The directory
 * @returns {string[]} The files' paths
 */
function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory()
      ? sourceFiles(join(dir, e.name))
      : /\.(vue|ts)$/.test(e.name)
        ? [join(dir, e.name)]
        : [],
  );
}

/**
 * Writes the icons the app uses into one small JSON file, so the app never
 * fetches icons at runtime (no request to Iconify's API, works offline, and
 * the CSP doesn't have to allow it). `vite.config.ts` runs this when the dev
 * server starts and on every build.
 *
 * 1. Find every icon name in `src` ("lucide:pin", "tabler:row-remove").
 * 2. Take just those icons from the installed icon sets (@iconify-json).
 * 3. Write them to `outFile`, only when they changed (no needless reload).
 *    `main.ts` registers them with `addCollection`.
 *
 * Example: `<Icon icon="lucide:pin" />` in a component puts "pin" in the
 * lucide part of the file.
 *
 * @param {string} srcDir The app's source directory
 * @param {string} outFile The JSON file to write
 * @throws {Error} If a name isn't in its icon set (a typo)
 */
export function writeIconBundle(srcDir: string, outFile: string) {
  const names = new Map<string, Set<string>>(PREFIXES.map((p) => [p, new Set()]));
  for (const file of sourceFiles(srcDir))
    for (const [, prefix, name] of readFileSync(file, "utf8").matchAll(ICON_NAME))
      names.get(prefix!)!.add(name!);

  const require = createRequire(import.meta.url);
  const sets: IconifyJSON[] = [];
  for (const [prefix, used] of names) {
    if (!used.size) continue;
    const all = require(`@iconify-json/${prefix}/icons.json`) as IconifyJSON;
    const subset = getIcons(all, [...used].sort(), true);
    const missing = subset?.not_found ?? [];
    if (!subset || missing.length) throw new Error(`Unknown ${prefix} icons: ${missing.join(", ")}`);
    delete subset.not_found;
    sets.push(subset);
  }

  const json = JSON.stringify(sets);
  let old = "";
  try {
    old = readFileSync(outFile, "utf8");
  } catch {
    // Not written yet
  }
  if (json !== old) writeFileSync(outFile, json);
}

import { writeFileSync } from "node:fs";
import { appIconShape } from "../src/lib/appIcon";

/**
 * Writes the app's icon as `public/favicon.svg`: the knot of `lib/appIcon.ts`, a white rope on
 * a near-black square (monochrome, so it suits any theme; the app bar's logo follows the theme
 * instead, see AppIcon.vue). It is the browser tab's icon, and the source of the other icons
 * (`bun run icons` also runs @vite-pwa/assets-generator, see pwa-assets.config.ts).
 *
 * Example: `bun run icons` (runs this script first, then runs the generator).
 */

const BACKGROUND = "#171717"; // as in pwa-assets.config.ts
const ROPE = "#fafafa";

const phase = process.env.ICON_PHASE ? Number(process.env.ICON_PHASE) : undefined;
const out = process.env.ICON_OUT ?? "public";
const { viewBox, square, rope, path, overs } = appIconShape(phase);

const stroke = (pts: string, color: string, w: number, cap: string) =>
  `<polyline points="${pts}" stroke="${color}" stroke-width="${w.toFixed(2)}" stroke-linecap="${cap}"/>`;
const strands = [
  stroke(path, ROPE, rope, "round"),
  stroke(path, BACKGROUND, rope / 2, "round"),
  ...overs.flatMap((o) => [
    stroke(o.outline, ROPE, rope, "butt"),
    stroke(o.fill, BACKGROUND, rope / 2, "round"),
  ]),
].join("");

const { x, y, size, radius } = square;
const svg =
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}">` +
  `<rect x="${x.toFixed(2)}" y="${y.toFixed(2)}" width="${size.toFixed(2)}" height="${size.toFixed(2)}" rx="${radius.toFixed(2)}" fill="${BACKGROUND}"/>` +
  `<g fill="none" stroke-linejoin="round">${strands}</g></svg>\n`;

writeFileSync(`${out}/favicon.svg`, svg);

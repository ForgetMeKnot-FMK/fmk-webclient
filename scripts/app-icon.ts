import { writeFileSync } from "node:fs";
import { frameAt, ROPE_WIDTH } from "../src/lib/knotAnimation";

/**
 * The app's icon: one tight knot from the loading animation (lib/knotAnimation.ts), a cream rope
 * on the default theme's dark olive (lemonade's `neutral` and `base-100`, as hex: icon tools
 * don't all read oklch), in a rounded square. Writes `public/favicon.svg`: the browser tab's
 * icon, and the source of the other icons (`bun run icons` also runs
 * @vite-pwa/assets-generator, see pwa-assets.config.ts).
 *
 * 1. Take the animation's frame where the knot is pulled almost tight (`PHASE`).
 * 2. Find the knot: the points off the straight thread, in groups along it (the frame also has
 *    knots tied before); keep the widest group.
 * 3. Frame a square around it, with a margin; the thread runs out of both sides.
 * 4. Draw the rope as the loader does: an outline, its middle in the background color, and the
 *    strands on top drawn again where they cross.
 *
 * Example: `bun run icons` (this script, then the generator).
 */

const BACKGROUND = "#343300"; // oklch(30.98% 0.075 108.6)
const ROPE = "#f8fdef"; // oklch(98.71% 0.02 123.72)
const MARGIN = 0.22; // around the knot, as a share of the square
const RADIUS = 0.22; // the corners, as a share of the square
// Almost tight: its crossings still draw cleanly (later frames show small seams at small sizes)
const PHASE = 0.5;

const phase = Number(process.env.ICON_PHASE ?? PHASE);
const out = process.env.ICON_OUT ?? "public";
const frame = frameAt(phase);
const points = (s: string) => s.split(" ").map((p) => p.split(",").map(Number) as [number, number]);

// The straight thread's height: the most common y
const path = points(frame.path);
const counts = new Map<string, number>();
for (const [, y] of path) counts.set(y.toFixed(1), (counts.get(y.toFixed(1)) ?? 0) + 1);
const line = Number([...counts].sort((a, b) => b[1] - a[1])[0]![0]);

// The knots: points off the thread, split where they are far apart along it
const off = path.filter(([, y]) => Math.abs(y - line) > 0.5).sort((a, b) => a[0] - b[0]);
const groups: [number, number][][] = [[off[0]!]];
for (const p of off.slice(1))
  if (p[0] - groups.at(-1)!.at(-1)![0] < ROPE_WIDTH * 1.5) groups.at(-1)!.push(p);
  else groups.push([p]);
const width = (g: [number, number][]) => Math.max(...g.map((p) => p[0])) - Math.min(...g.map((p) => p[0]));
const knot = groups.reduce((a, b) => (width(b) > width(a) ? b : a));

const xs = knot.map((p) => p[0]);
const ys = [...knot.map((p) => p[1]), line];
const inner = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) + ROPE_WIDTH;
const size = inner / (1 - 2 * MARGIN);
const x0 = (Math.min(...xs) + Math.max(...xs)) / 2 - size / 2;
const y0 = (Math.min(...ys) + Math.max(...ys)) / 2 - size / 2;

const stroke = (pts: string, color: string, w: number, cap: string) =>
  `<polyline points="${pts}" stroke="${color}" stroke-width="${w.toFixed(2)}" stroke-linecap="${cap}"/>`;
const rope = [
  stroke(frame.path, ROPE, ROPE_WIDTH, "round"),
  stroke(frame.path, BACKGROUND, ROPE_WIDTH / 2, "round"),
  ...frame.overs.flatMap((o) => [
    stroke(o.outline, ROPE, ROPE_WIDTH, "butt"),
    stroke(o.fill, BACKGROUND, ROPE_WIDTH / 2, "round"),
  ]),
].join("");

const svg =
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x0.toFixed(2)} ${y0.toFixed(2)} ${size.toFixed(2)} ${size.toFixed(2)}">` +
  `<rect x="${x0.toFixed(2)}" y="${y0.toFixed(2)}" width="${size.toFixed(2)}" height="${size.toFixed(2)}" rx="${(size * RADIUS).toFixed(2)}" fill="${BACKGROUND}"/>` +
  `<g fill="none" stroke-linejoin="round">${rope}</g></svg>\n`;

writeFileSync(`${out}/favicon.svg`, svg);

import { frameAt, ROPE_WIDTH } from "./knotAnimation"; // relative: scripts/app-icon.ts imports this too

/**
 * The app's icon: one tight knot from the loading animation (lib/knotAnimation.ts), in a
 * rounded square. Only its shape: the colors are the caller's (the favicon's are fixed, see
 * scripts/app-icon.ts; the app bar's logo follows the theme, see AppIcon.vue).
 *
 * 1. Take the animation's frame where the knot is pulled almost tight (`PHASE`).
 * 2. Find the knot: the points off the straight thread, in groups along it (the frame also has
 *    knots tied before); keep the widest group.
 * 3. Frame a square around it, with a margin; the thread runs out of both sides.
 * 4. The rope is drawn as the loader does: an outline, its middle in the square's color, and
 *    the strands on top drawn again where they cross (`overs`).
 *
 * Example: `appIconShape().viewBox` is the square around the knot, as an SVG viewBox.
 */

const MARGIN = 0.22; // around the knot, as a share of the square
const RADIUS = 0.22; // the corners, as a share of the square
// Almost tight: its crossings still draw cleanly (later frames show small seams at small sizes)
const PHASE = 0.5;

export type AppIconShape = {
  viewBox: string;
  square: { x: number; y: number; size: number; radius: number };
  rope: number; // the rope's width; its middle is half of it
  path: string; // the thread (SVG polyline points)
  overs: { outline: string; fill: string }[]; // strands drawn again on top where they cross
};

/**
 * The icon's shape.
 *
 * @param {number} [phase] The animation's phase to take the knot from (default `PHASE`)
 * @returns {AppIconShape} The square, the rope's width and its polylines
 */
export function appIconShape(phase = PHASE): AppIconShape {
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
  const width = (g: [number, number][]) =>
    Math.max(...g.map((p) => p[0])) - Math.min(...g.map((p) => p[0]));
  const knot = groups.reduce((a, b) => (width(b) > width(a) ? b : a));

  const xs = knot.map((p) => p[0]);
  const ys = [...knot.map((p) => p[1]), line];
  const inner =
    Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) + ROPE_WIDTH;
  const size = inner / (1 - 2 * MARGIN);
  const x = (Math.min(...xs) + Math.max(...xs)) / 2 - size / 2;
  const y = (Math.min(...ys) + Math.max(...ys)) / 2 - size / 2;

  return {
    viewBox: [x, y, size, size].map((n) => n.toFixed(2)).join(" "),
    square: { x, y, size, radius: size * RADIUS },
    rope: ROPE_WIDTH,
    path: frame.path,
    overs: frame.overs,
  };
}

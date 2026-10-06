/**
 * A thread with overhand knots being tied along it, one after another, as a
 * seamless loop. Used by KnotLoader.
 *
 * How a knot is tied (as in real knot-tying guides):
 *
 * 1. The thread lies straight. The thread for the knot is fed in from the
 *    right: it slides left along the line, then rises into a loop, and the free
 *    end passes through it (the loose overhand knot).
 * 2. The knot tightens toward its left end. The thread it no longer needs runs
 *    back out to the right.
 * 3. Everything slides left until the knot has left the frame. The frame then
 *    matches the start, and the next knot is tied: one knot on screen at a time.
 *
 * The knot's shape is the trefoil from knot theory with one outer lobe opened
 * up (an overhand knot is a trefoil with its ends left open). The thread keeps
 * its length throughout, so it slides as it would for real. Over and under at
 * crossings come from the knot's depth (z), found again on every frame.
 *
 * Example: `frameAt(0.3)` gives the loose knot being formed, as polylines for
 * an SVG in a VIEW_WIDTH by VIEW_HEIGHT box.
 */

type Point = [x: number, y: number, z: number];

const N = 420; // points along the thread of one knot
const OPEN = 1.9; // how much of the trefoil is opened up for the loose ends
const TAIL = 0.9; // straight thread after each loose end
const K_TIGHT = 0.36; // the tight knot's size, compared with the loose one
const CHAIN_POINTS = 500; // points along the thread in view

const trefoil = (t: number): Point => [
  Math.sin(t) + 2 * Math.sin(2 * t),
  Math.cos(t) - 2 * Math.cos(2 * t),
  -Math.sin(3 * t),
];
const ease = (x: number) => (x < 0.5 ? 2 * x * x : 1 - (-2 * x + 2) ** 2 / 2);
const clamp = (x: number) => Math.max(0, Math.min(1, x));
const length2d = (pts: Point[]) =>
  pts.reduce(
    (sum, p, i) => (i ? sum + Math.hypot(p[0] - pts[i - 1]![0], p[1] - pts[i - 1]![1]) : 0),
    0,
  );

/**
 * Spreads `n` points evenly along a polyline, by length (z follows along).
 *
 * @param {Point[]} pts The polyline
 * @param {number} n How many points to make
 * @returns {Point[]} The new points
 */
function resample(pts: Point[], n: number): Point[] {
  const cum = [0];
  for (let i = 1; i < pts.length; i++)
    cum.push(cum[i - 1]! + Math.hypot(pts[i]![0] - pts[i - 1]![0], pts[i]![1] - pts[i - 1]![1]));
  const total = cum.at(-1)!;
  const out: Point[] = [];
  let j = 0;
  for (let k = 0; k < n; k++) {
    const d = (total * k) / (n - 1);
    while (j < pts.length - 2 && cum[j + 1]! < d) j++;
    const u = (d - cum[j]!) / (cum[j + 1]! - cum[j]! || 1);
    const a = pts[j]!,
      b = pts[j + 1]!;
    out.push([a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u]);
  }
  return out;
}

/**
 * The loose overhand knot with its ends: the trefoil without its bottom lobe,
 * so both ends leave downward, curve out to their sides, and run on along the
 * line `yLine`.
 */
const { LOOSE, yLine } = (() => {
  const body: Point[] = [];
  for (let i = 0; i <= 700; i++)
    body.push(trefoil(Math.PI + OPEN / 2 + (2 * Math.PI - OPEN) * (i / 700)));
  const line = Math.min(body[0]![1], body.at(-1)![1]) - 0.9;
  const tail = (end: Point, next: Point, side: number): Point[] => {
    const dx = end[0] - next[0],
      dy = end[1] - next[1],
      n = Math.hypot(dx, dy);
    const c = [end[0] + (dx / n) * 1.3, end[1] + (dy / n) * 1.3];
    const to = [end[0] + side * 2.4, line];
    const pts: Point[] = [];
    for (let k = 1; k <= 30; k++) {
      const u = k / 30,
        a = (1 - u) ** 2,
        b = 2 * (1 - u) * u,
        d = u * u;
      pts.push([a * end[0] + b * c[0]! + d * to[0]!, a * end[1] + b * c[1]! + d * to[1]!, 0]);
    }
    pts.push([to[0]! + side * TAIL, line, 0]);
    return pts;
  };
  const ordered = body[0]![0] < body.at(-1)![0] ? body : body.slice().reverse();
  const left = tail(ordered[0]!, ordered[1]!, -1).reverse();
  const right = tail(ordered.at(-1)!, ordered.at(-2)!, 1);
  return { LOOSE: resample([...left, ...ordered, ...right], N), yLine: line };
})();

const onLine = (p: Point) => Math.abs(p[1] - yLine) < 1e-6;
const bodyStart = LOOSE.findIndex((p) => !onLine(p));
const bodyEnd = LOOSE.length - 1 - [...LOOSE].reverse().findIndex((p) => !onLine(p));
const bodyIdx = bodyEnd - bodyStart;
const loBody = LOOSE.slice(bodyStart, bodyEnd + 1);
const step = length2d(LOOSE) / (N - 1); // thread between two points
const anchor = LOOSE[0]![0]; // the knot's thread starts here while it is tied
const SLID = LOOSE.map((_, i) => anchor + i * step); // each point, with the thread straight
const consumed = SLID[N - 1]! - LOOSE[N - 1]![0]; // thread the loose knot takes in

/**
 * Forming (step 1): the thread slides left as the knot takes it in, and each
 * point rises from there into the loose knot (the left side first, the free
 * end last).
 *
 * @param {number} p Progress, 0 (straight) to 1 (loose knot)
 * @returns {Point[]} The thread
 */
function forming(p: number): Point[] {
  const f = consumed * ease(p);
  return LOOSE.map((lp, i) => {
    const u = ease(clamp((p - (i / (N - 1)) * 0.45) / 0.55));
    const share = i <= bodyStart ? 0 : i > bodyEnd ? 1 : (i - bodyStart) / (bodyIdx || 1);
    const sx = SLID[i]! - f * share;
    return [sx + (lp[0] - sx) * u, yLine + (lp[1] - yLine) * u, lp[2] * u];
  });
}

/**
 * Tightening (step 2): the loose knot scaled down toward its left end. Its
 * left thread stays put; the thread it no longer needs goes to the right end.
 *
 * @param {number} k The knot's size: 1 is loose, K_TIGHT is tight
 * @returns {Point[]} The thread
 */
function tight(k: number): Point[] {
  const ax = loBody[0]![0];
  const scaled = loBody.map(([x, y, z]): Point => [ax + (x - ax) * k, yLine + (y - yLine) * k, z]);
  const be = bodyStart + bodyIdx * k;
  const at = (u: number): Point => {
    const f = u * (scaled.length - 1),
      a = Math.floor(f),
      b = Math.min(scaled.length - 1, a + 1);
    const pa = scaled[a]!,
      pb = scaled[b]!,
      t = f - a;
    return [pa[0] + (pb[0] - pa[0]) * t, pa[1] + (pb[1] - pa[1]) * t, pa[2] + (pb[2] - pa[2]) * t];
  };
  return LOOSE.map((p, i): Point => {
    if (i <= bodyStart) return p;
    if (i <= be) return at((i - bodyStart) / (be - bodyStart));
    return [scaled.at(-1)![0] + (i - be) * step, yLine, 0];
  });
}

const TIGHT = tight(K_TIGHT);
// The tied knot, as copied along the thread: its knot part plus a little line each side
const tied = (() => {
  const idx = TIGHT.map((p, i) => (onLine(p) ? -1 : i)).filter((i) => i >= 0);
  const pts = TIGHT.slice(idx[0]! - 3, idx.at(-1)! + 4);
  const xs = pts.map((p) => p[0]);
  return {
    pts,
    left: Math.min(...xs),
    right: Math.max(...xs),
    center: (Math.min(...xs) + Math.max(...xs)) / 2,
  };
})();

// The frame: around the loose knot
const xsBody = loBody.map((p) => p[0]),
  ysBody = loBody.map((p) => p[1]);
const view = {
  minX: Math.min(...xsBody) - 1.2,
  maxX: Math.max(...xsBody) + 1.2,
  minY: Math.min(...ysBody, yLine) - 0.9,
  maxY: Math.max(...ysBody, yLine) + 0.9,
};
// Knots are this far apart: the last one is out of the frame (and left of the thread being
// tied) before the next one is tied
const half = (tied.right - tied.left) / 2;
const SPACING = Math.max(tied.center - view.minX + half + 0.6, tied.center - anchor + half + 0.5);
const prevCenter = tied.center - SPACING;

/** The box the frames are drawn in (SVG units); the height follows the knot's shape */
export const VIEW_WIDTH = 100;
const scale = VIEW_WIDTH / (view.maxX - view.minX);
export const VIEW_HEIGHT = (view.maxY - view.minY) * scale;
/** The rope's width in the same units */
export const ROPE_WIDTH = VIEW_WIDTH * 0.085; // thick enough to read as a rope at small sizes
/** The phase where the knot is tight and still in the middle (for reduced motion) */
export const TIGHT_PHASE = 0.57;

/**
 * The thread in view at a point of the cycle.
 *
 * @param {number} phase 0 to 1 (0 and 1 look the same)
 * @returns {Point[]} The thread, in view coordinates (y down)
 */
function threadAt(phase: number): Point[] {
  const piece =
    phase < 0.38
      ? forming(phase / 0.38)
      : phase < 0.55
        ? tight(1 - (1 - K_TIGHT) * ease((phase - 0.38) / 0.17))
        : TIGHT;
  const slide = phase < 0.6 ? 0 : phase < 0.95 ? SPACING * ease((phase - 0.6) / 0.35) : SPACING;
  const pts: Point[] = [[view.minX - 5, yLine, 0]];
  for (let j = 3; j >= 1; j--) {
    const dx = prevCenter - (j - 1) * SPACING - slide - tied.center;
    if (tied.right + dx < view.minX - 2) continue;
    for (const [x, y, z] of tied.pts) pts.push([x + dx, y, z]);
  }
  for (const [x, y, z] of piece) pts.push([x - slide, y, z]);
  pts.push([view.maxX + 5, yLine, 0]);
  return resample(pts, CHAIN_POINTS).map(([x, y, z]) => [
    (x - view.minX) * scale,
    (view.maxY - y) * scale,
    z,
  ]);
}

// Where two segments cross: the fractions along each, or null
function crossing(a: Point, b: Point, c: Point, d: Point): [number, number] | null {
  const den = (b[0] - a[0]) * (d[1] - c[1]) - (b[1] - a[1]) * (d[0] - c[0]);
  if (!den) return null;
  const u = ((c[0] - a[0]) * (d[1] - c[1]) - (c[1] - a[1]) * (d[0] - c[0])) / den;
  const v = ((c[0] - a[0]) * (b[1] - a[1]) - (c[1] - a[1]) * (b[0] - a[0])) / den;
  return u >= 0 && u <= 1 && v >= 0 && v <= 1 ? [u, v] : null;
}

/** One frame: the whole thread, and short pieces drawn again on top where it crosses over */
export type KnotFrame = { path: string; overs: { outline: string; fill: string }[] };

/**
 * One frame of the animation, as SVG polyline points.
 *
 * 1. Lay out the thread for this phase.
 * 2. Find where it crosses itself (only checking segments near each other).
 *    At each crossing, the strand with the higher z is on top.
 * 3. The thread is drawn once (`path`). Each strand on top is drawn again over
 *    it (`overs`): its outline with square ends and its middle a little longer,
 *    so the patch blends into the rope.
 *
 * @param {number} phase 0 to 1
 * @returns {KnotFrame} The frame
 */
export function frameAt(phase: number): KnotFrame {
  const q = threadAt(phase);
  const near = ROPE_WIDTH * 2.5;
  const ontop: number[] = [];
  for (let i = 0; i < q.length - 1; i++)
    for (let j = i + 6; j < q.length - 1; j++) {
      const a = q[i]!,
        c = q[j]!;
      if (Math.abs(a[0] - c[0]) > near || Math.abs(a[1] - c[1]) > near) continue;
      const hit = crossing(a, q[i + 1]!, c, q[j + 1]!);
      if (!hit) continue;
      const zi = a[2] + (q[i + 1]![2] - a[2]) * hit[0];
      const zj = c[2] + (q[j + 1]![2] - c[2]) * hit[1];
      ontop.push(zi > zj ? i : j);
    }
  const pts = (a: number, b: number) =>
    q
      .slice(Math.max(0, a), Math.min(q.length - 1, b) + 1)
      .map((p) => `${p[0].toFixed(2)},${p[1].toFixed(2)}`)
      .join(" ");
  const reach = 8; // points each side of a crossing
  return {
    path: pts(0, q.length - 1),
    overs: ontop.map((k) => ({
      outline: pts(k - reach, k + reach + 1),
      fill: pts(k - reach - 2, k + reach + 3),
    })),
  };
}

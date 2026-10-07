// A card's place in its section (pinned or others): higher comes first. Cards saved before
// `order` existed use their last edit time
type Ordered = { id: string; order: number | null; updatedAt: number };

// The smallest gap a drop may split. Orders are times in ms (about 1.7e12), where doubles still
// tell apart steps of about 0.0002: far below this
const MIN_GAP = 0.01;
// The gap between cards after a renumbering (1 s, in the same ms as `Date.now()`)
const STEP = 1000;

export const orderOf = (c: Ordered) => c.order ?? c.updatedAt;

/**
 * The new orders after a drop. Usually only the moved card changes: its order
 * goes between its new neighbours, so a drag is one save.
 *
 * 1. Between two cards: halfway between their orders.
 * 2. At the top: one above the first. At the bottom: one below the last.
 * 3. Each drop into the same gap halves it. Once it is too small to split
 *    (or two cards share an order), the whole section is renumbered instead:
 *    the top card keeps its order, and each next one is 1 s lower. Only the
 *    cards whose order changes are returned (one save each).
 *
 * Example: dropped between orders 300 and 100, the card gets 200. At the top,
 * above 300, it gets 301.
 *
 * @param {Ordered[]} list The section in its new order (the moved card included)
 * @param {number} i The moved card's new position
 * @returns {Map<string, number>} The new order of each card that changes, by id
 */
export function dropOrders(list: Ordered[], i: number): Map<string, number> {
  const card = list[i];
  if (!card) return new Map();
  const above = list[i - 1];
  const below = list[i + 1];
  if (!above && !below) return new Map();
  if (!above) return new Map([[card.id, orderOf(below!) + 1]]);
  if (!below) return new Map([[card.id, orderOf(above) - 1]]);
  const [high, low] = [orderOf(above), orderOf(below)];
  if (high - low >= 2 * MIN_GAP) return new Map([[card.id, (high + low) / 2]]);

  const top = orderOf(list[0]!);
  const orders = new Map<string, number>();
  list.forEach((c, j) => {
    if (orderOf(c) !== top - j * STEP || c.order === null) orders.set(c.id, top - j * STEP);
  });
  return orders;
}

/**
 * A knot card's place in among pinned/unpinned knots.
 *
 * Higher `order` => placed first
 *
 * If there is no `order` on a card, the last updated value is used
 * as a fallback for ordering the card.
 *
 * To keep in-line with the `updatedAt` values, the `order` value is in milliseconds.
 * This is not an actual timestamp, rather only a similar looking value.
 */
type Ordered = { id: string; order: number | null; updatedAt: number };

/**
 * A "gap" indicates how far apart the `order` of two neighboring cards are.
 *
 * If a card is dropped between two other cards, its `order` is set to a halfway
 * point between the `order` values of the two other cards. This halves the "gap".
 *
 * The minimum allowed gap that a drop is allowed to split is `MIN_GAP`. Any gap
 * below this value cannot be split again. The section will then be renumbered
 * with gaps of 1000 (see `STEP`).
 */
const MIN_GAP = 0.01;

/**
 * The gap between cards after a renumbering is done.
 */
const STEP = 1000;

/* Get the order of a knot card, falls back to its last updated timestamp */
export const orderOf = (c: Ordered) => c.order ?? c.updatedAt;

/**
 * After a drop, gets the updated `order`s of the relevant knot cards.
 * Usually, only the moved card changes, but if the `MIN_GAP` limit is
 * encountered, the orders need to be renumbered.
 *
 * We maintain a mapping between the card IDs and their updated `order`, for
 * the cards that had their `order` changed. We return this mapping here.
 *
 * Steps:
 * 1. When a card is dropped at the top, its `order` is set to being the first
 *    card's `order` + 1.
 * 2. If the card is dropped at the bottom, then its the last card's `order` - 1.
 * 3. When a card is dropped between two cards, its `order` is set to being
 *    halfway between the two cards' orders, given that the gap between the two
 *    cards is higher than `MIN_GAP`.
 * 4. In case the gap is lower than `MIN_GAP`, we renumber all the cards in the
 *    section. The top card's `order` is unchanged. The next one is set to the previous
 *    card's `order` - 1000. And this continues until all the cards in the section has
 *    been renumbered.
 * 5. We return the mapping between the card IDs and their new `order` for the cards
 *    that had their `order` changed.
 *
 * @param {Ordered[]} list The section in its new order (the moved card included)
 * @param {number} i The moved card's new position
 * @returns {Map<string, number>} The new order of each card that changes, by ID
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

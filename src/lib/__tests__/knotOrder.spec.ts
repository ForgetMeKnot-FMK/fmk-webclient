import { dropOrders, orderOf } from "@/lib/knotOrder";
import { describe, expect, it } from "vitest";

const card = (id: string, order: number | null, updatedAt = 0) => ({ id, order, updatedAt });

describe("orderOf", () => {
  it("is the order, or the last edit time without one", () => {
    expect(orderOf(card("a", 5, 9))).toBe(5);
    expect(orderOf(card("a", null, 9))).toBe(9);
  });
});

describe("dropOrders", () => {
  it("puts the card halfway between its neighbours", () => {
    const list = [card("a", 300), card("m", 50), card("b", 100)];
    expect(dropOrders(list, 1)).toEqual(new Map([["m", 200]]));
  });

  it("puts it just above the first, or just below the last", () => {
    expect(dropOrders([card("m", 1), card("a", 300)], 0)).toEqual(new Map([["m", 301]]));
    expect(dropOrders([card("a", 300), card("m", 999)], 1)).toEqual(new Map([["m", 299]]));
  });

  it("changes nothing for a card alone, or a bad index", () => {
    expect(dropOrders([card("m", 1)], 0).size).toBe(0);
    expect(dropOrders([card("a", 1)], 5).size).toBe(0);
  });

  it("uses the last edit time of cards without an order", () => {
    const list = [card("a", null, 300), card("m", 1), card("b", null, 100)];
    expect(dropOrders(list, 1)).toEqual(new Map([["m", 200]]));
  });

  it("renumbers the section once a gap is used up, saving only what changes", () => {
    // Many drops into one gap: 1000 and 1000.005 can't be split any more
    const list = [card("a", 3000), card("b", 1000.005), card("m", 0), card("c", 1000)];
    expect(dropOrders(list, 2)).toEqual(
      new Map([
        ["b", 2000],
        ["m", 1000],
        ["c", 0],
      ]),
    );
  });

  it("renumbers when two neighbours share an order", () => {
    const list = [card("a", 5000), card("m", 0), card("b", 5000)];
    expect(dropOrders(list, 1)).toEqual(
      new Map([
        ["m", 4000],
        ["b", 3000],
      ]),
    );
  });

  it("keeps halving for a long while with real times", () => {
    const now = Date.now();
    let low = now - 60_000;
    for (let i = 0; i < 20; i++) {
      const next = dropOrders([card("a", now), card("m", 0), card("b", low)], 1);
      expect(next.size).toBe(1);
      low = next.get("m")!;
    }
  });
});

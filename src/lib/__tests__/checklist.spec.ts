import { checklistsFirst, splitTicked } from "@/lib/checklist";
import { describe, expect, it } from "vitest";

const ticked = (s: string) => s === s.toUpperCase();

describe("splitTicked", () => {
  it("puts unticked items first, each in their order", () => {
    expect(splitTicked(["a", "B", "c", "D"], ticked)).toEqual(["a", "c", "B", "D"]);
  });

  it("gives null when the list is in order", () => {
    expect(splitTicked(["a", "c", "B", "D"], ticked)).toBeNull();
    expect(splitTicked([], ticked)).toBeNull();
  });

  it("moves a newly ticked item to the top of the ticked ones", () => {
    // [a, b, C] and b is ticked: [a, B, C] is already split, B above C
    expect(splitTicked(["a", "B", "C"], ticked)).toBeNull();
    // [a, X, b] with X just ticked above b: X goes below b, above older ticked ones
    expect(splitTicked(["a", "X", "b", "C"], ticked)).toEqual(["a", "b", "X", "C"]);
  });

  it("moves a newly unticked item to the end of the unticked ones", () => {
    expect(splitTicked(["a", "b", "x", "C"], ticked)).toBeNull();
    expect(splitTicked(["a", "B", "x", "C"], ticked)).toEqual(["a", "x", "B", "C"]);
  });
});

describe("checklistsFirst", () => {
  it("lists unticked items first, then counts the ticked ones", () => {
    expect(checklistsFirst(["- [x] Eggs", "- [ ] Milk", "- [x] Tea"])).toEqual([
      "- [ ] Milk",
      "",
      "\\+ 2 checked items",
    ]);
  });

  it("keeps nested lines with their item, and leaves other lines alone", () => {
    const lines = ["Intro", "- [x] Pack", "  - socks", "- [ ] Book", "  - window seat", "Outro"];
    expect(checklistsFirst(lines)).toEqual([
      "Intro",
      "- [ ] Book",
      "  - window seat",
      "",
      "\\+ 1 checked item",
      "Outro",
    ]);
  });

  it("adds nothing when no item is ticked", () => {
    expect(checklistsFirst(["- [ ] a", "- [ ] b"])).toEqual(["- [ ] a", "- [ ] b"]);
  });
});

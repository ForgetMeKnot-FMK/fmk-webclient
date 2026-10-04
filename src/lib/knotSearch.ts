import type { KnotAttributesData } from "@/lib/FMK/crypto";
import MiniSearch from "minisearch";

// The index's search: text, plus an optional category (with its subcategories) and label
export type KnotSearch = { text: string; category: string | null; label: string | null };
type SearchableKnot = KnotAttributesData & { id: string };

export const emptySearch = (): KnotSearch => ({ text: "", category: null, label: null });

// Word index over the knots' title, preview and tags (MiniSearch): every word must match
// the start of some indexed word, ignoring case. Build it again when the knots change
export function buildSearchIndex(knots: SearchableKnot[]) {
  const index = new MiniSearch<SearchableKnot>({
    fields: ["title", "preview", "tags"],
    extractField: (k, field) =>
      field === "tags" ? k.tags.join(" ") : String(k[field as keyof SearchableKnot] ?? ""),
    searchOptions: { prefix: true, combineWith: "AND" },
  });
  index.addAll(knots);
  return index;
}

/*
Builds the test for one search. A knot must match every part.

1. Split the text at spaces. A word starting with "#" is a tag: some tag of the
   knot must start with it (ignoring case).
2. The other words go to the index: each must start some word of the title,
   the preview or a tag.
3. With a category, the knot must be in it or in a category under it
   (`categoryIds`: the category and its subcategories).
4. With a label, the knot must have it.

Example: "#rec dal" matches a knot tagged "Recipe" whose title is "Dal".
*/
export function searchMatcher(
  search: KnotSearch,
  categoryIds: string[],
  index: ReturnType<typeof buildSearchIndex>,
) {
  const words = search.text.split(/\s+/).filter(Boolean);
  const tags = words
    .filter((w) => w.startsWith("#") && w.length > 1)
    .map((w) => w.slice(1).toLowerCase());
  const plain = words.filter((w) => !w.startsWith("#"));
  const hits = plain.length ? new Set(index.search(plain.join(" ")).map((r) => r.id)) : null;
  return (k: SearchableKnot) => {
    if (search.category && !(k.category && categoryIds.includes(k.category))) return false;
    if (search.label && !k.labels.includes(search.label)) return false;
    if (!tags.every((t) => k.tags.some((kt) => kt.toLowerCase().startsWith(t)))) return false;
    return !hits || hits.has(k.id);
  };
}

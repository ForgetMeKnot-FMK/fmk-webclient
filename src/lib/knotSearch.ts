import type { KnotAttributesData } from "@/lib/FMK/crypto";
import MiniSearch from "minisearch";

// The index's search: text, plus an optional category (with its subcategories) and label, and
// whether archived knots are left out (the default), included, or the only ones
export type ArchiveFilter = "exclude" | "include" | "only";
export type KnotSearch = {
  text: string;
  category: string | null;
  label: string | null;
  archive: ArchiveFilter;
};
type SearchableKnot = KnotAttributesData & { id: string };

export const emptySearch = (): KnotSearch => ({
  text: "",
  category: null,
  label: null,
  archive: "exclude",
});

/**
 * Builds the word index the search uses (MiniSearch) over each knot's title,
 * preview and tags. A searched word must match the start of an indexed word,
 * ignoring case, and every word must match.
 *
 * Build it again when the knots change.
 *
 * Example: "gro eg" finds a knot titled "Groceries" with "- Eggs" in its preview.
 *
 * @param {SearchableKnot[]} knots The index's cards
 * @returns {MiniSearch<SearchableKnot>} The index
 */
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

/**
 * Builds the test for one search. A knot must match every part.
 *
 * 1. Split the text at spaces. A word starting with "#" is a tag: some tag of the
 *    knot must start with it (ignoring case).
 * 2. The other words go to the index: each must start some word of the title,
 *    the preview or a tag.
 * 3. With a category, the knot must be in it or in a category under it
 *    (`categoryIds`: the category and its subcategories).
 * 4. With a label, the knot must have it.
 * 5. Archived knots are left out, unless `archive` includes them ("include")
 *    or asks for only them ("only").
 *
 * Example: "#rec dal" matches a knot tagged "Recipe" whose title is "Dal".
 *
 * @param {KnotSearch} search The search: text, category and label
 * @param {string[]} categoryIds The category and its subcategories (empty without a category)
 * @param {ReturnType<typeof buildSearchIndex>} index The word index of the knots
 * @returns {(k: SearchableKnot) => boolean} The test for one knot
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
    if (search.archive === "exclude" ? k.archived : search.archive === "only" && !k.archived)
      return false;
    if (search.category && !(k.category && categoryIds.includes(k.category))) return false;
    if (search.label && !k.labels.includes(search.label)) return false;
    if (!tags.every((t) => k.tags.some((kt) => kt.toLowerCase().startsWith(t)))) return false;
    return !hits || hits.has(k.id);
  };
}

import type { KnotAttributesData } from "@/lib/FMK/crypto";
import MiniSearch from "minisearch";

/**
 * Knot Search.
 *
 * The knot search is done over the index, i.e. only the knot attributes.
 * We can search by text, and also optionally include a category, a label, and
 * a filter for including/excluding/only archived knots.
 *
 * Tags are searchable using `#query`.
 *
 * This will NOT go over a knot's full content, as it is encrypted.
 */
export type ArchiveFilter = "exclude" | "include" | "only";
export type KnotSearch = {
  text: string;
  category: string | null;
  label: string | null;
  archive: ArchiveFilter;
};
type SearchableKnot = KnotAttributesData & { id: string };

/* Gets an empty knot search instance */
export const emptySearch = (): KnotSearch => ({
  text: "",
  category: null,
  label: null,
  archive: "exclude",
});

/**
 * Build a word index that is needed by `MiniSearch`.
 *
 * The word index includes each knot's:
 * + Title
 * + Preview text
 * + Tags
 *
 * Search strictness: Any searched word must match the start of an indexed word,
 * must ignore case, and every word must match.
 *
 * We need to build the index again when knots change.
 *
 * Example:
 *
 * If we search for "gro eg",
 * we can find a knot titled "Groceries"
 * with "- Eggs" in its preview.
 *
 * @param {SearchableKnot[]} knots The index's cards
 * @returns {MiniSearch<SearchableKnot>} The index
 */
export function buildSearchIndex(knots: SearchableKnot[]): MiniSearch<SearchableKnot> {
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
 * Builds the match test for one search. A knot must match all parts of the test.
 *
 * Steps:
 * 1. Split the query/text at spaces. Any word starting with "#"
 *    is considered a tag (case-insensitive).
 * 2. The other words will need to check the word index. Each of these words
 *    must match the start of any word in the index to count as a hit.
 * 3. For categories, the knot must be in it or in its subcategories
 *    (`categoryIds` contain the category and its subcategories).
 * 4. For labels, we can just check if the knot has the label.
 * 5. By default, archived knots are excluded, unless `archive` includes them
 *    ("include") or asks for only them ("only").
 *
 * Example: "#rec dal" matches a knot tagged "Recipe" whose title is "Dal".
 *
 * @param {KnotSearch} search The search query, i.e. text (can have tags), category, label
 * @param {string[]} categoryIds The category and its subcategories to match
 * @param {ReturnType<typeof buildSearchIndex>} index The word index of the knots
 * @returns {(k: SearchableKnot) => boolean} The match test for one knot
 */
export function searchMatcher(
  search: KnotSearch,
  categoryIds: string[],
  index: ReturnType<typeof buildSearchIndex>,
): (k: SearchableKnot) => boolean {
  const words = search.text.split(/\s+/).filter(Boolean);
  const tags = words
    .filter((w) => w.startsWith("#") && w.length > 1)
    .map((w) => w.slice(1).toLowerCase());
  const plain = words.filter((w) => !w.startsWith("#"));
  const hits = plain.length ? new Set(index.search(plain.join(" ")).map((r) => r.id)) : null;
  return (k: SearchableKnot) => {
    if (search.archive === "exclude" ? k.archived : search.archive === "only" && !k.archived) {
      return false;
    }
    if (search.category && !(k.category && categoryIds.includes(k.category))) {
      return false;
    }
    if (search.label && !k.labels.includes(search.label)) return false;
    if (!tags.every((t) => k.tags.some((kt) => kt.toLowerCase().startsWith(t)))) {
      return false;
    }
    return !hits || hits.has(k.id);
  };
}

import { KNOT_COLORS } from "@/lib/FMK/colors";
import type { KnotCategory, KnotLabel } from "@/lib/FMK/crypto";
import { useKnotsStore } from "@/stores/knots";
import { useUserAttributesStore } from "@/stores/userAttributes";
import { v4 as uuidv4 } from "uuid";
import { computed } from "vue";
/**
 **************************************************************************************************
 ***************************************** Knot Taxonomy ******************************************
 **************************************************************************************************
 *
 * This file deals with the categorization, labeling, and tagging of knots.
 * Mainly containing some CRUD utilities and related helper functions.
 */

export type Label = KnotLabel & { id: string };

/**
 * A Category entry in tree order.
 *
 * Here, `depth` refers to the depth of this entry in the tree. It is `0` when
 * it's the top-level (parent) category. In such a case the `parentId` will be `null`.
 *
 * The `path` is the list of categories from the top-level category to the current one.
 */
export type CategoryEntry = {
  id: string;
  name: string;
  parentId: string | null;
  depth: number;
  path: string[];
};

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);
const same = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: "base" }) === 0;

/**
 * Gets the swatch class from the knot card color.
 *
 * @param {string | null} color The knot card color
 * @returns {string | null} The swatch class, `null` when we have no color.
 */
export const swatchOf = (color: string | null): string | null =>
  KNOT_COLORS.find((c) => c.name === color)?.swatch ?? null;

/**
 * An error that occurs when making invalid changes.
 *
 * For example, an already-in-use name, a category moved to be under itself, etc.
 */
export class TaxonomyError extends Error {}

/**
 * Cleans a tag so that it has no extra characters (e.g. "#") or whitespace around it.
 *
 * @param {string} tag A tag string to be cleaned
 * @returns {string} The cleaned tag
 */
export const cleanTag = (tag: string): string => tag.trim().replace(/^#+/, "").trim();

/**
 * Finds or adds the current category from a given path,
 * within a provided map of all categories.
 *
 * The current category refers to the last category in the path, and if it does not
 * exist in the record, it adds it to the category tree.
 *
 * Example:
 *
 * with only the categoy "Life" saved,
 *
 * The path ["Life", "Garden"]
 *
 * will add the category "Garden" under the category "Life".
 *
 * @param {Record<string, KnotCategory>} all The categories, by ID
 * @param {string[]} names Category names, top-first
 * @returns {{ id: string | null, added: boolean }} The last category's ID, and whether
 *   anything was added
 */
export function addPath(all: Record<string, KnotCategory>, names: string[]) {
  let parentId: string | null = null;
  let added = false;
  for (const name of names) {
    const siblings = Object.entries(all).filter(([, c]) => (c.parentId ?? null) === parentId);
    const found = siblings.find(([, c]) => same(c.name, name));
    if (found) {
      parentId = found[0];
      continue;
    }
    const id = uuidv4();
    all[id] = { name, parentId, order: Math.max(-1, ...siblings.map(([, c]) => c.order)) + 1 };
    parentId = id;
    added = true;
  }
  return { id: parentId, added };
}

/**
 * The user's labels, categories and tags, for showing and picking them on cards,
 * in pickers and in the sidebar.
 *
 * Information about labels and categories are from the user attributes.
 *
 * Tags, and which labels/categories are added on a knot, are from the knot attributes.
 *
 * @returns The label list, the category tree (as a list), tags in use, lookup functions
 */
export function useTaxonomy() {
  const userAttributes = useUserAttributesStore();
  const knots = useKnotsStore();
  const registry = computed(() => userAttributes.data.knots);

  const labels = computed((): Label[] =>
    Object.entries(registry.value.labels)
      .map(([id, l]) => ({ id, ...l }))
      .sort(byName),
  );

  /**
   * All categories as a single list, depth-first in pre-order.
   */
  const categories = computed((): CategoryEntry[] => {
    const all = registry.value.categories;
    const children = (parentId: string | null) =>
      Object.entries(all)
        .filter(([, c]) =>
          parentId === null ? !c.parentId || !all[c.parentId] : c.parentId === parentId,
        )
        .sort(([, a], [, b]) => a.order - b.order || byName(a, b));
    const out: CategoryEntry[] = [];
    const seen = new Set<string>();
    const walk = (parentId: string | null, path: string[]) => {
      for (const [id, c] of children(parentId)) {
        if (seen.has(id)) continue;
        seen.add(id);
        out.push({ id, name: c.name, parentId, depth: path.length, path: [...path, c.name] });
        walk(id, [...path, c.name]);
      }
    };
    walk(null, []);
    return out;
  });

  /**
   * Gets labels by IDs.
   *
   * @param ids Label IDs
   * @returns {Label[]} The label entries, excluding the deleted ones
   */
  const labelsOf = (ids: string[]): Label[] => labels.value.filter((l) => ids.includes(l.id));

  const categoryPath = (id: string | null) =>
    (id && categories.value.find((c) => c.id === id)?.path) || [];

  function withSubcategories(id: string) {
    const all = categories.value;
    const i = all.findIndex((c) => c.id === id);
    if (i < 0) return [];
    const end = all.findIndex((c, j) => j > i && c.depth <= all[i]!.depth);
    return all.slice(i, end < 0 ? undefined : end).map((c) => c.id);
  }

  const allTags = computed(() =>
    [...new Set(knots.cards.flatMap((c) => c.tags))].sort((a, b) => a.localeCompare(b)),
  );

  /**
   * Finds or adds a label by name (case-insensitive).
   *
   * For a new label, it is saved in the user attributes as well.
   *
   * @param {string} name The label's name
   * @returns {Promise<string>} The new or existing label's ID
   * @throws {Error} Thrown when the label could not be saved
   */
  async function createLabel(name: string): Promise<string> {
    const existing = labels.value.find((l) => same(l.name, name));
    if (existing) return existing.id;
    const id = uuidv4();
    await userAttributes.update((d) => {
      d.knots.labels[id] = { name, color: null };
    });
    return id;
  }

  /**
   * Finds the current category ID from a given path string (e.g. "life/garden").
   *
   * If the category did not exist, it is added using `addPath`. Otherwise it
   * only finds and returns the existing category ID.
   *
   * The "current" category is the last one in the path string, which is "/" separated.
   *
   * @param {string} path Category names, top-first, "/" separated
   * @returns {Promise<string | null>} The last category's ID, `null` for an empty path
   */
  async function createCategory(path: string): Promise<string | null> {
    const names = path
      .split("/")
      .map((n) => n.trim())
      .filter(Boolean);

    if (!names.length) return null;

    const known = addPath(JSON.parse(JSON.stringify(registry.value.categories)), names);
    if (!known.added) return known.id;
    let id: string | null = null;

    /* In case another device has saved first, we need to run again on the newer revision */
    await userAttributes.update((d) => {
      id = addPath(d.knots.categories, names).id;
    });

    return id as string | null;
  }

  /**
   * Renames an existing label.
   *
   * @param {string} id The existing label's ID
   * @param {string} name The new label name
   * @returns {Promise<void>} Resolves once saved
   * @throws {TaxonomyError} If the name is empty, or in-use
   */
  async function renameLabel(id: string, name: string): Promise<void> {
    name = name.trim();
    if (!name) throw new TaxonomyError("A ribbon needs a name.");
    if (labels.value.some((l) => l.id !== id && same(l.name, name)))
      throw new TaxonomyError(`There is already a ribbon "${name}".`);
    await userAttributes.update((d) => {
      if (d.knots.labels[id]) d.knots.labels[id].name = name;
    });
  }

  /**
   * Colors the chip of the label with the given ID.
   *
   * @param {string} id The label ID
   * @param {string | null} color The color to use on the label chip, `null` for no color
   */
  async function recolorLabel(id: string, color: string | null) {
    await userAttributes.update((d) => {
      if (d.knots.labels[id]) d.knots.labels[id].color = color;
    });
  }

  /**
   * Deletes the label from the user attributes.
   *
   * Knots can still reference the deleted ID, which would get skipped.
   *
   * @param {string} id The label ID
   */
  async function deleteLabel(id: string) {
    await userAttributes.update((d) => {
      delete d.knots.labels[id];
    });
  }

  /**
   * Checks if another category under the same parent already uses a name
   * (case-insensitive).
   *
   * @param {string} id The category ID
   * @param {string} parentId The parent category ID
   * @param {string} name The name to check if it's in-use
   * @returns {boolean} Whether the name is in-use
   */
  const nameTaken = (id: string, parentId: string | null, name: string): boolean =>
    categories.value.some((c) => c.id !== id && c.parentId === parentId && same(c.name, name));

  /**
   * Renames a category within the user attributes.
   *
   * @param {string} id The category ID
   * @param {string} name The new name
   * @returns {Promise<void>} Resolves once saved
   * @throws {TaxonomyError} Thrown if the name is empty, has a "/",
   *                         or a sibling category has the same name
   */
  async function renameCategory(id: string, name: string): Promise<void> {
    name = name.trim();
    const parentId = categories.value.find((c) => c.id === id)?.parentId ?? null;
    if (!name) throw new TaxonomyError("A basket needs a name.");
    if (name.includes("/")) throw new TaxonomyError("A basket's name can't have a /.");
    if (nameTaken(id, parentId, name))
      throw new TaxonomyError(`There is already a "${name}" there.`);
    await userAttributes.update((d) => {
      if (d.knots.categories[id]) d.knots.categories[id].name = name;
    });
  }

  /**
   * Moves a category (along with all its subcategories) under another category,
   * or to the top-level.
   *
   * It is appended among its new siblings.
   *
   * @param {string} id The category ID
   * @param {string | null} parentId Its new parent, `null` for the top-level, i.e. no parent.
   * @returns {Promise<void>} Resolves once saved
   * @throws {TaxonomyError} If the parent is the category itself or under it, or a
   *                         sibling category in its new position has the same name
   */
  async function moveCategory(id: string, parentId: string | null): Promise<void> {
    const c = categories.value.find((e) => e.id === id);
    if (!c || c.parentId === parentId) return;
    if (parentId && withSubcategories(id).includes(parentId))
      throw new TaxonomyError("A basket can't go inside itself.");
    if (nameTaken(id, parentId, c.name))
      throw new TaxonomyError(`There is already a "${c.name}" there.`);
    await userAttributes.update((d) => {
      const all = d.knots.categories;
      if (!all[id]) return;
      const siblings = Object.values(all).filter((s) => (s.parentId ?? null) === parentId);
      all[id] = { ...all[id], parentId, order: Math.max(-1, ...siblings.map((s) => s.order)) + 1 };
    });
  }

  /**
   * Deletes a category by ID.
   *
   * Its subcategories will move up to its parent.
   * Its own knots can still reference its ID, which is not a valid category anymore.
   * In such a case, the knots will show as uncategorized.
   *
   * @param {string} id The category's id
   * @returns {Promise<void>} Resolves once saved
   */
  async function deleteCategory(id: string): Promise<void> {
    await userAttributes.update((d) => {
      const all = d.knots.categories;
      const gone = all[id];
      if (!gone) return;
      for (const c of Object.values(all)) if (c.parentId === id) c.parentId = gone.parentId ?? null;
      delete all[id];
    });
  }

  return {
    labels,
    categories,
    labelsOf,
    categoryPath,
    withSubcategories,
    allTags,
    createLabel,
    createCategory,
    renameLabel,
    recolorLabel,
    deleteLabel,
    renameCategory,
    moveCategory,
    deleteCategory,
  };
}

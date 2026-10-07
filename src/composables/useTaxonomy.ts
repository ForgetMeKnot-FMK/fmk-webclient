import { KNOT_COLORS } from "@/lib/FMK/colors";
import type { KnotCategory, KnotLabel } from "@/lib/FMK/crypto";
import { useKnotsStore } from "@/stores/knots";
import { useUserAttributesStore } from "@/stores/userAttributes";
import { v4 as uuidv4 } from "uuid"; // crypto.randomUUID is missing on plain-HTTP pages
import { computed } from "vue";

export type Label = KnotLabel & { id: string };
// A category in tree order: `depth` 0 is a top-level one (`parentId` null); `path` has the
// names from the top
export type CategoryEntry = {
  id: string;
  name: string;
  parentId: string | null;
  depth: number;
  path: string[];
};

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);
const same = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: "base" }) === 0;

// Swatch class for a label color (null: none)
export const swatchOf = (color: string | null) =>
  KNOT_COLORS.find((c) => c.name === color)?.swatch ?? null;

// A change that can't be made (a name in use, a category moved under itself); its message is
// for the user
export class TaxonomyError extends Error {}

// A tag as typed: no "#" in front, no outer spaces
export const cleanTag = (tag: string) => tag.trim().replace(/^#+/, "").trim();

/**
 * Finds or adds the categories of a path, top one first, in `all` (changed in
 * place).
 *
 * Example: with Life saved, ["Life", "Garden"] adds Garden under Life.
 *
 * @param {Record<string, KnotCategory>} all The categories, by id
 * @param {string[]} names Category names, from the top
 * @returns {{ id: string | null, added: boolean }} The last category's id, and whether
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
 * in pickers and in the sidebar. Labels and categories come from the user
 * attributes; tags come from the knots.
 *
 * @returns The label list, the category tree (as a list), tags in use, lookups
 *   (`labelsOf`, `categoryPath`, `withSubcategories`) and `createLabel` /
 *   `createCategory`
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
   * All categories as one list, in tree order.
   *
   * 1. Start with the top-level categories (no parent, or a parent that no
   *    longer exists), sorted by `order`, then by name.
   * 2. After each category, list its children the same way, one level deeper.
   * 3. A category is listed once, so a loop in the parents can't hang this.
   *
   * Example: Life (Food, Travel) and Reading give
   * Life, Life / Food, Life / Travel, Reading.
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

  // The labels a knot has, by name; ids of deleted labels are skipped
  const labelsOf = (ids: string[]) => labels.value.filter((l) => ids.includes(l.id));

  // Names from the top category down to this one; empty when it doesn't exist (any more)
  const categoryPath = (id: string | null) =>
    (id && categories.value.find((c) => c.id === id)?.path) || [];

  // The category and all categories under it (ids)
  function withSubcategories(id: string) {
    const all = categories.value;
    const i = all.findIndex((c) => c.id === id);
    if (i < 0) return [];
    const end = all.findIndex((c, j) => j > i && c.depth <= all[i]!.depth);
    return all.slice(i, end < 0 ? undefined : end).map((c) => c.id);
  }

  // Every tag in use, for suggestions
  const allTags = computed(() =>
    [...new Set(knots.cards.flatMap((c) => c.tags))].sort((a, b) => a.localeCompare(b)),
  );

  /**
   * Adds a label, or finds one with the same name (ignoring case). A new label is
   * saved in the user attributes.
   *
   * @param {string} name The label's name, as typed
   * @returns {Promise<string>} The label's id
   * @throws {Error} If saving fails
   */
  async function createLabel(name: string) {
    const existing = labels.value.find((l) => same(l.name, name));
    if (existing) return existing.id;
    const id = uuidv4();
    await userAttributes.update((d) => {
      d.knots.labels[id] = { name, color: null };
    });
    return id;
  }

  /**
   * Adds a category from a path like "Life / Garden"; returns the id of the last
   * one.
   *
   * 1. Split the path at "/". Empty parts are skipped.
   * 2. For each part, use the category with that name (ignoring case) under the
   *    one before. If there is none, add it as that one's last child.
   * 3. Save only if something was added.
   *
   * Example: with Life (Food) saved, "life/garden" adds Garden under Life and
   * returns its id. "Life" alone just returns Life's id, and saves nothing.
   *
   * @param {string} path Category names from the top, split by "/" (e.g. "Life / Garden")
   * @returns {Promise<string | null>} The last category's id, or null for an empty path
   */
  async function createCategory(path: string) {
    const names = path
      .split("/")
      .map((n) => n.trim())
      .filter(Boolean);
    if (!names.length) return null;
    const known = addPath(JSON.parse(JSON.stringify(registry.value.categories)), names);
    if (!known.added) return known.id;
    let id: string | null = null;
    // Runs again on newer data if another device saved first (see userAttributes.update)
    await userAttributes.update((d) => {
      id = addPath(d.knots.categories, names).id;
    });
    return id as string | null;
  }

  /**
   * Renames a label. Its knots keep it (they point to it by id).
   *
   * @param {string} id The label's id
   * @param {string} name The new name, as typed
   * @returns {Promise<void>} Resolves once saved
   * @throws {TaxonomyError} If the name is empty, or another label has it (ignoring case)
   */
  async function renameLabel(id: string, name: string) {
    name = name.trim();
    if (!name) throw new TaxonomyError("A label needs a name.");
    if (labels.value.some((l) => l.id !== id && same(l.name, name)))
      throw new TaxonomyError(`There is already a label "${name}".`);
    await userAttributes.update((d) => {
      if (d.knots.labels[id]) d.knots.labels[id].name = name;
    });
  }

  // A label's color (null: none); it only colors the label's chip
  async function recolorLabel(id: string, color: string | null) {
    await userAttributes.update((d) => {
      if (d.knots.labels[id]) d.knots.labels[id].color = color;
    });
  }

  // Knots keep the id of a deleted label, which is then skipped (see `labelsOf`)
  async function deleteLabel(id: string) {
    await userAttributes.update((d) => {
      delete d.knots.labels[id];
    });
  }

  // Another category under the same parent has this name (ignoring case)
  const nameTaken = (id: string, parentId: string | null, name: string) =>
    categories.value.some((c) => c.id !== id && c.parentId === parentId && same(c.name, name));

  /**
   * Renames a category.
   *
   * @param {string} id The category's id
   * @param {string} name The new name, as typed ("/" isn't allowed: it nests)
   * @returns {Promise<void>} Resolves once saved
   * @throws {TaxonomyError} If the name is empty, has a "/", or is taken next to it
   */
  async function renameCategory(id: string, name: string) {
    name = name.trim();
    const parentId = categories.value.find((c) => c.id === id)?.parentId ?? null;
    if (!name) throw new TaxonomyError("A category needs a name.");
    if (name.includes("/")) throw new TaxonomyError("A category's name can't have a /.");
    if (nameTaken(id, parentId, name)) throw new TaxonomyError(`There is already a "${name}" there.`);
    await userAttributes.update((d) => {
      if (d.knots.categories[id]) d.knots.categories[id].name = name;
    });
  }

  /**
   * Moves a category (with everything under it) under another one, or to the
   * top. It goes last among its new siblings.
   *
   * Example: moving Garden (under Life) to the top makes "Garden" a top-level
   * category; its knots stay in it.
   *
   * @param {string} id The category's id
   * @param {string | null} parentId Its new parent; null for the top
   * @returns {Promise<void>} Resolves once saved
   * @throws {TaxonomyError} If the parent is the category itself or under it, or a
   *   category there has the same name
   */
  async function moveCategory(id: string, parentId: string | null) {
    const c = categories.value.find((e) => e.id === id);
    if (!c || c.parentId === parentId) return;
    if (parentId && withSubcategories(id).includes(parentId))
      throw new TaxonomyError("A category can't go under itself.");
    if (nameTaken(id, parentId, c.name)) throw new TaxonomyError(`There is already a "${c.name}" there.`);
    await userAttributes.update((d) => {
      const all = d.knots.categories;
      if (!all[id]) return;
      const siblings = Object.values(all).filter((s) => (s.parentId ?? null) === parentId);
      all[id] = { ...all[id], parentId, order: Math.max(-1, ...siblings.map((s) => s.order)) + 1 };
    });
  }

  /**
   * Deletes a category. The categories under it move up to its parent. Its own
   * knots keep its id, so they show as uncategorized.
   *
   * @param {string} id The category's id
   * @returns {Promise<void>} Resolves once saved
   */
  async function deleteCategory(id: string) {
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

// Checklists (task lists): the order rules, shared by the editor and card previews (see
// docs/plans/knot-types.md)

/**
 * The unticked items first, then the ticked ones, each kept in their order (a stable
 * split). After one tick, this moves the ticked item to the top of the ticked ones (it was
 * above them); after an untick, the item goes to the end of the unticked ones.
 *
 * Example: [a, B, c, D] (capitals ticked) gives [a, c, B, D].
 *
 * @param {T[]} items The list's items, in order
 * @param {(item: T) => boolean} ticked Whether an item is ticked
 * @returns {T[] | null} The new order, or null when it is already in order
 */
export function splitTicked<T>(items: T[], ticked: (item: T) => boolean): T[] | null {
  const open = items.filter((i) => !ticked(i));
  const done = items.filter(ticked);
  const sorted = [...open, ...done];
  return sorted.every((item, i) => item === items[i]) ? null : sorted;
}

// A task list line: its indent, and whether it is ticked
const TASK = /^(\s*)[-*+] \[( |x|X)\](\s|$)/;

/**
 * A card preview's lines with each task list's unticked items first, then one line for the
 * ticked ones ("+ 3 checked items"). Nested lines stay with their item.
 *
 * 1. Find runs of task items at the same indent (each with the deeper lines under it).
 * 2. Put the unticked items first, in their order, and drop the ticked ones.
 * 3. After the run, a blank line and "+ N checked items" (the `+` escaped, so it isn't
 *    read as a list).
 *
 * Example: ["- [x] Eggs", "- [ ] Milk", "- [x] Tea"] gives
 * ["- [ ] Milk", "", "\\+ 2 checked items"].
 *
 * @param {string[]} lines The preview's lines (no blank ones)
 * @returns {string[]} The lines, reordered
 */
export function checklistsFirst(lines: string[]): string[] {
  const out: string[] = [];
  let i = 0;
  while (i < lines.length) {
    const head = TASK.exec(lines[i]!);
    if (!head) {
      out.push(lines[i++]!);
      continue;
    }
    const indent = head[1]!.length;
    const open: string[] = [];
    let ticked = 0;
    while (i < lines.length) {
      const m = TASK.exec(lines[i]!);
      if (!m || m[1]!.length !== indent) break;
      const item = [lines[i++]!];
      // The lines under it (deeper)
      while (i < lines.length && lines[i]!.match(/^\s*/)![0].length > indent)
        item.push(lines[i++]!);
      if (m[2] === " ") open.push(...item);
      else ticked++;
    }
    out.push(...open);
    if (ticked) out.push("", `${" ".repeat(indent)}\\+ ${ticked} checked item${ticked === 1 ? "" : "s"}`);
  }
  return out;
}

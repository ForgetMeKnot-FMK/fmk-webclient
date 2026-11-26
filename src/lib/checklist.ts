/**
 * Sorts a list of checklist items so that the checked items are placed after
 * the unchecked ones.
 *
 * @param {T[]} items The list's items
 * @param {(item: T) => boolean} checked Whether an item is checked/done
 * @returns {T[] | null} The new order, or null when it is already in order
 */
export function splitTicked<T>(items: T[], checked: (item: T) => boolean): T[] | null {
  const open = items.filter((i) => !checked(i));
  const done = items.filter(checked);
  const sorted = [...open, ...done];
  return sorted.every((item, i) => item === items[i]) ? null : sorted;
}

/**
 * One item in a checklist. Also contains the indentation.
 *
 * Notes:
 * + Unchecked items are represented with:  `- [ ]`.
 * + Checked items are represented with:    `- [x]` or `- [X]`.
 */
const TASK = /^(\s*)[-*+] \[( |x|X)\](\s|$)/;

/**
 * Checklists in the knot card preview.
 *
 * In the card preview for a knot, a checklist shows unticked items first,
 * then one line saying "+ N checked items".
 *
 * Steps:
 * 1. Find a continuous run of task items at the same indent.
 * 2. Place the unchecked items first, maintaining their relative order,
 *    and drop the checked items entirely.
 * 3. After the run, insert a blank line, and then a "+ N checked items" line.
 *
 * Note: We need to escape the `+` in the "+ N checked items", so that it is not
 * perceived as a unordered list item in the markdown.
 *
 * Example:
 *
 * ["- [x] Eggs", "- [ ] Milk", "- [x] Tea"]
 *
 * will give us:
 *
 * ["- [ ] Milk", "", "\\+ 2 checked items"]
 *
 * @param {string[]} lines The preview's lines (not containing any blank lines)
 * @returns {string[]} The processed lines to be put into the preview text.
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

      /* Deeper indent (will go under the current list item) */
      while (i < lines.length && lines[i]!.match(/^\s*/)![0].length > indent)
        item.push(lines[i++]!);

      if (m[2] === " ") open.push(...item);
      else ticked++;
    }
    out.push(...open);
    if (ticked)
      out.push("", `${" ".repeat(indent)}\\+ ${ticked} checked item${ticked === 1 ? "" : "s"}`);
  }
  return out;
}

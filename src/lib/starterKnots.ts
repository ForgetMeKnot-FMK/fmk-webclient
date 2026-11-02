import { addPath } from "@/composables/useTaxonomy";
import { DEFAULT_META } from "@/lib/FMK/crypto";
import { useKnotsStore } from "@/stores/knots";
import { useUserAttributesStore } from "@/stores/userAttributes";
import { v4 as uuidv4 } from "uuid"; // crypto.randomUUID is missing on plain-HTTP pages

// Example knots a new account can add from its empty index: each shows a few editor features.
// Kept few, so the account doesn't feel crowded. All share one label and one category, so
// they're easy to find and delete
const LABEL = { name: "Example", color: "accent" };
const CATEGORY = "Getting started";
const TAG = "tour";

const KNOTS: { md: string; pinned?: boolean; color?: string }[] = [
  {
    pinned: true,
    color: "primary",
    md: `# Welcome to ForgetMeKnot

A note here is a **knot**. Only you can read your knots: they are encrypted on this device before they are saved.

- Drop a knot in a **basket** to keep it with its kind. You can put one basket in another, and nest them as you like: \`Life / Food / Recipes\`. A knot without a basket stays _unsorted_.
- **Ribbons** can be used to group knots by context. Think of them like _labels_.
- **Stitches** are like tags you can attach to knots. They're less rigid than ribbons, and useful for searching, like \`#${TAG}\`.
- Pin and color knots from each card, or hold a card to select several.
- Write in **Rich** mode, or in **Plain** Markdown. Both edit the same text.
- Changes save by themselves, also offline.

This knot sits in the "${CATEGORY}" basket, with the "${LABEL.name}" ribbon and a #${TAG} stitch. Delete the examples whenever you like.`,
  },
  {
    md: `# Formatting

**Bold**, *italic*, ~~strike~~, ++underline++, ==highlight== and \`code\`.

> A quote, for the words worth keeping.

- [x] Tie the first knot
- [ ] Try the Plain tab
- [ ] Tie on a ribbon`,
  },
  {
    color: "info",
    md: `# Tables, math and code

| Knot     | Use            |
| -------- | -------------- |
| Bowline  | A fixed loop   |
| Clove    | Around a post  |

Inline math: $E = mc^2$

\`\`\`ts
const tie = (a: string, b: string) => \`\${a}-\${b}\`;
\`\`\``,
  },
  {
    md: `# Fold it away

:::details

:::detailsSummary

Open me

:::

:::detailsContent

Collapsible sections keep long notes tidy.

:::

:::`,
  },
];

/**
 * Adds the example knots to the account (offered on its empty index).
 *
 * 1. Add the "Example" label and the "Getting started" category to the user
 *    attributes (or find them, if they are there already).
 * 2. Make each knot (`knots.createKnot`), the first one pinned, in this order
 *    from the top.
 *
 * @returns {Promise<void>} Resolves once they are all made
 * @throws {Error} If saving fails (the knots made so far stay)
 */
export async function addStarterKnots() {
  const userAttributes = useUserAttributesStore();
  let labelId = "";
  let categoryId: string | null = null;
  await userAttributes.update((d) => {
    const found = Object.entries(d.knots.labels).find(([, l]) => l.name === LABEL.name);
    labelId = found?.[0] ?? uuidv4();
    if (!found) d.knots.labels[labelId] = { ...LABEL };
    categoryId = addPath(d.knots.categories, [CATEGORY]).id;
  });

  const knots = useKnotsStore();
  const now = Date.now();
  for (const [i, k] of KNOTS.entries())
    await knots.createKnot(k.md, {
      ...DEFAULT_META,
      pinned: !!k.pinned,
      color: k.color ?? null,
      order: now - i,
      tags: [TAG],
      labels: [labelId],
      category: categoryId,
    });
}

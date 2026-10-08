import Dexie, { type EntityTable } from "dexie";

/**
 * What another app shared to this one (the share menu, see docs/plans/pwa.md), waiting until
 * the user chooses what to do with it. The service worker keeps it here; the app reads it.
 * One share waits at a time: a new one replaces it. Logout deletes it.
 *
 * Plain values only (no Pinia, no DOM): the service worker imports this file too.
 */

// The shared parts, as the sending app gave them (each may be empty)
export type Share = { title: string; text: string; url: string; files: File[] };

type Row = Share & { key: "pending" };

class ShareDb extends Dexie {
  shares!: EntityTable<Row, "key">;
  constructor() {
    super("fmk-share");
    this.version(1).stores({ shares: "key" });
  }
}
const db = new ShareDb();

/**
 * Keeps a share until the app takes it, replacing one that waits.
 *
 * @param {Share} share The shared parts
 * @returns {Promise<void>} Resolves once kept
 */
export async function putShare(share: Share) {
  await db.shares.put({ ...share, key: "pending" });
}

/**
 * The share that waits, without taking it.
 *
 * @returns {Promise<Share | null>} The share, or null when none waits (or storage fails)
 */
export async function peekShare(): Promise<Share | null> {
  try {
    const row = await db.shares.get("pending");
    return row ? { title: row.title, text: row.text, url: row.url, files: row.files } : null;
  } catch {
    return null;
  }
}

// Forgets the share that waits (it was used, or the user logged out)
export async function clearShare() {
  try {
    await db.shares.clear();
  } catch {
    // Nothing kept, or storage is blocked
  }
}

/**
 * A share as the start of a knot's Markdown: the title as a heading, the text as written, and
 * the link, unless the text has it already (many apps put it in both). Images are not here:
 * they go through the image path (encrypted, uploaded).
 *
 * Example: { title: "Dal", text: "Try this", url: "https://x.y" } gives
 * "# Dal\n\nTry this\n\n<https://x.y>".
 *
 * @param {Share} share The shared parts
 * @returns {string} The Markdown ("" when only images were shared)
 */
export function shareMarkdown(share: Share) {
  const parts = [share.title.trim() && `# ${share.title.trim()}`, share.text.trim()];
  const url = share.url.trim();
  if (url && !share.text.includes(url)) parts.push(`<${url}>`);
  return parts.filter(Boolean).join("\n\n");
}

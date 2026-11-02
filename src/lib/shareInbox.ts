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
 * A YouTube link as the rich editor's embed (`:::youtube {src="…"} :::`), or null for any other
 * link. The link is written in a clean form: `watch?v=<id>` (or `shorts/<id>`), without the
 * share's tracking part (`si=`); a start time (`t=90` or `t=90s`) is kept as `start`.
 *
 * Example: "https://youtu.be/aqz-KE-bpKQ?si=x&t=90" gives
 * `:::youtube {src="https://www.youtube.com/watch?v=aqz-KE-bpKQ" start="90"} :::`.
 *
 * @param {string} link A link, alone (no other text)
 * @returns {string | null} The embed's Markdown, or null when it isn't a YouTube video
 */
export function youtubeEmbed(link: string): string | null {
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return null;
  }
  const host = url.hostname.replace(/^(www|m|music)\./, "");
  const path = url.pathname.split("/").filter(Boolean);
  const id =
    host === "youtu.be"
      ? path[0]
      : host === "youtube.com" && path[0] === "watch"
        ? url.searchParams.get("v")
        : host === "youtube.com" && (path[0] === "shorts" || path[0] === "live")
          ? path[1]
          : null;
  if (!id || !/^[\w-]+$/.test(id)) return null;
  const src =
    path[0] === "shorts" ? `https://www.youtube.com/shorts/${id}` : `https://www.youtube.com/watch?v=${id}`;
  const start = /^(\d+)s?$/.exec(url.searchParams.get("t") ?? "")?.[1];
  return `:::youtube {src="${src}"${start ? ` start="${start}"` : ""}} :::`;
}

/**
 * A share as the start of a knot's Markdown.
 *
 * 1. The title as the first line, plain (it is still the knot's title, see `titleOf`). A `#` it
 *    starts with is escaped, so it doesn't become a heading.
 * 2. The text as written, but a line that is only a YouTube link becomes an embed
 *    (`youtubeEmbed`), as a block of its own.
 * 3. The link, unless the text has it already (many apps put it in both): an embed for YouTube,
 *    else written as a link.
 *
 * Images are not here: they go through the image path (encrypted, uploaded).
 *
 * Example: { title: "Big Buck Bunny", text: "https://youtu.be/aqz-KE-bpKQ", url: "" } gives
 * "Big Buck Bunny" and then the video's embed.
 *
 * @param {Share} share The shared parts
 * @returns {string} The Markdown ("" when only images were shared)
 */
export function shareMarkdown(share: Share) {
  const title = share.title.trim().replace(/^#/, "\\#");
  const text = share.text
    .trim()
    .split("\n")
    .map((line) => {
      const embed = youtubeEmbed(line.trim());
      return embed ? `\n${embed}\n` : line;
    })
    .join("\n");
  const parts = [title, text];
  const url = share.url.trim();
  if (url && !share.text.includes(url)) parts.push(youtubeEmbed(url) ?? `<${url}>`);
  return parts
    .filter(Boolean)
    .join("\n\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

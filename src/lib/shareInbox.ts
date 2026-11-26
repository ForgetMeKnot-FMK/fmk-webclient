import Dexie, { type EntityTable } from "dexie";

/**
 **************************************************************************************************
 **************************************** PWA Share Inbox *****************************************
 **************************************************************************************************
 *
 * When other apps share to FMK's PWA, the share will wait here until the user chooses the action
 * to take with it. The share is kept here using a service worker, and the client will read it
 * from here afterwards.
 *
 * This inbox has only one entry at a time, using the key "pending".
 * Any subsequent writes to the inbox will replace the pending share.
 * The shared inbox entries will also be deleted on logout.
 *
 * The values in this inbox are plain. This means there is no Pinia or DOM involved.
 */

/**
 * Represents a single share, contains parts of the share, such as the files (images),
 * the text, etc.
 *
 * This is what comes from the other app. Can also be empty.
 */
export type Share = { title: string; text: string; url: string; files: File[] };

/**
 * IndexedDB row for a single share.
 */
type Row = Share & { key: "pending" };

/**
 * IndexedDB table for a single share.
 */
class ShareDb extends Dexie {
  shares!: EntityTable<Row, "key">;
  constructor() {
    super("fmk-share");
    this.version(1).stores({ shares: "key" });
  }
}
const db = new ShareDb();

/**
 * Put the share in the inbox until the app starts processing it.
 *
 * Note: It will replace any share that is still pending!
 *
 * @param {Share} share The share
 * @returns {Promise<void>} Resolves once stored
 */
export async function putShare(share: Share): Promise<void> {
  await db.shares.put({ ...share, key: "pending" });
}

/**
 * Checks the currently pending share. Read-only.
 *
 * @returns {Promise<Share | null>} The share, `null` when there is no share,
 *                                  or if the storage cannot be accessed.
 */
export async function peekShare(): Promise<Share | null> {
  try {
    const row = await db.shares.get("pending");
    return row ? { title: row.title, text: row.text, url: row.url, files: row.files } : null;
  } catch {
    return null;
  }
}

/**
 * Clears any pending share from the inbox. Needs to be done upon user logout.
 */
export async function clearShare() {
  try {
    await db.shares.clear();
  } catch {
    // Nothing kept, or storage is blocked
    /* No pending shares, or the storage was blocked  */
  }
}

/**
 * A YouTube link as the rich editor's embed (`:::youtube {src="…"} :::`), or null for any other
 * link. The link is written in a clean form: `watch?v=<id>` (or `shorts/<id>`), without the
 * share's tracking part (`si=`); a start time (`t=90` or `t=90s`) is kept as `start`.
 *
 * Creates a YouTube embed link for a knot, from a YouTube link (e.g. shared from an app).
 *
 * If the shared link is not valid (not a YT video), then this returns a `null`.
 *
 * Otherwise, we create a youtube link in the following form:
 *
 * `:::youtube {src="<CLEANED_YOUTUBE_LINK>" start="<START_FROM_TS_SECONDS>"} :::`
 *
 * Here:
 *
 * + `CLEANED_YOUTUBE_LINK` is the provided link in normalized form,
 *    i.e. removed URL parameters except the video ID in the link.
 *
 * + `START_FROM_TS_SECONDS` is the value of the `t` parameter in the link, which is
 *    the timestamp the video playback will start from (in seconds).
 *  *
 * Example case:
 *
 * "https://youtu.be/aqz-KE-bpKQ?si=x&t=90"
 *
 * will give us:
 *
 *
 * `:::youtube {src="https://www.youtube.com/watch?v=aqz-KE-bpKQ" start="90"} :::`.
 *
 * @param {string} link A link (must be a URL only with no extra text)
 * @returns {string | null} The embed's markdown link, or `null` when it isn't a YouTube video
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
    path[0] === "shorts"
      ? `https://www.youtube.com/shorts/${id}`
      : `https://www.youtube.com/watch?v=${id}`;
  const start = /^(\d+)s?$/.exec(url.searchParams.get("t") ?? "")?.[1];
  return `:::youtube {src="${src}"${start ? ` start="${start}"` : ""}} :::`;
}

/**
 * Creates the initial knot Markdown from a share.
 *
 * Steps:
 * 1. The title from the share is used as the first line in the knot, and the knot's title
 *    is generated using `titleOf`.
 * 2. Then the full text in the share is used as the rest of the text of the knot.
 * 3. If the shared text is a single YouTube link, it becomes an embed link (see `youtubeEmbed`).
 * 4. If the shared text is a single non-YT link, it is added as a regular markdown link, unless
 *    it was added already from the title (some apps will include the link in both the text and
 *    the title, so we need to add it only once).
 *
 * Note: We do not add images through here. That will need to go through the image path, i.e.
 * encryption and upload (see `lib/knotImages.ts`).
 *
 * Example:
 *
 * Share { title: "Big Buck Bunny", text: "https://youtu.be/aqz-KE-bpKQ", url: "" }
 *
 * will give us:
 *
 * A knot titled "Big Buck Bunny" and then the video's embed link.
 *
 * @param {Share} share The shared parts
 * @returns {string} The Markdown ("" when only images were shared)
 */
export function shareMarkdown(share: Share): string {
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

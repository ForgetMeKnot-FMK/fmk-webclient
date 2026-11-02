import { shareMarkdown, youtubeEmbed } from "@/lib/shareInbox";
import { describe, expect, it } from "vitest";

const share = (s: { title?: string; text?: string; url?: string }) => ({
  title: s.title ?? "",
  text: s.text ?? "",
  url: s.url ?? "",
  files: [],
});
const BUNNY = ':::youtube {src="https://www.youtube.com/watch?v=aqz-KE-bpKQ"} :::';

describe("youtubeEmbed", () => {
  it.each([
    ["https://youtu.be/aqz-KE-bpKQ?si=abc123", BUNNY],
    ["https://www.youtube.com/watch?v=aqz-KE-bpKQ&si=abc", BUNNY],
    ["https://m.youtube.com/watch?v=aqz-KE-bpKQ", BUNNY],
    ["https://youtube.com/shorts/aqz-KE-bpKQ?si=x", ':::youtube {src="https://www.youtube.com/shorts/aqz-KE-bpKQ"} :::'],
    ["https://youtu.be/aqz-KE-bpKQ?t=90", ':::youtube {src="https://www.youtube.com/watch?v=aqz-KE-bpKQ" start="90"} :::'],
  ])("%s gives an embed", (link, embed) => {
    expect(youtubeEmbed(link)).toBe(embed);
  });

  it.each(["https://example.com/watch?v=abc", "https://www.youtube.com/@blender", "not a link"])(
    "%s isn't a video",
    (link) => expect(youtubeEmbed(link)).toBeNull(),
  );
});

describe("shareMarkdown", () => {
  it("writes the title plain, and a shared YouTube video as an embed", () => {
    expect(shareMarkdown(share({ title: "Big Buck Bunny", text: "https://youtu.be/aqz-KE-bpKQ?si=x" }))).toBe(
      `Big Buck Bunny\n\n${BUNNY}`,
    );
    expect(shareMarkdown(share({ title: "Big Buck Bunny", url: "https://youtu.be/aqz-KE-bpKQ" }))).toBe(
      `Big Buck Bunny\n\n${BUNNY}`,
    );
  });

  it("makes a block of a YouTube link on its own line, and leaves one inside a sentence", () => {
    expect(shareMarkdown(share({ text: "Watch this:\nhttps://youtu.be/aqz-KE-bpKQ\nso good" }))).toBe(
      `Watch this:\n\n${BUNNY}\n\nso good`,
    );
    expect(shareMarkdown(share({ text: "See https://youtu.be/aqz-KE-bpKQ now" }))).toBe(
      "See https://youtu.be/aqz-KE-bpKQ now",
    );
  });

  it("keeps other links as links, once, and a title's # from making a heading", () => {
    expect(shareMarkdown(share({ title: "Dal", text: "Try this", url: "https://x.y/dal" }))).toBe(
      "Dal\n\nTry this\n\n<https://x.y/dal>",
    );
    expect(shareMarkdown(share({ text: "Read https://x.y/a", url: "https://x.y/a" }))).toBe("Read https://x.y/a");
    expect(shareMarkdown(share({ title: "#1 song" }))).toBe("\\#1 song");
  });
});

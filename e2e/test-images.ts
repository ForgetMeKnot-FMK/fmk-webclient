import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// Placeholder images for the image tests, made with ImageMagick (`magick`) the first time and
// kept in e2e/.images (git-ignored), so later runs reuse them
export const IMAGES_DIR = join(import.meta.dirname, ".images");
export const testImage = (name: string) => join(IMAGES_DIR, name);

const IMAGES: Record<string, string[] | string> = {
  // A big "photo" (resized to 2048 px wide), and a smaller, different one (kept at its size)
  "photo.jpg": ["-seed", "7", "-size", "3000x2000", "plasma:fractal", "-quality", "90"],
  "small.png": ["-seed", "8", "-size", "640x480", "plasma:fractal"],
  // Two frames: converted to WebP like other images (only the first frame stays)
  "anim.gif": ["-delay", "50", "-size", "120x80", "xc:red", "xc:blue", "-loop", "0"],
  // Kept as SVG, cleaned: the script and the event handler must go
  "unsafe.svg":
    '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100" onload="alert(1)">' +
    '<script>alert(2)</script><rect width="200" height="100" fill="teal"/></svg>',
};

/**
 * Makes the placeholder images that are missing.
 *
 * @throws {Error} If ImageMagick isn't installed
 */
export function ensureTestImages() {
  mkdirSync(IMAGES_DIR, { recursive: true });
  for (const [name, recipe] of Object.entries(IMAGES)) {
    const file = testImage(name);
    if (existsSync(file)) continue;
    if (typeof recipe === "string") writeFileSync(file, recipe);
    else
      try {
        execFileSync("magick", [...recipe, file]);
      } catch (e) {
        throw new Error(`Couldn't make ${name} with ImageMagick (magick): is it installed? ${e}`);
      }
  }
}

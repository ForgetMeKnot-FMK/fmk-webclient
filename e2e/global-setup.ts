import { ensureTestImages } from "./test-images";

/* Before every run: the placeholder images the image tests use */
export default function globalSetup() {
  ensureTestImages();
}

import { defineConfig, minimal2023Preset } from "@vite-pwa/assets-generator/config";

// The app's icons, made from public/favicon.svg (drawn by scripts/app-icon.ts): `bun run icons`.
// The 2023 minimal set: favicon.ico (48 px), PNGs of 64, 192 and 512 px, a maskable 512 px one
// (Android crops it to a shape) and Apple's 180 px one. The SVG fills its square already, so the
// maskable and Apple icons get no margin, and its background color in the corners
const BACKGROUND = "#171717"; // as in scripts/app-icon.ts

export default defineConfig({
  headLinkOptions: { preset: "2023" },
  preset: {
    ...minimal2023Preset,
    maskable: { ...minimal2023Preset.maskable, padding: 0, resizeOptions: { background: BACKGROUND } },
    apple: { ...minimal2023Preset.apple, padding: 0, resizeOptions: { background: BACKGROUND } },
  },
  images: ["public/favicon.svg"],
});

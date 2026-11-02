import { defineConfig, minimal2023Preset } from "@vite-pwa/assets-generator/config";
/**
 * The app's icons, made from public/favicon.svg using `bun run icons`.
 *
 * The 2023 minimal preset:
 * - favicon.ico (48 px)
 * - PNGs of 64, 192 and 512 px
 * - A maskable PNG of 512 px (needed by Android to be cropped into a shape)
 * - Apple's 180 px PNG
 *
 * The SVG fills its square already, so the maskable and Apple icons
 * have no margin or bg color in the corners
 */

// Also referenced in scripts/app-icon.ts (TODO: probably need to consolidate this somewhere)
const BACKGROUND = "#171717";

export default defineConfig({
  headLinkOptions: { preset: "2023" },
  preset: {
    ...minimal2023Preset,
    maskable: {
      ...minimal2023Preset.maskable,
      padding: 0,
      resizeOptions: { background: BACKGROUND },
    },
    apple: { ...minimal2023Preset.apple, padding: 0, resizeOptions: { background: BACKGROUND } },
  },
  images: ["public/favicon.svg"],
});

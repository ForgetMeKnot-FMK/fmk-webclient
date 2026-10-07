import type { FMK } from "../src/lib/FMK";

// What the e2e tests read and write on the page's window
declare global {
  interface Window {
    FMK: typeof FMK; // development only (src/lib/FMK/index.ts)
    __vt: number; // view transitions started
    __buzzes: number; // vibrations
    __menus: number; // context menus the page didn't block
  }
}

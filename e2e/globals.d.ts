import type { FMK } from "../src/lib/FMK";

/* What the e2e tests read and write on the page's window */
declare global {
  interface Window {
    /* Development only */
    FMK: typeof FMK;

    /* View transitions started */
    __vt: number;

    /* Vibrations */
    __buzzes: number;

    /* Context menus the page didn't block */
    __menus: number;
  }
}

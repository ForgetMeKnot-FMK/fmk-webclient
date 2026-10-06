import { useElementSize, useMediaQuery } from "@vueuse/core";
import { computed, type Ref } from "vue";

// Keep-style masonry columns for the space available in `area`. The cards themselves are placed
// by VirtualMasonry (the shortest column first, only the ones near the screen rendered)

const CARD_WIDTH = 240; // desktop: fixed card width, like Keep
const DESKTOP_GAP = 16;
const PHONE_GAP = 8;
const ONE_COLUMN_BELOW = 280; // phones: a single column only on extremely narrow screens

/**
 * The masonry columns for the width of `area`.
 *
 * - Phones: 2 columns that share the width (1 on very narrow screens), with
 *   `cardWidth` null.
 * - From `sm` up: as many 240px columns as fit, and the board centered
 *   (`boardStyle`).
 *
 * `gridStyle` is the same columns as a plain CSS grid (for placeholders).
 *
 * @param {Ref<HTMLElement | null>} area The element whose width is shared out
 * @returns {ComputedRef<{ columns: number, gap: number, cardWidth: number | null,
 *   boardStyle: object, gridStyle: object }>} The layout
 */
export function useMasonryColumns(area: Ref<HTMLElement | null>) {
  const { width } = useElementSize(area);
  const desktop = useMediaQuery("(min-width: 640px)");
  return computed(() => {
    if (!desktop.value) {
      const columns = width.value < ONE_COLUMN_BELOW ? 1 : 2;
      return {
        columns,
        gap: PHONE_GAP,
        cardWidth: null,
        boardStyle: {},
        gridStyle: grid(`repeat(${columns}, minmax(0, 1fr))`, PHONE_GAP),
      };
    }
    const columns = Math.max(
      1,
      Math.floor((width.value + DESKTOP_GAP) / (CARD_WIDTH + DESKTOP_GAP)),
    );
    return {
      columns,
      gap: DESKTOP_GAP,
      cardWidth: CARD_WIDTH,
      boardStyle: {
        width: `${columns * (CARD_WIDTH + DESKTOP_GAP) - DESKTOP_GAP}px`,
        marginInline: "auto",
      },
      gridStyle: grid(`repeat(${columns}, ${CARD_WIDTH}px)`, DESKTOP_GAP),
    };
  });
}

const grid = (columns: string, gap: number) => ({
  display: "grid",
  gridTemplateColumns: columns,
  columnGap: `${gap}px`,
  rowGap: `${gap}px`,
});

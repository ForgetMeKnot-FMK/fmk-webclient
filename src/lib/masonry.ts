import { useElementSize, useMediaQuery } from "@vueuse/core";
import { computed, type ComputedRef, type CSSProperties, type Ref } from "vue";

/**
 * Masonry columns for the space available in `area`.
 * We make use of `VirtualMasonry` for the layout of the knot cards.
 *
 * Notes:
 * + `CARD_WIDTH` refers to a fixed card width on desktop
 * + `ONE_COLUMN_BELOW` refers to displays with extremely narrow screens,
 *    where only a single column is used
 */
const CARD_WIDTH = 240;
const DESKTOP_GAP = 16;
const PHONE_GAP = 8;
const ONE_COLUMN_BELOW = 280;

/**
 * Gets the masonry column layout for the width of `area`.
 *
 * Notes:
 * + For phones, we have 2 columns that share the available width
 *   (1 on very narrow screens), with `cardWidth` set to null.
 * + On bigger screens (bigger than `sm`), we put as many 240px columns
 *   as we can fit in the available width, and we also keep the board centered.
 *   The board is the container that holds the masonry layout.
 * + Here, `gridStyle` is the same columns as a plain CSS grid (for placeholders).
 *
 * @param {Ref<HTMLElement | null>} area Where the masonry layout will be placed
 * @returns {ComputedRef<{ columns: number, gap: number, cardWidth: number | null,
 *   boardStyle: CSSProperties, gridStyle: CSSProperties }>} The masonry layout (parameters)
 */
export function useMasonryColumns(area: Ref<HTMLElement | null>): ComputedRef<{
  columns: number;
  gap: number;
  cardWidth: number | null;
  boardStyle: CSSProperties;
  gridStyle: CSSProperties;
}> {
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

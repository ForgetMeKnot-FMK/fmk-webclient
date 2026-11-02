/**
 * Theme-aware note colors
 *
 * Note: These are DaisyUI semantic colors
 *
 * Class names are explicit, so Tailwind can use them.
 * Cards are a light tint of the color, and its full color as the outline.
 *
 */
const KNOT_COLORS = [
  { name: "primary", swatch: "bg-primary", card: "bg-primary/15 border-primary" },
  { name: "secondary", swatch: "bg-secondary", card: "bg-secondary/15 border-secondary" },
  { name: "accent", swatch: "bg-accent", card: "bg-accent/15 border-accent" },
  { name: "info", swatch: "bg-info", card: "bg-info/15 border-info" },
  { name: "success", swatch: "bg-success", card: "bg-success/15 border-success" },
  { name: "warning", swatch: "bg-warning", card: "bg-warning/15 border-warning" },
  { name: "error", swatch: "bg-error", card: "bg-error/15 border-error" },
] as const;

// `fallback`: the classes applied for colorless knot cards
const cardColorClass = (color: string | null | undefined, fallback = "bg-base-100") =>
  KNOT_COLORS.find((c) => c.name === color)?.card ?? fallback;

export { cardColorClass, KNOT_COLORS };

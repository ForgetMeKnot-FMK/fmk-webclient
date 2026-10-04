// Theme-aware note colors: DaisyUI semantic colors, so they adapt to every theme.
// Class names are written out in full so Tailwind can find them.
const KNOT_COLORS = [
  { name: "primary", swatch: "bg-primary", card: "bg-primary/15 border-primary/40" },
  { name: "secondary", swatch: "bg-secondary", card: "bg-secondary/15 border-secondary/40" },
  { name: "accent", swatch: "bg-accent", card: "bg-accent/15 border-accent/40" },
  { name: "info", swatch: "bg-info", card: "bg-info/15 border-info/40" },
  { name: "success", swatch: "bg-success", card: "bg-success/15 border-success/40" },
  { name: "warning", swatch: "bg-warning", card: "bg-warning/15 border-warning/40" },
  { name: "error", swatch: "bg-error", card: "bg-error/15 border-error/40" },
] as const;

// `fallback`: the classes for a knot without a color
const cardColorClass = (color: string | null | undefined, fallback = "bg-base-100") =>
  KNOT_COLORS.find((c) => c.name === color)?.card ?? fallback;

export { cardColorClass, KNOT_COLORS };

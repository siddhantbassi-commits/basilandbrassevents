import { Beef, CandyOff, CircleHelp, EggOff, Ham, Leaf, MilkOff, MoonStar, Nut, Shell, Sprout, Flower2, WheatOff } from "lucide-react";
import type { SVGProps } from "react";

type IconCmp = (p: SVGProps<SVGSVGElement> & { size?: number | string; strokeWidth?: number | string }) => React.ReactElement;

interface Meta {
  Icon: IconCmp;
  /** Short chip text. */
  short: string;
  /** Draw a diagonal "not" slash over the icon. */
  slash?: boolean;
}

/** One distinct icon and short word for each dietary label (src/lib/dietary.ts). */
export const DIET_META: Record<string, Meta> = {
  vegetarian: { Icon: Leaf as IconCmp, short: "Veg" },
  vegan: { Icon: Sprout as IconCmp, short: "Vegan" },
  jain: { Icon: Flower2 as IconCmp, short: "Jain" },
  eggless: { Icon: EggOff as IconCmp, short: "Eggless" },
  "gluten-free": { Icon: WheatOff as IconCmp, short: "GF" },
  "dairy-free": { Icon: MilkOff as IconCmp, short: "DF" },
  "nut allergy": { Icon: Nut as IconCmp, short: "Nuts", slash: true },
  "shellfish allergy": { Icon: Shell as IconCmp, short: "Shellfish", slash: true },
  halal: { Icon: MoonStar as IconCmp, short: "Halal" },
  "no beef": { Icon: Beef as IconCmp, short: "No beef", slash: true },
  "no pork": { Icon: Ham as IconCmp, short: "No pork", slash: true },
  diabetic: { Icon: CandyOff as IconCmp, short: "Diabetic" },
  other: { Icon: CircleHelp as IconCmp, short: "Other" },
};

export function dietMeta(label: string): Meta {
  return DIET_META[label] ?? DIET_META.other;
}

/** HTML-context icon, optionally with the slash. */
export function DietIcon({ label, size = 14 }: { label: string; size?: number }) {
  const { Icon, slash } = dietMeta(label);
  return (
    <span style={{ position: "relative", display: "inline-flex", width: size, height: size }} aria-hidden="true">
      <Icon size={size} strokeWidth={2} />
      {slash && (
        <svg viewBox="0 0 16 16" width={size} height={size} style={{ position: "absolute", inset: 0 }} focusable="false">
          <path d="M2.500 13.500 13.500 2.500" stroke="currentColor" strokeWidth="1.800" strokeLinecap="round" />
        </svg>
      )}
    </span>
  );
}

/** SVG-context icon at an x,y offset (nested <svg>), optionally with the slash. */
export function DietGlyph({ label, x, y, size = 11, color }: { label: string; x: number; y: number; size?: number; color?: string }) {
  const { Icon, slash } = dietMeta(label);
  return (
    <g style={{ color: color ?? "inherit" }} aria-hidden="true">
      <Icon x={x} y={y} width={size} height={size} strokeWidth={2.2} />
      {slash && <path d={`M${x + 1.5} ${y + size - 1.5} L${x + size - 1.5} ${y + 1.5}`} stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />}
    </g>
  );
}

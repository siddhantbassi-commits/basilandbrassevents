/** The dietary taxonomy shared by the AI reader, the rules fallback and the engine. One place to change a label. */

export const DIETARY_LABELS = [
  "vegetarian",
  "vegan",
  "jain",
  "eggless",
  "gluten-free",
  "dairy-free",
  "nut allergy",
  "shellfish allergy",
  "halal",
  "no beef",
  "no pork",
  "diabetic",
  "other",
] as const;

export type DietaryLabel = (typeof DIETARY_LABELS)[number];

/** Order matters: the first pattern that matches wins for a single phrase. */
const PATTERNS: [DietaryLabel, RegExp][] = [
  ["vegan", /\bvegan\b|plant[- ]based/i],
  ["jain", /\bjain\b/i],
  ["eggless", /\begg(less|[- ]free)\b|\bno eggs?\b|without eggs?/i],
  ["gluten-free", /glut[eo]n|celiac|coeliac/i],
  ["dairy-free", /lactose|dairy[- ]free|\bno dairy\b|dairy allerg|milk allerg/i],
  ["nut allergy", /\bnut(s)?[- ]?(allerg|free)|allerg\w*\s+to\s+(tree\s+)?nuts?|peanut|\bno nuts?\b/i],
  ["shellfish allergy", /shellfish|(prawn|shrimp|seafood)\s+allerg|allerg\w*\s+to\s+(prawns?|shrimp|seafood)/i],
  ["halal", /\bhalal\b/i],
  ["no beef", /\bno beef\b|beef[- ]free|(don'?t|do not|doesn'?t|does not) eat beef/i],
  ["no pork", /\bno pork\b|pork[- ]free|(don'?t|do not|doesn'?t|does not) eat pork/i],
  ["diabetic", /diabet|sugar[- ]free|low[- ]sugar|\bno sugar\b/i],
  // Vegetarian last, and never for "non-veg".
  ["vegetarian", /(?<!non[- ]?)\bveg(etarian|gie|gies|s)?\b|\bveg[aei]?t[aei]?r[ia]?ans?\b|pure[- ]veg|no meat|meat[- ]free|\bsatvik\b|\bsattvic\b/i],
];

/** Every canonical label mentioned anywhere in a piece of text, in taxonomy order, without duplicates. */
export function extractDietaryLabels(text: string): DietaryLabel[] {
  const found: DietaryLabel[] = [];
  const t = text.replace(/\bnon[- ]?veg(etarian)?\b/gi, " ");
  for (const [label, re] of PATTERNS) if (re.test(t) && !found.includes(label)) found.push(label);
  // "vegan" implies the guest is not asking for anything extra under "vegetarian"
  if (found.includes("vegan")) return found.filter((l) => l !== "vegetarian");
  return found;
}

/** One short phrase to one canonical label ("pure veg" gives vegetarian). Unknown phrases give "other". */
export function normaliseDietaryLabel(phrase: string): DietaryLabel {
  const t = phrase.replace(/\bnon[- ]?veg(etarian)?\b/gi, " ");
  for (const [label, re] of PATTERNS) if (re.test(t)) return label;
  return "other";
}

export function isDietaryLabel(s: string): s is DietaryLabel {
  return (DIETARY_LABELS as readonly string[]).includes(s);
}

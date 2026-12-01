/**
 * The web form answer, as pure functions: strict validation (zod), the structured Reading it becomes, and the readable
 * summary stored as the inbound message. The same rules as an email answer then apply, because the service feeds this
 * Reading through the very same path as a reply the model has read.
 */
import { z } from "zod";
import type { DietaryItem, Intent, Issue, Reading } from "../types";
import { MAX_EXTRA_SEATS } from "../types";
import { DIETARY_LABELS, type DietaryLabel } from "../dietary";

export const RSVP_OTHER_MAX = 120;
export const RSVP_COMING = ["yes", "no", "unsure"] as const;
export type RsvpComing = (typeof RSVP_COMING)[number];

/** Control, zero-width and bidi characters. */
// eslint-disable-next-line no-control-regex
const INVISIBLE_RE = new RegExp("[\\u0000-\\u001f\\u007f-\\u009f\\u00ad\\u200b-\\u200f\\u2028-\\u202e\\u2060-\\u206f\\ufeff]", "g");

/** Free text from a guest: one line, no control or invisible characters, no markup, at most RSVP_OTHER_MAX characters. */
export function sanitiseOther(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const s = raw.slice(0, RSVP_OTHER_MAX * 4).replace(INVISIBLE_RE, " ").replace(/[<>]/g, " ").replace(/\s+/g, " ").trim();
  return Array.from(s).slice(0, RSVP_OTHER_MAX).join("").trim();
}

const labelSchema = z.enum(DIETARY_LABELS);

export const rsvpFormSchema = z
  .object({
    coming: z.enum(RSVP_COMING),
    extraSeats: z.number().int().min(0).max(MAX_EXTRA_SEATS),
    dietary: z.array(labelSchema).max(DIETARY_LABELS.length),
    /** People of the party (1 up to the party size) with each requirement. Missing means 1. */
    dietaryCounts: z.partialRecord(labelSchema, z.number().int().min(1).max(MAX_EXTRA_SEATS + 1)).optional(),
    other: z.string().max(RSVP_OTHER_MAX * 4).optional(),
    stop: z.boolean().optional(),
  })
  .strict();

export type RsvpForm = z.input<typeof rsvpFormSchema>;

/** A form after validation and tidying. */
export interface CleanRsvp {
  coming: RsvpComing;
  stop: boolean;
  extraSeats: number;
  dietary: DietaryItem[];
}

export type ParsedRsvp = { ok: true; value: CleanRsvp } | { ok: false; errors: Issue[] };

const FIELD_WORDS: Record<string, string> = {
  coming: "Please choose yes, no or not sure.",
  extraSeats: `Bringing anyone must be a whole number from 0 to ${MAX_EXTRA_SEATS}.`,
  dietary: "That is not a dietary option we know.",
  dietaryCounts: `Each dietary count must be a whole number from 1 to ${MAX_EXTRA_SEATS + 1}.`,
  other: `Keep the note for the kitchen to ${RSVP_OTHER_MAX} characters.`,
  stop: "That choice was not understood.",
};

export function parseRsvpForm(input: unknown): ParsedRsvp {
  const r = rsvpFormSchema.safeParse(input);
  if (!r.success) {
    const seen = new Set<string>();
    const errors: Issue[] = [];
    for (const issue of r.error.issues) {
      const field = String(issue.path[0] ?? "form");
      if (seen.has(field)) continue;
      seen.add(field);
      const unknownKey = issue.code === "unrecognized_keys";
      errors.push({
        severity: "error", code: "BAD_FIELD", column: unknownKey ? "form" : field,
        message: unknownKey ? "The form has a field we do not recognise." : (FIELD_WORDS[field] ?? "The form could not be read."),
      });
    }
    return { ok: false, errors: errors.length > 0 ? errors : [{ severity: "error", code: "BAD_FIELD", column: "form", message: "The form could not be read." }] };
  }
  const f = r.data;
  const stop = f.stop === true;
  const yes = f.coming === "yes" && !stop;
  const extraSeats = yes ? f.extraSeats : 0;
  const party = extraSeats + 1;
  const dietary: DietaryItem[] = [];
  if (yes) {
    const labels = [...new Set(f.dietary)] as DietaryLabel[];
    for (const label of DIETARY_LABELS) {
      if (!labels.includes(label) || label === "other") continue;
      const wanted = f.dietaryCounts?.[label] ?? 1;
      dietary.push({ label, count: Math.min(Math.max(1, wanted), party) });
    }
    const other = sanitiseOther(f.other);
    if (other !== "") dietary.push({ label: "other", count: Math.min(Math.max(1, f.dietaryCounts?.other ?? 1), party), note: other });
    else if (labels.includes("other")) dietary.push({ label: "other", count: Math.min(Math.max(1, f.dietaryCounts?.other ?? 1), party) });
  }
  return { ok: true, value: { coming: f.coming, stop, extraSeats, dietary } };
}

/** The structured Reading for a form answer: certain (confidence 1), never read by a model. "Stop" wins over everything. */
export function readingFromForm(v: CleanRsvp): Reading {
  const intent: Intent = v.stop ? "OPT_OUT" : v.coming === "yes" ? "COMING" : v.coming === "no" ? "DECLINING" : "UNCLEAR";
  return {
    intent,
    extraSeats: intent === "COMING" ? v.extraSeats : null,
    extraSeatsAmbiguous: false,
    dietary: intent === "COMING" ? v.dietary : [],
    confidence: 1,
    source: "api",
    rationale: "Answered on the web form",
  };
}

const plus = (n: number): string => (n === 0 ? "alone" : `${n} extra`);

/** "Web form: coming, 1 extra, vegetarian x1": what the Mail Room and "Why this number" show for the answer. */
export function summariseRsvp(v: CleanRsvp): string {
  if (v.stop) return "Web form: please do not contact me again";
  if (v.coming === "no") return "Web form: not coming";
  if (v.coming === "unsure") return "Web form: not sure yet";
  const parts = ["coming", plus(v.extraSeats)];
  for (const d of v.dietary) parts.push(d.label === "other" && d.note ? `other "${d.note}" x${d.count}` : `${d.label} x${d.count}`);
  return `Web form: ${parts.join(", ")}`;
}

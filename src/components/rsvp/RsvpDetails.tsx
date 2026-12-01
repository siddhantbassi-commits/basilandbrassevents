import { CalendarPlus, MapPin, Shirt, StickyNote, CalendarDays } from "lucide-react";
import type { DetailLine } from "@/lib/engine/event-details";
import "./details.css";

const ICON = { When: CalendarDays, Where: MapPin, "Dress code": Shirt, Note: StickyNote } as const;

/** The optional "when and where" block on a guest's RSVP page, with a real calendar download when the event has a date. */
export default function RsvpDetails({ lines, calendarUrl }: { lines: DetailLine[]; calendarUrl?: string }) {
  if (lines.length === 0) return null;
  return (
    <section className="rv-details" aria-labelledby="rv-details-h" data-testid="rsvp-details">
      <h2 id="rv-details-h" className="rv-details__h">When and where</h2>
      <dl className="rv-details__list">
        {lines.map((l) => {
          const Icon = ICON[l.label];
          return (
            <div className="rv-details__row" key={l.label}>
              <dt><Icon size={18} strokeWidth={1.75} aria-hidden="true" /> {l.label}</dt>
              <dd>{l.value}</dd>
            </div>
          );
        })}
      </dl>
      {calendarUrl ? (
        <a className="rv-btn rv-btn--ghost rv-details__cal" href={calendarUrl} download="invite.ics" data-testid="add-to-calendar">
          <CalendarPlus size={20} aria-hidden="true" /> Add to calendar
        </a>
      ) : null}
    </section>
  );
}

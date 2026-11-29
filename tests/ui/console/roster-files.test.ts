import { describe, expect, it } from "vitest";
import { parseAndValidateRoster } from "@/lib/engine/api";
import { peekEvent } from "@/components/console/xlsxPeek";
import { DEMO_EVENT, demoGuests } from "@/lib/demo/roster";
import { buildRosterXlsx } from "../../helpers/xlsx";

describe("roster files", () => {
  it("the sample show's roster passes the real validator with the intended event settings", async () => {
    const bytes = await buildRosterXlsx({ guests: demoGuests().map((g) => ({ ...g })), event: { ...DEMO_EVENT } });
    const v = await parseAndValidateRoster(bytes);
    expect(v.ok).toBe(true);
    if (v.ok) {
      expect(v.roster.guests).toHaveLength(40);
      expect(v.roster.guests.filter((g) => g.vip)).toHaveLength(5);
      expect(v.roster.event.venueCapacity).toBe(36);
      expect(v.roster.event.rsvpWindowMinutes).toBe(45);
    }
  });
  it("the browser-side peek reads capacity and timings from a real workbook", async () => {
    const bytes = await buildRosterXlsx({ guests: demoGuests().map((g) => ({ ...g })), event: { ...DEMO_EVENT } });
    const peek = await peekEvent(new Blob([bytes as BlobPart]));
    expect(peek).toMatchObject({ eventId: "EV-DEMO", capacity: 36, gapMinutes: 15, windowMinutes: 45 });
  });
});

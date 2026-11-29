import ExcelJS from "exceljs";
import { route } from "@/lib/api/http";
import { DEMO_EVENT, demoGuests } from "@/lib/demo/roster";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/demo
 * Returns the sample show's roster as an .xlsx: 40 invented guests on example.com and one event row. It only builds a
 * file. Nothing is created and nothing is sent; the browser uploads it as a sandbox run like any other roster.
 */
export const GET = route(async () => {
  const wb = new ExcelJS.Workbook();
  const guests = wb.addWorksheet("Guests");
  guests.addRow(["guest_id", "name", "email", "vip"]);
  for (const g of demoGuests()) guests.addRow([g.guest_id, g.name, g.email, g.vip]);
  const event = wb.addWorksheet("Event");
  event.addRow(["event_id", "event_name", "venue_capacity", "host_email", "reminder_gap_minutes", "rsvp_window_minutes"]);
  event.addRow([DEMO_EVENT.event_id, DEMO_EVENT.event_name, DEMO_EVENT.venue_capacity, DEMO_EVENT.host_email, DEMO_EVENT.reminder_gap_minutes, DEMO_EVENT.rsvp_window_minutes]);
  const buf = Buffer.from((await wb.xlsx.writeBuffer()) as ArrayBuffer);
  return new Response(buf, {
    status: 200,
    headers: {
      "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "content-disposition": 'attachment; filename="sample-show-roster.xlsx"',
      "cache-control": "no-store",
    },
  });
});

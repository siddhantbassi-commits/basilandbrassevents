/**
 * Writes public/BasilBrass_Input_Template_with_details.xlsx: the sample template plus the OPTIONAL event details columns
 * (when and where) filled with an example. Run: npx tsx scripts/make-details-template.ts
 */
import fs from "node:fs";
import path from "node:path";
import { buildRosterXlsx } from "../tests/helpers/xlsx";

async function main(): Promise<void> {
  const bytes = await buildRosterXlsx({
    guests: [{ guest_id: "G001", name: "Neha Joshi", email: "neha.joshi@example.com", vip: "Yes" }],
    extraColumns: {
      Event: [
        { header: "event_date_time", values: ["2026-12-12 19:30"] },
        { header: "duration_minutes", values: [180] },
        { header: "venue_name", values: ["The Grand Ballroom, Basil & Brass Hall"] },
        { header: "venue_address", values: ["12 MG Road, Camp, Pune 411001"] },
        { header: "dress_code", values: ["Smart casual"] },
        { header: "notes", values: ["Valet parking is available at the main gate."] },
      ],
    },
  });
  const out = path.join(process.cwd(), "public", "BasilBrass_Input_Template_with_details.xlsx");
  fs.writeFileSync(out, bytes);
  console.log(`wrote ${out} (${bytes.length} bytes)`);
}

void main();

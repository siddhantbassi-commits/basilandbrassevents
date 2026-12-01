import "./console.css";

/** A small diagram of the two sheets a roster file must contain. Static SVG, no scripts. */
export default function SheetsDiagram() {
  const guestCols = ["guest_id", "name", "email", "vip"];
  const eventCols = ["event_id", "event_name", "venue_capacity", "host_email", "reminder_gap_minutes", "rsvp_window_minutes"];
  const gs = [["G001", "Neha Joshi", "neha@…", "Yes"], ["G002", "Rohan Mehta", "rohan@…", ""], ["…", "…", "…", "…"]];
  const ev = ["EV-01", "Annual Client Dinner", "60", "host@…", "15", "45"];
  return (
    <figure style={{ margin: 0 }}>
      <svg className="cx-chart" viewBox="0 0 900 330" role="img" aria-labelledby="sheets-t sheets-d" style={{ minWidth: 640 }}>
        <title id="sheets-t">The two sheets a roster needs</title>
        <desc id="sheets-d">Sheet one is named Guests with columns guest_id, name, email and vip, one row per guest. Sheet two is named Event with six columns and exactly one data row.</desc>
        <g>
          <rect x="6" y="6" width="420" height="30" rx="8" fill="var(--velvet)" />
          <text x="20" y="27" fontSize="15" fontWeight="700" style={{ fill: "#f6efe0" }}>Sheet 1: Guests (one row per guest)</text>
          {guestCols.map((c, i) => <g key={c}><rect x={6 + i * 105} y="40" width="105" height="30" fill="var(--bg-sunken)" stroke="var(--line-strong)" /><text x={14 + i * 105} y="60" fontWeight="700" className="cx-mono" style={{ fontSize: 12 }}>{c}</text></g>)}
          {gs.map((r, ri) => r.map((v, i) => <g key={`${ri}-${i}`}><rect x={6 + i * 105} y={70 + ri * 28} width="105" height="28" fill="var(--bg-raised)" stroke="var(--line)" /><text x={14 + i * 105} y={89 + ri * 28} fontSize="12" className="muted">{v}</text></g>))}
          <text x="8" y="176" fontSize="12.5" className="muted">vip: Yes / No / Y / N / TRUE / FALSE / 1 / 0, or blank for No.</text>
        </g>
        <g>
          <rect x="450" y="6" width="444" height="30" rx="8" fill="var(--velvet)" />
          <text x="464" y="27" fontSize="15" fontWeight="700" style={{ fill: "#f6efe0" }}>Sheet 2: Event (exactly one data row)</text>
          {eventCols.map((c, i) => <g key={c}><rect x={450 + (i % 3) * 148} y={40 + Math.floor(i / 3) * 58} width="148" height="28" fill="var(--bg-sunken)" stroke="var(--line-strong)" /><text x={456 + (i % 3) * 148} y={59 + Math.floor(i / 3) * 58} fontWeight="700" className="cx-mono" style={{ fontSize: 10.5 }}>{c}</text><rect x={450 + (i % 3) * 148} y={68 + Math.floor(i / 3) * 58} width="148" height="28" fill="var(--bg-raised)" stroke="var(--line)" /><text x={456 + (i % 3) * 148} y={87 + Math.floor(i / 3) * 58} fontSize="12" className="muted">{ev[i]}</text></g>)}
          <text x="452" y="176" fontSize="12.5" className="muted">Capacity, gap and window are whole numbers; the window and gap are in minutes.</text>
        </g>
        <g>
          <line className="axis" x1="6" x2="894" y1="206" y2="206" />
          <text x="6" y="236" fontSize="13" fontWeight="700">Also fine:</text>
          <text x="6" y="258" fontSize="13" className="muted">Sheet names in any case, with or without spaces. Extra sheets and extra columns are ignored (with a note).</text>
          <text x="6" y="280" fontSize="13" className="muted">Up to 2 MB and 2000 guests. Plus-ones come from guests' replies, so there is no column for them.</text>
          <text x="6" y="302" fontSize="13" className="muted">Names that start with = + - or @ are made safe, so a spreadsheet cannot run them as formulas.</text>
        </g>
      </svg>
      <figcaption className="sr-only">Diagram of the Guests and Event sheets.</figcaption>
    </figure>
  );
}

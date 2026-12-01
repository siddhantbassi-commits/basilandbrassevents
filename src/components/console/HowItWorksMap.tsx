"use client";
import "./console.css";
import { useEffect, useMemo, useState } from "react";
import { Pause, Play, RotateCcw, ShieldCheck, SkipForward } from "lucide-react";
import { useReducedMotionPref } from "@/components/motion/hooks";

const COLS = ["Trigger", "Input", "Context", "Processing", "AI", "Output"] as const;
const ROWS = ["Host", "Guest", "The desk (code)", "Gemini (AI)", "Store and mail"] as const;

interface Node { id: string; col: number; row: number; lines: string[]; title: string; body: string; kind?: "code" | "ai" | "data" | "human" }

const NODES: Node[] = [
  { id: "t1", col: 0, row: 0, lines: ["Host uploads", "a roster"], title: "Host uploads a roster", body: "Everything starts when the host drops a spreadsheet on the Green Room (or posts it to the API).", kind: "human" },
  { id: "t2", col: 0, row: 1, lines: ["A guest replies", "by email"], title: "A guest replies", body: "Replies arrive in the shared mailbox, or through the reply API (this is how the Mail Room simulator works).", kind: "human" },
  { id: "t3", col: 0, row: 2, lines: ["A reminder or the", "close falls due"], title: "The clock", body: "Reminder 1 is due one gap after the start, reminder 2 after two gaps, and the window closes at the set time. Nothing needs a person to press a button.", kind: "code" },
  { id: "i1", col: 1, row: 0, lines: ["roster.xlsx", "Guests + Event"], title: "The roster file", body: "A Guests sheet (id, name, email, VIP) and an Event sheet (id, name, capacity, host email, reminder gap, window).", kind: "data" },
  { id: "i2", col: 1, row: 1, lines: ["The reply text", "(untrusted)"], title: "The reply text", body: "Whatever the guest typed. It is treated as untrusted data: it is never obeyed, only read.", kind: "data" },
  { id: "i3", col: 1, row: 2, lines: ["A tick: any page", "view, API call, cron"], title: "The tick", body: "Opening any status page quietly processes whatever is due, and a five-minute cron does the same, so a window can never be missed.", kind: "code" },
  { id: "c1", col: 2, row: 4, lines: ["Run history: mail,", "readings, overrides"], title: "Run history", body: "Every email in and out, every reading of a reply, every host decision. The guest's state is always rebuilt from this history, never guessed.", kind: "data" },
  { id: "c2", col: 2, row: 2, lines: ["Event settings", "and rules A1 to A15"], title: "Settings and rules", body: "Capacity, gap, window, and the fifteen written rules below: who gets emailed, how seats are decided, what counts.", kind: "data" },
  { id: "c3", col: 2, row: 3, lines: ["Dietary list and", "reading instructions"], title: "What Gemini is told", body: "A fixed list of dietary labels and strict instructions. Each reply is read on its own, with no other guest's details.", kind: "data" },
  { id: "p1", col: 3, row: 2, lines: ["Validate, match,", "clean the text"], title: "Preparation (code)", body: "A bad roster is rejected with every problem listed. A reply is matched to its guest by the reply address, stripped of quoted text, clipped, and checked for out-of-office or bounce.", kind: "code" },
  { id: "p2", col: 3, row: 4, lines: ["Database guards:", "the hard limits"], title: "The database says no", body: "At most two reminders, one clarification, one final email, and nothing at all to a guest who declined. These are enforced by the database itself, so a bug in the code cannot break them.", kind: "code" },
  { id: "a1", col: 4, row: 3, lines: ["Gemini reads the", "reply"], title: "Gemini reads", body: "It returns data only: coming or not, how many extra seats, dietary needs, how sure it is. It never decides anything.", kind: "ai" },
  { id: "a2", col: 4, row: 2, lines: ["Rules cross-check", "(code checks the AI)"], title: "A second opinion, from code", body: "A plain-language rules list reads the same reply. If it disagrees with Gemini, the reply is treated as unclear. If Gemini is down, the rules list answers alone and anything doubtful becomes a clarifying email.", kind: "code" },
  { id: "o2", col: 5, row: 2, lines: ["Seating and plan:", "code decides"], title: "Code decides", body: "VIPs first, then reply order; a party is seated only if it fits whole; capacity is never exceeded. The same code works out who is emailed what and when.", kind: "code" },
  { id: "o1", col: 5, row: 0, lines: ["Host: one Final", "headcount email"], title: "The final headcount", body: "One email to the host when the window closes: a line per guest, the total, and the dietary counts. A separate escalation email names each silent VIP.", kind: "human" },
  { id: "o3", col: 5, row: 1, lines: ["Guests: invitations,", "reminders, notices"], title: "Emails to guests", body: "One invitation, at most two reminders, at most one clarifying question, and at close a confirmed or waitlisted notice. Never to anyone who declined.", kind: "human" },
  { id: "o4", col: 5, row: 4, lines: ["Audit log and", "the screens"], title: "Everything on record", body: "The Stage, the Guests table, the Mail Room and Why this number all read from the same record, so every number can be defended.", kind: "data" },
];

const GATES = [
  { id: "g1", col: 2, row: 0, lines: ["Review gate 1", "Check, then Send"], title: "Human review gate: before anything is sent", body: "Check without sending shows every problem or a green light. Nothing goes to any guest until the host presses Send invitations." },
  { id: "g2", col: 4, row: 0, lines: ["Review gate 2", "The host's call"], title: "Human review gate: the host's call", body: "The host can close early, cancel, or count a silent VIP in (with a reason on record). The system never contacts the caterer: the host sends the brief." },
];

const EDGES: [string, string][] = [
  ["t1", "i1"], ["t2", "i2"], ["t3", "i3"], ["i1", "g1"], ["g1", "p1"], ["i2", "p1"], ["i3", "p1"], ["c2", "p1"], ["c1", "p1"],
  ["p1", "a1"], ["c3", "a1"], ["a1", "a2"], ["a2", "o2"], ["p1", "p2"], ["g2", "o2"], ["o2", "o1"], ["o2", "o3"], ["o2", "o4"], ["c1", "o2"],
];

/** The order things happen in, stage by stage (Trigger to Output). Each beat lights these edges and sends a pulse along them. */
const BEATS: { stage: number; title: string; text: string; edges: [string, string][] }[] = [
  { stage: 0, title: "Something happens", text: "A host uploads a roster, a guest replies, or the clock says a reminder or the close is due.", edges: [["t1", "i1"], ["t2", "i2"], ["t3", "i3"]] },
  { stage: 1, title: "A person looks first, then everything is gathered", text: "The roster waits at the review gate until the host presses Send. Settings, rules and the run history join the reply text for preparation.", edges: [["i1", "g1"], ["g1", "p1"], ["i2", "p1"], ["i3", "p1"], ["c2", "p1"], ["c1", "p1"]] },
  { stage: 2, title: "Code prepares, then hands one reply to Gemini", text: "Plain code validates, matches and cleans. The database guards the hard limits. Gemini is shown one cleaned reply and told what to return.", edges: [["p1", "a1"], ["c3", "a1"], ["p1", "p2"]] },
  { stage: 3, title: "Code checks the AI", text: "Gemini returns data only. A rules list reads the same reply, and if they disagree, it counts as unclear.", edges: [["a1", "a2"]] },
  { stage: 4, title: "Code decides", text: "Seating, reminders and every email decision are ordinary, testable code, with the host's call as the second review gate.", edges: [["a2", "o2"], ["g2", "o2"], ["c1", "o2"]] },
  { stage: 5, title: "Everything goes out, and is kept", text: "One final email to the host, emails to guests (never to a decliner), and a full record behind every screen.", edges: [["o2", "o1"], ["o2", "o3"], ["o2", "o4"]] },
];

const X0 = 130;
const CW = 200;
const BW = 170;
const BH = 58;
const RH = 100;
const Y0 = 52;
const pos = (col: number, row: number) => ({ x: X0 + col * CW + (CW - BW) / 2, y: Y0 + row * RH + (RH - BH) / 2 });

const FILL: Record<string, string> = { code: "var(--bg-raised)", ai: "var(--velvet)", data: "var(--bg-sunken)", human: "var(--bg-raised)" };

export default function HowItWorksMap() {
  const all = useMemo(() => [...NODES.map((n) => ({ ...n, gate: false })), ...GATES.map((g) => ({ ...g, gate: true, kind: "human" as const }))], []);
  const byId = useMemo(() => new Map(all.map((n) => [n.id, n])), [all]);
  const [sel, setSel] = useState<string>("a1");
  const reduced = useReducedMotionPref();
  const [beat, setBeat] = useState(-1);
  const [playing, setPlaying] = useState(false);
  const [run, setRun] = useState(0);
  useEffect(() => {
    if (!playing) return;
    const t = setTimeout(() => {
      if (beat >= BEATS.length - 1) { setPlaying(false); return; }
      setBeat((b) => b + 1);
      setRun((r) => r + 1);
    }, beat < 0 ? 200 : reduced ? 2200 : 1700);
    return () => clearTimeout(t);
  }, [playing, beat, reduced]);
  const cb = beat >= 0 ? BEATS[beat]! : null;
  const beatEdges = useMemo(() => new Set((cb?.edges ?? []).map(([a, b]) => `${a}-${b}`)), [cb]);
  const beatNodes = useMemo(() => new Set((cb?.edges ?? []).flat()), [cb]);
  const togglePlay = () => { if (!playing && beat >= BEATS.length - 1) { setBeat(-1); } setPlaying((p) => !p); };
  const next = () => { setPlaying(false); setBeat((b) => (b >= BEATS.length - 1 ? 0 : b + 1)); setRun((r) => r + 1); };
  const reset = () => { setPlaying(false); setBeat(-1); setRun((r) => r + 1); };
  const aiOn = playing && (beat === 2 || beat === 3);
  const cur = byId.get(sel)!;
  const linked = useMemo(() => new Set(EDGES.filter(([a, b]) => a === sel || b === sel).flat()), [sel]);

  const path = (a: string, b: string) => {
    const A = byId.get(a)!, B = byId.get(b)!;
    const pa = pos(A.col, A.row), pb = pos(B.col, B.row);
    if (A.col === B.col) {
      const down = B.row > A.row;
      const x = pa.x + BW / 2;
      return `M${x} ${down ? pa.y + BH : pa.y} L${x} ${down ? pb.y : pb.y + BH}`;
    }
    const back = B.col < A.col;
    const sx = back ? pa.x : pa.x + BW, tx = back ? pb.x + BW : pb.x;
    const sy = pa.y + BH / 2, ty = pb.y + BH / 2;
    const dx = Math.max(30, Math.abs(tx - sx) / 2);
    return `M${sx} ${sy} C${sx + (back ? -dx : dx)} ${sy}, ${tx + (back ? dx : -dx)} ${ty}, ${tx} ${ty}`;
  };

  const W = X0 + COLS.length * CW + 10;
  const H = Y0 + ROWS.length * RH + 6;

  return (
    <div id="component-map">
      <div className="cx-panel cx-panel--tight">
        <div className="hiw-ctl">
          <div className="cx-row" role="group" aria-label="Play the map">
            <button type="button" className="cx-btn cx-btn--gold cx-btn--sm" onClick={togglePlay} aria-label={playing ? "Pause the walk-through" : beat >= BEATS.length - 1 ? "Play the walk-through again" : "Play the walk-through"}>
              {playing ? <Pause size={16} aria-hidden="true" /> : <Play size={16} aria-hidden="true" />} {playing ? "Pause" : beat >= BEATS.length - 1 ? "Play again" : "Play"}
            </button>
            <button type="button" className="cx-btn cx-btn--ghost cx-btn--sm" onClick={next} aria-label="Step to the next stage"><SkipForward size={16} aria-hidden="true" /> Step</button>
            <button type="button" className="cx-btn cx-btn--ghost cx-btn--sm" onClick={reset} disabled={beat < 0 && !playing} aria-label="Reset the walk-through"><RotateCcw size={16} aria-hidden="true" /> Reset</button>
          </div>
          <p className="hiw-beat" role="status" aria-live="polite">
            {cb ? <><strong>{beat + 1} of {BEATS.length}: {COLS[cb.stage]}. {cb.title}.</strong> <span className="cx-muted">{cb.text}</span></> : <span className="cx-muted">Press Play to watch one reply travel from Trigger to Output, in order. The gold diamonds are where a person must look first.</span>}
          </p>
        </div>
        <div className="cx-scroll-x">
          <svg className="cx-chart" viewBox={`0 0 ${W} ${H}`} style={{ minWidth: 1000 }} role="group" aria-label="Component map: stages from Trigger to Output, actors as rows">
            <defs>
              <marker id="hiw-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 Z" fill="var(--brass-bright)" /></marker>
            </defs>
            {COLS.map((c, i) => (
              <g key={c}>
                <rect x={X0 + i * CW + 4} y="6" width={CW - 8} height="30" rx="15" fill={c === "AI" ? "var(--velvet)" : "var(--bg-sunken)"} stroke="var(--line-strong)" />
                <text x={X0 + i * CW + CW / 2} y="26" textAnchor="middle" fontSize="14" fontWeight="700" style={c === "AI" ? { fill: "#f6efe0" } : undefined}>{i + 1}. {c}</text>
              </g>
            ))}
            {ROWS.map((r, i) => (
              <g key={r}>
                <rect x="0" y={Y0 + i * RH} width={W} height={RH} fill={i % 2 === 0 ? "var(--bg-sunken)" : "none"} opacity="0.5" />
                <text x="8" y={Y0 + i * RH + RH / 2 + 4} fontSize="13" fontWeight="700" className="muted">{r}</text>
              </g>
            ))}
            {EDGES.map(([a, b]) => {
              const on = a === sel || b === sel;
              const lit = beatEdges.has(`${a}-${b}`);
              return <path key={`${a}-${b}`} d={path(a, b)} fill="none" stroke="var(--brass-bright)" strokeWidth={on || lit ? 2.8 : 1.4} opacity={on || lit ? 1 : 0.4} markerEnd="url(#hiw-arrow)" style={{ transition: "opacity .4s, stroke-width .4s" }} />;
            })}
            {/* the boundary: Gemini reads, code decides */}
            <g aria-hidden="true" className={`hiw-bound ${aiOn ? "is-on" : ""}`}>
              <rect x={X0 + 4 * CW + 6} y={Y0 + 2 * RH + 3} width={CW - 12} height={2 * RH - 6} rx="16" fill="none" stroke="var(--brass-bright)" strokeWidth="2" strokeDasharray="6 5" />
              <text x={X0 + 4 * CW + CW / 2} y={Y0 + 2 * RH + 16} textAnchor="middle" fontSize="10" fontWeight="700" letterSpacing="0.08em" className="muted">CODE CHECKS THE AI</text>
              <text x={X0 + 4 * CW + CW / 2} y={Y0 + 4 * RH - 7} textAnchor="middle" fontSize="10" fontWeight="700" letterSpacing="0.08em" className="muted">GEMINI READS ONLY</text>
            </g>
            {/* data pulses, in order, along the lit edges */}
            {!reduced && cb ? EDGES.filter(([a, b]) => beatEdges.has(`${a}-${b}`)).map(([a, b], i) => (
              <circle key={`${run}-${a}-${b}`} className="hiw-pulse" r="6" fill="#fff3c9" stroke="var(--brass)" strokeWidth="2" style={{ offsetPath: `path("${path(a, b)}")`, animationDelay: `${i * 90}ms` }} />
            )) : null}
            {all.map((n) => {
              const p = pos(n.col, n.row);
              const on = n.id === sel;
              const dim = !on && !linked.has(n.id);
              const label = `${n.lines.join(" ")}. ${COLS[n.col]}, ${ROWS[n.row]}: ${n.title}`;
              return (
                <g key={n.id} className={`${beatNodes.has(n.id) ? "hiw-lit" : ""}`} tabIndex={0} role="button" aria-pressed={on} aria-label={label} onClick={() => setSel(n.id)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setSel(n.id); } }} style={{ cursor: "pointer", outline: "none" }} opacity={dim ? 0.85 : 1}>
                  {n.gate ? (
                    <path className={`hiw-gatepath ${playing ? "is-playing" : ""}`} d={`M${p.x + BW / 2} ${p.y - 4} L${p.x + BW} ${p.y + BH / 2} L${p.x + BW / 2} ${p.y + BH + 4} L${p.x} ${p.y + BH / 2} Z`} fill="#d4af5a" stroke={on ? "var(--text)" : "var(--brass-bright)"} strokeWidth={on ? 3 : 1.5} />
                  ) : (
                    <rect x={p.x} y={p.y} width={BW} height={BH} rx="10" fill={FILL[n.kind ?? "data"]} stroke={on ? "var(--text)" : n.kind === "ai" ? "var(--brass)" : "var(--line-strong)"} strokeWidth={on ? 3 : 1.5} strokeDasharray={n.kind === "data" ? "5 3" : undefined} />
                  )}
                  <text textAnchor="middle" fontSize="13.5" style={{ fill: n.gate ? "#1f1012" : n.kind === "ai" ? "#f6efe0" : "var(--text)" }}>
                    {n.lines.map((l, i) => (
                      <tspan key={i} x={p.x + BW / 2 + (i < n.lines.length - 1 ? 2 : 0)} y={p.y + BH / 2 + (i - (n.lines.length - 1) / 2) * 16 + 4} fontWeight={i === 0 && n.gate ? 700 : 500}>{i < n.lines.length - 1 ? `${l} ` : l}</tspan>
                    ))}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>
        <ul className="cx-legend" aria-label="Legend">
          <li><svg width="22" height="14" aria-hidden="true"><rect x="1" y="1" width="20" height="12" rx="4" fill="var(--bg-raised)" stroke="var(--line-strong)" strokeWidth="1.5" /></svg> Plain code or a person</li>
          <li><svg width="22" height="14" aria-hidden="true"><rect x="1" y="1" width="20" height="12" rx="4" fill="var(--bg-sunken)" stroke="var(--line-strong)" strokeWidth="1.5" strokeDasharray="4 2" /></svg> Context or stored data</li>
          <li><svg width="22" height="14" aria-hidden="true"><rect x="1" y="1" width="20" height="12" rx="4" fill="var(--velvet)" stroke="var(--brass)" strokeWidth="1.5" /></svg> The AI (reads only, decides nothing)</li>
          <li><svg width="22" height="16" aria-hidden="true"><path d="M11 1 L21 8 L11 15 L1 8Z" fill="#d4af5a" /></svg> Human review gate</li>
        </ul>
      </div>

      <div className="cx-panel" style={{ marginTop: "var(--s3)" }} aria-live="polite" role="status">
        <p className="cx-eyebrow" style={{ marginBottom: 4 }}>{COLS[cur.col]} · {ROWS[cur.row]}{cur.gate ? " · human review gate" : ""}</p>
        <h3 style={{ marginBottom: 6 }}>{cur.title}</h3>
        <p style={{ margin: 0, maxWidth: "70ch" }}>{cur.body}</p>
        <p className="cx-small cx-muted" style={{ margin: "var(--s2) 0 0" }}>Select any box or press Enter on it to read what happens there. The lines show what flows in and out of the one you chose.</p>
      </div>

      <div className="cx-note cx-note--ok" style={{ marginTop: "var(--s3)" }}>
        <ShieldCheck size={20} aria-hidden="true" />
        <p><strong>Processing is not AI.</strong> The preparation, the seating, the limits and every email decision are ordinary, testable code. The AI only turns a guest&apos;s words into data, and code double-checks it.</p>
      </div>
    </div>
  );
}

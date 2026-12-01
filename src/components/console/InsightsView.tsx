"use client";
import "./console.css";
import Link from "next/link";
import { useCallback, useEffect, useId, useMemo, useState } from "react";
import { RefreshCw } from "lucide-react";
import type { MessageRecord, RunSummary, RunView } from "@/lib/types";
import { fetchMessages, fetchRun, fetchRuns } from "@/lib/client/api";
import { Notice, Spinner } from "./ui";
import { ChairWaffle, DietRing, FlowFunnel, HourRing } from "@/components/diagrams/InsightForms";
import { SkeletonCards } from "@/components/motion/Skeleton";
import { replyHours } from "./insights";
import { COST_HIGH, COST_LOW, WRONG_ONE_IN, dietaryMix, funnelOf, moneySaved, replyHistogram, reminderDraw, rupees } from "./insights";
import { safeName } from "./fmt";

interface Loaded { summary: RunSummary; view: RunView; messages: MessageRecord[] }

function NoData({ what }: { what: string }) {
  return <p className="cx-muted" style={{ margin: 0 }}>No data yet. {what}</p>;
}

interface Bar { label: string; value: number; color: string; note?: string }

/** A hand-drawn horizontal bar chart. The numbers are printed on the bars, so colour is never the only signal. */
function HBars({ title, bars, max, unit = "" }: { title: string; bars: Bar[]; max?: number; unit?: string }) {
  const id = useId();
  const top = Math.max(1, max ?? Math.max(...bars.map((b) => b.value), 1));
  const rowH = 38;
  const H = bars.length * rowH + 8;
  return (
    <div>
      <svg className="cx-chart" viewBox={`0 0 640 ${H}`} role="img" aria-labelledby={id}>
        <title id={id}>{title}: {bars.map((b) => `${b.label} ${b.value}${unit}`).join(", ")}</title>
        {bars.map((b, i) => {
          const w = Math.max(b.value > 0 ? 4 : 0, (b.value / top) * 380);
          const y = 4 + i * rowH;
          return (
            <g key={b.label}>
              <text x="0" y={y + 22} fontSize="14">{b.label.length > 26 ? `${b.label.slice(0, 25)}…` : b.label}</text>
              <rect x="190" y={y + 4} width="380" height="24" rx="5" fill="var(--bg-sunken)" stroke="var(--line)" />
              <rect x="190" y={y + 4} width={w} height="24" rx="5" fill={b.color} />
              <text x="578" y={y + 22} fontSize="14" fontWeight="700">{b.value}{unit}</text>
              {b.note ? <text x="198" y={y + 21} fontSize="11.5" style={{ fill: "#fff" }} opacity={w > 120 ? 1 : 0}>{b.note}</text> : null}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

function DataTable({ caption, head, rows }: { caption: string; head: string[]; rows: (string | number)[][] }) {
  return (
    <details style={{ marginTop: "var(--s3)" }}>
      <summary className="cx-btn cx-btn--link" style={{ display: "inline-flex" }}>Show the numbers</summary>
      <div className="cx-tablewrap"><table className="cx-table"><caption className="sr-only">{caption}</caption>
        <thead><tr>{head.map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
        <tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} className={j > 0 ? "num" : undefined}>{c}</td>)}</tr>)}</tbody>
      </table></div>
    </details>
  );
}

export default function InsightsView() {
  const [data, setData] = useState<Loaded[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setBusy(true);
    const r = await fetchRuns(50);
    if (!r.ok) { setError(r.message); setBusy(false); return; }
    const recent = [...r.events].sort((a, b) => b.startedAt - a.startedAt).slice(0, 25);
    const got = await Promise.all(recent.map(async (summary) => {
      const [v, m] = await Promise.all([fetchRun(summary.runId, false), fetchMessages(summary.runId)]);
      if (!v.ok) return null;
      const { ok: _ok, ...view } = v as unknown as { ok: true } & RunView;
      void _ok;
      return { summary, view: view as RunView, messages: m.ok ? m.messages : [] } satisfies Loaded;
    }));
    setData(got.filter((x): x is Loaded => x !== null));
    setError(null);
    setBusy(false);
  }, []);
  useEffect(() => { void load(); }, [load]);

  const views = useMemo(() => (data ?? []).map((d) => d.view), [data]);
  const funnel = useMemo(() => funnelOf(views), [views]);
  const hist = useMemo(() => replyHistogram((data ?? []).map((d) => ({ run: d.view.run, messages: d.messages }))), [data]);
  const draw = useMemo(() => reminderDraw((data ?? []).map((d) => ({ messages: d.messages }))), [data]);
  const diet = useMemo(() => dietaryMix(views), [views]);
  const hours = useMemo(() => replyHours((data ?? []).flatMap((d) => d.messages)), [data]);
  const closed = views.filter((v) => v.run.phase === "CLOSED").length;
  const money = useMoney(closed);
  const totalReplies = hist.reduce((a, b) => a + b, 0);
  const totalDraw = draw.afterInitial + draw.afterReminder1 + draw.afterReminder2 + draw.afterClarify;

  if (error) return <Notice tone="error" role="alert" title="Insights could not be loaded">{error} <button type="button" className="cx-btn cx-btn--ghost cx-btn--sm" onClick={() => void load()}>Try again</button></Notice>;
  if (!data) return <SkeletonCards n={4} label="Counting the house" />;
  if (data.length === 0) {
    return (
      <div className="cx-empty">
        <h2>No season yet</h2>
        <p className="cx-muted" style={{ maxWidth: "52ch", margin: "0 auto var(--s4)" }}>These charts are drawn from real events only. There are none yet, so there is nothing to draw. Upload a roster or run the sample show and come back.</p>
        <div className="cx-row" style={{ justifyContent: "center" }}>
          <Link href="/green-room" className="cx-btn cx-btn--gold">Upload a roster</Link>
          <Link href="/demo" className="cx-btn cx-btn--ghost">Run a sample show</Link>
        </div>
      </div>
    );
  }

  const maxCap = Math.max(...views.map((v) => Math.max(v.run.capacity, v.outcome.totalHeadcount)), 1);
  const pct = (n: number, d: number) => (d > 0 ? ` (${Math.round((n / d) * 100)}%)` : "");
  const histMax = Math.max(...hist, 1);
  const cw = 54;

  return (
    <div>
      <div className="cx-row cx-row--between" style={{ marginBottom: "var(--s4)" }}>
        <p className="cx-muted cx-small" style={{ margin: 0 }} role="status" aria-live="polite">Drawn from the {data.length} most recent {data.length === 1 ? "event" : "events"}: {funnel.invited} guests, {data.reduce((n, d) => n + d.messages.length, 0)} messages.</p>
        <button type="button" className="cx-btn cx-btn--ghost cx-btn--sm" onClick={() => void load()} disabled={busy}><RefreshCw size={16} aria-hidden="true" className={busy ? "cx-spin" : undefined} /> Refresh</button>
      </div>

      <div className="cx-dash">
        <section className="cx-panel" aria-labelledby="ins-funnel">
          <h2 id="ins-funnel" style={{ marginTop: 0, fontSize: "1.5rem" }}>The response funnel</h2>
          <p className="cx-muted cx-small">Of everyone invited across these events, how many answered, said yes, and got a seat.</p>
          <FlowFunnel funnel={funnel} />
          <p className="cx-small cx-muted" style={{ margin: 0 }}>Also: {funnel.declined} declined or unclear, {funnel.waitlisted} waitlisted, {funnel.silent} never answered.</p>
          <DataTable caption="Response funnel" head={["Stage", "Guests"]} rows={[["Invited", funnel.invited], ["Answered", funnel.answered], ["Said yes", funnel.coming], ["Seated", funnel.seated], ["Declined", funnel.declined], ["Waitlisted", funnel.waitlisted], ["Never answered", funnel.silent]]} />
        </section>

        <section className="cx-panel" aria-labelledby="ins-time">
          <h2 id="ins-time" style={{ marginTop: 0, fontSize: "1.5rem" }}>When replies arrive</h2>
          <p className="cx-muted cx-small">Replies by how far through the RSVP window they came in (each column is a tenth of the window). Late replies are left out.</p>
          {totalReplies === 0 ? <NoData what="Replies will appear here once guests answer." /> : (
            <svg className="cx-chart" viewBox="0 0 600 250" role="img" aria-labelledby="ins-time-t">
              <title id="ins-time-t">Replies by tenth of the window: {hist.join(", ")}</title>
              <line className="axis" x1="30" x2="590" y1="200" y2="200" />
              {hist.map((n, i) => {
                const h = (n / histMax) * 150;
                return (
                  <g key={i}>
                    <rect x={36 + i * cw} y={200 - h} width={cw - 8} height={h} rx="4" fill="var(--brass)" />
                    <text x={36 + i * cw + (cw - 8) / 2} y={194 - h} fontSize="13" fontWeight="700" textAnchor="middle">{n || ""}</text>
                    <text x={36 + i * cw + (cw - 8) / 2} y="218" fontSize="11" textAnchor="middle" className="muted">{i * 10}-{(i + 1) * 10}%</text>
                  </g>
                );
              })}
              <text x="310" y="242" fontSize="12" textAnchor="middle" className="muted">Share of the window elapsed</text>
            </svg>
          )}
          <DataTable caption="Replies by tenth of the window" head={["Tenth", "Replies"]} rows={hist.map((n, i) => [`${i * 10}-${(i + 1) * 10}%`, n])} />
        </section>

        <section className="cx-panel" aria-labelledby="ins-remind">
          <h2 id="ins-remind" style={{ marginTop: 0, fontSize: "1.5rem" }}>Which email drew replies</h2>
          <p className="cx-muted cx-small">Each reply is credited to the latest email that guest had received: the first invitation, a reminder, or our one clarifying question.</p>
          {totalDraw === 0 ? <NoData what="Replies will be credited here as they arrive." /> : (
            <HBars title="Replies by the email that drew them" bars={[
              { label: "First invitation", value: draw.afterInitial, color: "var(--brass)" },
              { label: "Reminder 1", value: draw.afterReminder1, color: "var(--waitlist)" },
              { label: "Reminder 2", value: draw.afterReminder2, color: "var(--noreply)" },
              { label: "Clarifying question", value: draw.afterClarify, color: "var(--pending)" },
            ]} />
          )}
          <DataTable caption="Replies by the email that drew them" head={["Email", "Replies"]} rows={[["First invitation", draw.afterInitial], ["Reminder 1", draw.afterReminder1], ["Reminder 2", draw.afterReminder2], ["Clarifying question", draw.afterClarify]]} />
        </section>

        <section className="cx-panel" aria-labelledby="ins-diet">
          <h2 id="ins-diet" style={{ marginTop: 0, fontSize: "1.5rem" }}>Dietary mix</h2>
          <p className="cx-muted cx-small">People with each requirement, over everyone seated across these events.</p>
          {diet.length === 0 ? <NoData what="No seated guest has stated a dietary need." /> : <DietRing diet={diet} />}
          <DataTable caption="Dietary requirements" head={["Requirement", "People"]} rows={diet.map((d) => [d.label, d.count])} />
        </section>

        <section className="cx-panel" aria-labelledby="ins-waffle">
          <h2 id="ins-waffle" style={{ marginTop: 0, fontSize: "1.5rem" }}>The house, as a hundred chairs</h2>
          <p className="cx-muted cx-small">Every chair is one percent of the {funnel.invited} guests invited across these events: seated, waitlisted, declined or unclear, and not yet answered.</p>
          {funnel.invited === 0 ? <NoData what="Nobody has been invited yet." /> : <ChairWaffle funnel={funnel} />}
        </section>
        <section className="cx-panel" aria-labelledby="ins-hours">
          <h2 id="ins-hours" style={{ marginTop: 0, fontSize: "1.5rem" }}>When in the day replies arrive</h2>
          <p className="cx-muted cx-small">Replies by hour of day, Indian time, from the real timestamps on each message. Brighter and longer means more replies that hour.</p>
          {hours.every((n) => n === 0) ? <NoData what="Replies will appear here once guests answer." /> : <HourRing hours={hours} />}
          <DataTable caption="Replies by hour of day (Indian time)" head={["Hour", "Replies"]} rows={hours.map((n, h) => [`${String(h).padStart(2, "0")}:00`, n]).filter((r) => (r[1] as number) > 0)} />
        </section>
      </div>

      <div className="cx-dash cx-dash--tail">
      <section className="cx-panel" aria-labelledby="ins-cap">
        <h2 id="ins-cap" style={{ marginTop: 0, fontSize: "1.5rem" }}>Headcount against capacity, event by event</h2>
        <p className="cx-muted cx-small">The outline is the room; the fill is the headcount. Capacity is never exceeded.</p>
        <svg className="cx-chart" viewBox={`0 0 760 ${views.length * 44 + 8}`} role="img" aria-labelledby="ins-cap-t">
          <title id="ins-cap-t">Headcount against capacity: {views.map((v) => `${v.run.eventId} ${v.outcome.totalHeadcount} of ${v.run.capacity}`).join(", ")}</title>
          {views.map((v, i) => {
            const y = 4 + i * 44;
            const full = v.outcome.totalHeadcount >= v.run.capacity;
            return (
              <g key={v.run.runId}>
                <text x="0" y={y + 24} fontSize="13">{`${v.run.eventId} ${safeName(v.run.eventName)}`.slice(0, 34)}</text>
                <rect x="230" y={y + 6} width={(v.run.capacity / maxCap) * 420} height="26" rx="5" fill="none" stroke="var(--line-strong)" strokeWidth="1.5" strokeDasharray="4 3" />
                <rect x="230" y={y + 6} width={Math.max(2, (v.outcome.totalHeadcount / maxCap) * 420)} height="26" rx="5" fill={full ? "var(--waitlist)" : "var(--attending)"} />
                <text x="660" y={y + 24} fontSize="13" fontWeight="700">{v.outcome.totalHeadcount} / {v.run.capacity}{full ? " full" : ""}</text>
              </g>
            );
          })}
        </svg>
        <DataTable caption="Headcount against capacity" head={["Event", "Headcount", "Capacity", "Phase"]} rows={views.map((v) => [`${v.run.eventId} ${safeName(v.run.eventName)}`, v.outcome.totalHeadcount, v.run.capacity, v.run.phase])} />
      </section>

      <section className="cx-card" aria-labelledby="ins-money">
        <p className="cx-eyebrow" style={{ color: "#7d5d14" }}>An estimate, not a promise</p>
        <h2 id="ins-money" style={{ marginTop: 0, color: "#3a0a17" }}>Money saved</h2>
        {closed === 0 ? (
          <p>No data yet. This estimate is only worked out for events that have closed and delivered a final headcount. None has closed yet.</p>
        ) : (
          <>
            <p style={{ fontFamily: "var(--font-display)", fontSize: "2.4rem", margin: "0 0 var(--s2)", color: "#5b1124", fontWeight: 700 }}>{rupees(money.low)} to {rupees(money.high)}</p>
            <p className="cx-muted">Roughly what the same {closed} closed {closed === 1 ? "event" : "events"} would have cost in wrong headcounts by hand.</p>
          </>
        )}
        <h3>The working</h3>
        <ol style={{ paddingLeft: "1.3em" }}>
          <li>The brief says a hand-counted headcount is wrong about <strong>1 time in {WRONG_ONE_IN}</strong>.</li>
          <li>The brief puts each wrong headcount at <strong>{rupees(COST_LOW)} to {rupees(COST_HIGH)}</strong>.</li>
          <li>Closed events counted here: <strong>{closed}</strong>. Expected wrong headcounts: {closed} / {WRONG_ONE_IN} = <strong>{money.expectedWrong.toFixed(2)}</strong>.</li>
          <li>Low end: {money.expectedWrong.toFixed(2)} x {rupees(COST_LOW)} = <strong>{rupees(money.low)}</strong>. High end: {money.expectedWrong.toFixed(2)} x {rupees(COST_HIGH)} = <strong>{rupees(money.high)}</strong>.</li>
        </ol>
        <p className="cx-small cx-muted">This is an estimate built on the brief's own averages, not a measurement. It does not claim that every headcount here would have been wrong, only what the average would predict. Sample shows count too, so treat this as an illustration.</p>
      </section>
      </div>
    </div>
  );
}

function useMoney(closed: number) {
  return useMemo(() => moneySaved(closed), [closed]);
}

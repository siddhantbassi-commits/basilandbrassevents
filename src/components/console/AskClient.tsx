"use client";
import "./console.css";
import { useId, useRef, useState } from "react";
import { Eye, MessageCircleQuestion, Moon, Send } from "lucide-react";
import { Notice, Spinner } from "./ui";

interface Evidence { tool: string; label: string; head: string[]; rows: string[][]; note?: string }
interface Turn { id: number; q: string; state: "waiting" | "done" | "resting" | "error"; answer?: string; evidence?: Evidence[]; message?: string; model?: string }

const SUGGESTIONS = ["Who is still silent?", "How many vegans are coming?", "Which VIPs have not replied?", "Who is on the waitlist, and why?", "How full is the newest event?", "Why is Rohan waitlisted?"];

export default function AskClient() {
  const uid = useId();
  const [q, setQ] = useState("");
  const [turns, setTurns] = useState<Turn[]>([]);
  const [remaining, setRemaining] = useState<number | null>(null);
  const next = useRef(1);
  const busy = turns.some((t) => t.state === "waiting");

  const submit = async (text: string) => {
    const question = text.trim();
    if (question.length < 3 || busy) return;
    const id = next.current++;
    setTurns((t) => [{ id, q: question, state: "waiting" }, ...t]);
    setQ("");
    const patch = (p: Partial<Turn>) => setTurns((all) => all.map((t) => (t.id === id ? { ...t, ...p } : t)));
    try {
      const res = await fetch("/api/ask", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ question }) });
      const j = (await res.json().catch(() => ({}))) as { ok?: boolean; resting?: boolean; message?: string; answer?: string; evidence?: Evidence[]; model?: string; remaining?: number };
      if (typeof j.remaining === "number") setRemaining(j.remaining);
      if (!res.ok || j.ok === false) patch({ state: "error", message: j.message ?? "That did not work. Try again in a moment." });
      else if (j.resting) patch({ state: "resting", message: j.message ?? "Ask is resting. The Stage and Guests tabs have everything." });
      else patch({ state: "done", answer: j.answer, evidence: j.evidence ?? [], model: j.model });
    } catch {
      patch({ state: "error", message: "Could not reach the server. Check your connection and try again." });
    }
  };

  return (
    <div>
      <Notice tone="info" title="Read-only, by design.">
        <p>Ask can look at your events, guests and mail to answer. It cannot change anything: no closing, cancelling, counting anyone in or sending. Its evidence is shown beside every answer so you can check it. Twenty questions an hour.</p>
      </Notice>
      <form onSubmit={(e) => { e.preventDefault(); void submit(q); }} style={{ marginTop: "var(--s4)" }}>
        <div className="cx-field" style={{ marginBottom: "var(--s3)" }}>
          <label htmlFor={`${uid}-q`}>Your question</label>
          <textarea id={`${uid}-q`} name="question" className="cx-textarea" style={{ minHeight: 84 }} maxLength={500} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Who is still silent?" onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void submit(q); } }} />
          <p className="cx-help">Press Ctrl or Cmd with Enter to send.</p>
        </div>
        <div className="cx-row" style={{ marginBottom: "var(--s3)" }}>
          <button type="submit" className="cx-btn cx-btn--gold" disabled={busy || q.trim().length < 3}><Send size={18} aria-hidden="true" /> {busy ? "Looking..." : "Ask"}</button>
          {remaining !== null ? <span className="cx-small cx-muted">{remaining} {remaining === 1 ? "question" : "questions"} left this hour</span> : null}
        </div>
        <div className="cx-row" role="group" aria-label="Suggested questions">
          {SUGGESTIONS.map((s) => <button key={s} type="button" className="cx-btn cx-btn--ghost cx-btn--sm" onClick={() => void submit(s)} disabled={busy}>{s}</button>)}
        </div>
      </form>

      <div aria-live="polite" style={{ marginTop: "var(--s5)" }}>
        {turns.map((t) => (
          <article key={t.id} className="cx-panel cc-enter" style={{ marginBottom: "var(--s4)" }} aria-label={`Question: ${t.q}`}>
            <p className="cx-label" style={{ margin: "0 0 var(--s2)" }}><MessageCircleQuestion size={14} aria-hidden="true" style={{ verticalAlign: "-2px" }} /> You asked</p>
            <p style={{ margin: "0 0 var(--s4)", fontWeight: 600, overflowWrap: "anywhere" }}>{t.q}</p>
            {t.state === "waiting" ? <Spinner label="Looking through your events" /> : null}
            {t.state === "error" ? <Notice tone="error" role="alert">{t.message}</Notice> : null}
            {t.state === "resting" ? <Notice tone="warn" title="Ask is resting"><p>{t.message}</p></Notice> : null}
            {t.state === "done" ? (
              <div className="cx-split cc-swap">
                <div>
                  <p className="cx-label" style={{ margin: "0 0 var(--s2)" }}>Answer</p>
                  <p style={{ margin: 0, whiteSpace: "pre-wrap", fontSize: "1.05rem" }}>{t.answer}</p>
                  {t.model ? <p className="cx-small cx-muted" style={{ marginTop: "var(--s3)" }}>Answered by {t.model} from the records on the right.</p> : null}
                </div>
                <div>
                  <p className="cx-label" style={{ margin: "0 0 var(--s2)" }}><Eye size={14} aria-hidden="true" style={{ verticalAlign: "-2px" }} /> Evidence it looked at</p>
                  {t.evidence && t.evidence.length > 0 ? t.evidence.map((e, i) => (
                    <details key={i} className="cx-mailitem" style={{ marginBottom: "var(--s2)" }} open={i === 0}>
                      <summary><span className="cx-mailitem__subject" style={{ fontSize: "0.92rem" }}>{e.label}</span><span className="cx-small cx-muted">{e.rows.length} rows{e.note ? `. ${e.note}` : ""}</span></summary>
                      {e.rows.length > 0 ? (
                        <div className="cx-tablewrap" style={{ border: 0, borderRadius: 0, maxHeight: 260, overflow: "auto" }}>
                          <table className="cx-table" style={{ fontSize: "0.8rem" }}>
                            <thead><tr>{e.head.map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
                            <tbody>{e.rows.map((r, ri) => <tr key={ri}>{r.map((c, ci) => <td key={ci}>{c}</td>)}</tr>)}</tbody>
                          </table>
                        </div>
                      ) : null}
                    </details>
                  )) : <p className="cx-muted cx-small">It answered without looking anything up.</p>}
                </div>
              </div>
            ) : null}
          </article>
        ))}
        {turns.length === 0 ? <div className="cx-empty cc-fade"><Moon size={28} aria-hidden="true" style={{ color: "var(--brass-bright)" }} /><p className="cx-muted" style={{ margin: "var(--s3) auto 0", maxWidth: "46ch" }}>Nothing asked yet. Try one of the suggestions above.</p></div> : null}
      </div>
    </div>
  );
}

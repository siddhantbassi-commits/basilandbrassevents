"use client";
import "./console.css";
import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, MinusCircle, RefreshCw, XCircle } from "lucide-react";
import { Spinner } from "./ui";
import { TrustSealDiagram } from "@/components/diagrams";

interface Health { ok?: boolean; degraded?: boolean; db?: boolean; ai?: boolean; mail?: { mode?: string; smtp?: boolean; imap?: boolean }; commit?: string | null; time?: string; problems?: string[] }
interface Probe { id: string; title: string; expect: string; got: string; pass: boolean | null }

const FAKE_RUN = "00000000-0000-4000-8000-000000000000";

async function status(url: string, init?: RequestInit): Promise<number> {
  try { return (await fetch(url, { cache: "no-store", ...init })).status; } catch { return 0; }
}

export default function TrustChecks() {
  const [health, setHealth] = useState<Health | null>(null);
  const [healthErr, setHealthErr] = useState(false);
  const [probes, setProbes] = useState<Probe[] | null>(null);
  const [at, setAt] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const run = useCallback(async () => {
    setBusy(true);
    setHealthErr(false);
    try {
      const res = await fetch("/api/health", { cache: "no-store" });
      setHealth((await res.json()) as Health);
    } catch {
      setHealth(null);
      setHealthErr(true);
    }
    const [a, b, c, d] = await Promise.all([
      status(`/api/events/${FAKE_RUN}`),
      status("/api/events/..%2F..%2Fetc%2Fpasswd"),
      status("/api/validate", { method: "POST", headers: { "content-type": "text/plain" }, body: "this is not a spreadsheet" }),
      status(`/api/events/${FAKE_RUN}/replies`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ guest_id: "G001", body: "probe" }) }),
    ]);
    setProbes([
      { id: "p1", title: "Asking for an event that does not exist", expect: "404 Not Found", got: String(a || "no answer"), pass: a === 404 },
      { id: "p2", title: "A path trick in place of an event id", expect: "404 Not Found", got: String(b || "no answer"), pass: b === 404 },
      { id: "p3", title: "Uploading something that is not a spreadsheet", expect: "A 4xx refusal (nothing is sent)", got: String(c || "no answer"), pass: c >= 400 && c < 500 },
      { id: "p4", title: "A reply to an event that does not exist", expect: "404 Not Found, nothing stored", got: String(d || "no answer"), pass: d === 404 },
    ]);
    setAt(new Date().toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", second: "2-digit" }));
    setBusy(false);
  }, []);
  useEffect(() => { void run(); }, [run]);

  const rows: { label: string; state: "ok" | "off" | "bad"; text: string }[] = health ? [
    { label: "Service", state: health.ok ? "ok" : "bad", text: health.ok ? "Up and reporting" : health.degraded ? "Running, but cannot report fully" : "Reporting a problem" },
    { label: "Database", state: health.db ? "ok" : "bad", text: health.db ? "Reachable" : "Not reachable right now" },
    { label: "Gemini (reads replies)", state: health.ai ? "ok" : "off", text: health.ai ? "Configured. If it is slow or down, the rules list reads replies instead." : "Not configured: the rules list reads every reply" },
    { label: "Mail mode", state: "ok", text: health.mail?.mode === "sandbox" ? "Sandbox: nothing leaves the building" : health.mail?.mode === "live" ? "Live" : "Unknown" },
    { label: "Sending mail (SMTP)", state: health.mail?.smtp ? "ok" : "off", text: health.mail?.smtp ? "Configured" : "Not configured (sandbox runs do not need it)" },
    { label: "Receiving mail (IMAP)", state: health.mail?.imap ? "ok" : "off", text: health.mail?.imap ? "Configured" : "Not configured (replies still arrive through the reply API)" },
    { label: "Build", state: "ok", text: health.commit ? `Commit ${health.commit.slice(0, 7)}` : "No commit id reported (a local run)" },
  ] : [];

  const Icon = ({ s }: { s: "ok" | "off" | "bad" | boolean | null }) =>
    s === "ok" || s === true ? <CheckCircle2 size={18} aria-label="Passed" style={{ color: "var(--attending)" }} /> : s === "off" || s === null ? <MinusCircle size={18} aria-label="Not set up" style={{ color: "var(--waitlist)" }} /> : <XCircle size={18} aria-label="Failed" style={{ color: "var(--danger)" }} />;

  return (
    <div>
      <div style={{ marginBottom: "var(--s4)" }}><TrustSealDiagram probes={probes ? probes.map((p) => ({ id: p.id, title: p.title, pass: p.pass })) : null} /></div>
      <div className="cx-row cx-row--between" style={{ marginBottom: "var(--s3)" }}>
        <p className="cx-muted cx-small" style={{ margin: 0 }} role="status" aria-live="polite">{busy ? "Checking live..." : at ? `These results were fetched from this very server at ${at}, just now.` : ""}</p>
        <button type="button" className="cx-btn cx-btn--ghost cx-btn--sm" onClick={() => void run()} disabled={busy}><RefreshCw size={16} aria-hidden="true" className={busy ? "cx-spin" : undefined} /> Run the checks again</button>
      </div>
      <div className="cx-grid cx-grid--2">
        <section className="cx-panel" aria-labelledby="tr-health">
          <h3 id="tr-health" style={{ marginTop: 0 }}>Health, live</h3>
          {!health && !healthErr ? <Spinner label="Asking /api/health" /> : null}
          {healthErr ? <p role="alert"><XCircle size={16} aria-hidden="true" style={{ color: "var(--danger)", verticalAlign: "-3px" }} /> /api/health did not answer. That is shown as it is.</p> : null}
          {health?.problems?.length ? <p role="alert" className="cx-small">{health.problems.join(" ")}</p> : null}
          <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
            {rows.map((r) => (
              <li key={r.label} className="cc-swap" style={{ display: "flex", gap: 10, padding: "8px 0", borderBottom: "1px solid var(--line)" }}>
                <Icon s={r.state} /><span><strong>{r.label}.</strong> <span className="cx-muted">{r.text}</span></span>
              </li>
            ))}
          </ul>
        </section>
        <section className="cx-panel" aria-labelledby="tr-probes">
          <h3 id="tr-probes" style={{ marginTop: 0 }}>Strangers and junk, live</h3>
          <p className="cx-muted cx-small" style={{ marginTop: 0 }}>Four harmless requests this page makes right now. None of them changes anything.</p>
          {!probes ? <Spinner label="Probing" /> : (
            <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
              {probes.map((p) => (
                <li key={p.id} className="cc-swap" style={{ display: "flex", gap: 10, padding: "8px 0", borderBottom: "1px solid var(--line)" }}>
                  <Icon s={p.pass} />
                  <span><strong>{p.title}.</strong><br /><span className="cx-muted cx-small">Expected {p.expect}. Got <span className="cx-mono">{p.got}</span>. {p.pass ? "Passed." : "Did not behave as expected."}</span></span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}

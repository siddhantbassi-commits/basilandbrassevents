"use client";
import "./console.css";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { FlaskConical, Play } from "lucide-react";
import { fetchRun, uploadRoster } from "@/lib/client/api";
import { DEMO_CLOCK_SPEED, DEMO_EVENT } from "@/lib/demo/roster";
import { SCRIPT } from "@/lib/demo/script";
import { startDemoShow } from "@/lib/demo/driver";
import { Notice, Spinner } from "./ui";
import { Reveal, Stagger } from "@/components/motion/Reveal";

type Stage = "idle" | "roster" | "upload" | "start" | "error";

export default function DemoShow() {
  const router = useRouter();
  const [stage, setStage] = useState<Stage>("idle");
  const [error, setError] = useState<string | null>(null);
  const busy = stage === "roster" || stage === "upload" || stage === "start";

  const run = async () => {
    setError(null);
    try {
      setStage("roster");
      const res = await fetch("/api/demo", { cache: "no-store" });
      if (!res.ok) throw new Error("The sample roster could not be built.");
      const file = new File([await res.blob()], "sample-show-roster.xlsx", { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
      setStage("upload");
      const up = await uploadRoster(file, { mailMode: "sandbox", clockSpeed: DEMO_CLOCK_SPEED });
      if (!up.ok) throw new Error(up.status === 429 ? "Too many uploads from this connection just now. Wait a little and try again." : up.message);
      setStage("start");
      const v = await fetchRun(up.runId, false);
      if (!v.ok) throw new Error(v.message);
      startDemoShow({ runId: up.runId, startedAt: v.run.startedAt, clockSpeed: v.run.clockSpeed || DEMO_CLOCK_SPEED, virtualNow: v.now });
      router.push(`/events/${encodeURIComponent(up.runId)}`);
    } catch (e) {
      setStage("error");
      setError(e instanceof Error ? e.message : "Something went wrong. Try again.");
    }
  };

  return (
    <div>
      <Notice tone="info" title="This is a demonstration, with sandbox mail.">
        <p>Forty invented guests on example.com addresses. Every email is stored in the Mail Room and none leaves the system. The guests&apos; replies are scripted and sent from this browser, so keep the tab open for the {DEMO_EVENT.rsvp_window_minutes} seconds it takes.</p>
      </Notice>
      <div className="cx-panel" style={{ marginTop: "var(--s4)" }}>
        <div className="cx-row" style={{ alignItems: "center" }}>
          <button type="button" id="demo-run" className="cx-btn cx-btn--gold" onClick={() => void run()} disabled={busy} style={{ minHeight: 52, fontSize: "1.05rem" }}>
            <Play size={20} aria-hidden="true" /> Run a sample show
          </button>
          {busy ? <Spinner label={stage === "roster" ? "Building the roster..." : stage === "upload" ? "Sending the invitations (to the sandbox)..." : "Raising the curtain..."} /> : null}
        </div>
        <div aria-live="polite" style={{ marginTop: "var(--s3)" }}>{error ? <Notice tone="error" role="alert">{error}</Notice> : null}</div>
      </div>

      <Reveal><h2>What will happen</h2></Reveal>
      <Stagger as="ol" className="cx-prose" style={{ paddingLeft: "1.3em" }}>
        <li>A roster of 40 guests (5 of them VIPs) for a room of {DEMO_EVENT.venue_capacity} seats is built and uploaded as a <strong>sandbox</strong> run on a fast clock: one real second is one minute of event time ({DEMO_CLOCK_SPEED}x).</li>
        <li>You are taken to the event page to watch the Stage fill. Reminders fall due at 15 and 30 event-minutes, and the window closes at 45.</li>
        <li>{SCRIPT.length} scripted replies arrive: yeses, plus-ones, a maybe that is cleared up, an opt-out, an out-of-office, mixed dietary needs, a VIP who never answers, and more yeses than seats.</li>
        <li>At the close, the final headcount lands: the curtain call. Everything is real software doing real work; only the guests are pretend.</li>
      </Stagger>

      <details style={{ marginTop: "var(--s4)" }}>
        <summary className="cx-btn cx-btn--link" style={{ display: "inline-flex" }}><FlaskConical size={16} aria-hidden="true" /> Read the script</summary>
        <div className="cx-tablewrap" style={{ marginTop: "var(--s2)" }}>
          <table className="cx-table">
            <caption className="sr-only">The scripted guest replies</caption>
            <thead><tr><th scope="col" className="num">Event min</th><th scope="col">Guest</th><th scope="col">Writes</th><th scope="col">Shows</th></tr></thead>
            <tbody>{SCRIPT.map((r, i) => <tr key={i}><td className="num">{r.min}</td><td className="cx-mono">{r.guestId}</td><td>{r.body}</td><td className="cx-muted">{r.shows}</td></tr>)}</tbody>
          </table>
        </div>
      </details>
    </div>
  );
}

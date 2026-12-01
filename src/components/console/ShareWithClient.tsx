"use client";
import "./console.css";
import { useId, useState } from "react";
import { ExternalLink, Link2 } from "lucide-react";
import { shareEvent } from "@/lib/client/api";
import CopyButton from "./CopyButton";
import { Notice } from "./ui";

/** "Share with your client": makes a read-only, redacted live link. It sends no email and changes nothing about the event. */
export default function ShareWithClient({ runId, disabled }: { runId: string; disabled?: boolean }) {
  const uid = useId();
  const [url, setUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const make = async () => {
    setBusy(true);
    setError(null);
    const r = await shareEvent(runId);
    setBusy(false);
    if (r.ok) setUrl(r.url);
    else setError(r.message);
  };

  return (
    <div className="cx-panel" style={{ marginTop: "var(--s4)" }} id="share-with-client">
      <h3 style={{ marginTop: 0 }}><Link2 size={20} aria-hidden="true" style={{ verticalAlign: "-3px" }} /> Share with your client</h3>
      <p className="cx-muted" style={{ marginTop: 0 }}>A live, read-only link where your client can watch the stage fill. Shows first names and seat status only. No emails, no messages.</p>
      {url ? (
        <div className="cx-stack">
          <div className="cx-field" style={{ margin: 0 }}>
            <label htmlFor={`${uid}-url`}>Client link</label>
            <input id={`${uid}-url`} className="cx-input cx-mono" type="text" readOnly value={url} onFocus={(e) => e.currentTarget.select()} />
          </div>
          <div className="cx-row">
            <CopyButton text={url} label="Copy link" />
            <a className="cx-btn cx-btn--ghost cx-btn--sm" href={url} target="_blank" rel="noopener noreferrer"><ExternalLink size={16} aria-hidden="true" /> Open client view</a>
          </div>
        </div>
      ) : (
        <button type="button" className="cx-btn cx-btn--gold" onClick={() => void make()} disabled={busy || disabled}>
          <Link2 size={18} aria-hidden="true" /> {busy ? "Making the link..." : "Create client link"}
        </button>
      )}
      {error ? <div style={{ marginTop: "var(--s3)" }}><Notice tone="error" role="alert">{error}</Notice></div> : null}
    </div>
  );
}

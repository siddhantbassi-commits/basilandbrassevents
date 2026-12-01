"use client";
import "./console.css";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ExternalLink, Play } from "lucide-react";
import CopyButton from "./CopyButton";
import { Chip, Notice, Spinner } from "./ui";
import { SkeletonRows } from "@/components/motion/Skeleton";
import { Reveal } from "@/components/motion/Reveal";

interface Param { name: string; in: string; required?: boolean; description?: string; schema?: { type?: string; enum?: string[] }; example?: unknown }
interface Op {
  operationId?: string; summary?: string; description?: string; tags?: string[]; parameters?: Param[];
  requestBody?: { description?: string; content?: Record<string, { example?: unknown }> };
  responses?: Record<string, { description?: string }>;
  security?: unknown[];
}
interface Doc { info: { title: string; version: string; description?: string }; paths: Record<string, Record<string, Op>>; tags?: { name: string; description?: string }[] }

const METHODS = ["get", "post", "put", "patch", "delete"];

const JSON_BODIES: Record<string, string> = {
  "/api/events/{id}/replies": '{"guest_id":"G001","body":"Yes, count me in, plus one. I am vegetarian."}',
  "/api/events/{id}/override": '{"guest_id":"G004","seats":2,"reason":"Confirmed by phone"}',
};

export function curlFor(base: string, method: string, path: string, op: Op): string {
  const p = path.replace("{id}", "$RUN_ID");
  const q: string[] = [];
  if (method === "post" && /^\/api\/(events|upload|rosters)$/.test(path)) q.push("mail_mode=sandbox");
  if (method === "get" && path === "/api/events") q.push("limit=20");
  if (method === "get" && path === "/api/events/{id}/messages") q.push("direction=OUT");
  const url = `"${base}${p}${q.length ? `?${q.join("&")}` : ""}"`;
  const lines = [`curl -sS${method === "get" ? "" : ` -X ${method.toUpperCase()}`} ${url}`];
  if (op.security) lines.push('  -H "x-cron-secret: $CRON_SECRET"');
  if (op.requestBody) {
    const json = JSON_BODIES[path];
    if (json) {
      lines.push('  -H "Content-Type: application/json"', `  -d '${json}'`);
    } else if (op.requestBody.content?.["multipart/form-data"]) {
      lines.push('  -F "file=@roster.xlsx"');
    }
  }
  return lines.join(" \\\n");
}

function Try({ path }: { path: string }) {
  const [out, setOut] = useState<{ status: number; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      const url = path === "/api/events" ? "/api/events?limit=5&tick=0" : path;
      const res = await fetch(url, { cache: "no-store" });
      const text = await res.text();
      let pretty = text;
      try { pretty = JSON.stringify(JSON.parse(text), null, 2); } catch { /* not JSON */ }
      setOut({ status: res.status, text: pretty.length > 2400 ? `${pretty.slice(0, 2400)}\n... (shortened)` : pretty });
    } catch {
      setOut({ status: 0, text: "Could not reach the server." });
    }
    setBusy(false);
  };
  return (
    <div style={{ marginTop: "var(--s3)" }}>
      <button type="button" className="cx-btn cx-btn--gold cx-btn--sm" onClick={() => void run()} disabled={busy}><Play size={16} aria-hidden="true" /> {busy ? "Sending..." : "Try it now"}</button>
      {out ? (
        <div className="cc-swap" style={{ marginTop: "var(--s2)" }} aria-live="polite">
          <p className="cx-small" style={{ margin: "0 0 4px" }}>Response <strong>{out.status || "no answer"}</strong></p>
          <pre className="cx-code" style={{ maxHeight: 280 }}>{out.text}</pre>
        </div>
      ) : null}
    </div>
  );
}

export default function ApiDocs() {
  const [doc, setDoc] = useState<Doc | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [base, setBase] = useState("http://localhost:3000");
  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await fetch("/api/openapi.json", { cache: "no-store" });
      if (!res.ok) throw new Error(`status ${res.status}`);
      setDoc((await res.json()) as Doc);
    } catch {
      setError("The API description could not be loaded.");
    }
  }, []);
  useEffect(() => { setBase(window.location.origin); void load(); }, [load]);

  const groups = useMemo(() => {
    if (!doc) return [];
    const map = new Map<string, { method: string; path: string; op: Op }[]>();
    for (const [path, ops] of Object.entries(doc.paths)) {
      for (const m of METHODS) {
        const op = ops[m];
        if (!op) continue;
        const tag = op.tags?.[0] ?? "Other";
        map.set(tag, [...(map.get(tag) ?? []), { method: m, path, op }]);
      }
    }
    return [...map.entries()];
  }, [doc]);

  return (
    <div>
      <div className="cx-row" style={{ marginBottom: "var(--s4)" }}>
        <a className="cx-btn cx-btn--ghost cx-btn--sm" href="/api/openapi.json" target="_blank" rel="noopener noreferrer"><ExternalLink size={16} aria-hidden="true" /> Raw openapi.json</a>
        <CopyButton text={`export BASE=${base}`} label="Copy: export BASE" />
      </div>
      {error ? <Notice tone="error" role="alert" title={error}><button type="button" className="cx-btn cx-btn--ghost cx-btn--sm" onClick={() => void load()}>Try again</button></Notice> : null}
      {!doc && !error ? <SkeletonRows n={4} label="Reading the API description" /> : null}
      {doc ? (
        <>
          <div className="cx-panel cx-prose cc-swap">
            <h2 style={{ marginTop: 0 }}>{doc.info.title} <span className="cx-muted cx-small cx-mono">v{doc.info.version}</span></h2>
            <p className="cx-muted">{doc.info.description}</p>
            <p>Set these once in your terminal. <span className="cx-mono">RUN_ID</span> comes from the upload response (an event id such as EV-01 also works and means the newest run of that event).</p>
            <pre className="cx-code">{`export BASE=${base}\nexport RUN_ID=<the runId from the upload response>`}</pre>
          </div>
          {groups.map(([tag, ops]) => (
            <Reveal as="section" key={tag} aria-labelledby={`tag-${tag}`}>
              <h2 id={`tag-${tag}`}>{tag}</h2>
              <div className="cx-mail cx-mail--cols">
                {ops.map(({ method, path, op }) => (
                  <details key={`${method} ${path}`} className="cx-mailitem">
                    <summary>
                      <span className="cx-row" style={{ gap: 10 }}>
                        <Chip tone={method === "get" ? "attending" : "brass"}>{method.toUpperCase()}</Chip>
                        <code className="cx-mono" style={{ overflowWrap: "anywhere" }}>{path}</code>
                      </span>
                      <span className="cx-muted">{op.summary}</span>
                    </summary>
                    <div style={{ padding: "var(--s4)", borderTop: "1px dashed var(--line)" }} className="cx-prose">
                      {op.description ? <p style={{ marginTop: 0 }}>{op.description}</p> : null}
                      {op.parameters && op.parameters.length > 0 ? (
                        <div className="cx-tablewrap"><table className="cx-table">
                          <thead><tr><th scope="col">Parameter</th><th scope="col">In</th><th scope="col">Meaning</th></tr></thead>
                          <tbody>{op.parameters.map((p) => <tr key={p.name}><td className="cx-mono">{p.name}{p.required ? " *" : ""}</td><td>{p.in}</td><td>{p.description}{p.schema?.enum ? ` One of: ${p.schema.enum.join(", ")}.` : ""}</td></tr>)}</tbody>
                        </table></div>
                      ) : null}
                      {op.requestBody ? <p><strong>Body:</strong> {Object.keys(op.requestBody.content ?? {}).join(", ")}. {op.requestBody.description}</p> : null}
                      <p className="cx-label" style={{ margin: "var(--s3) 0 var(--s2)" }}>Copy-paste</p>
                      <pre className="cx-code">{curlFor(base, method, path, op)}</pre>
                      <div className="cx-row" style={{ marginTop: "var(--s2)" }}><CopyButton text={curlFor(base, method, path, op)} label="Copy curl" /></div>
                      {op.responses ? (
                        <>
                          <p className="cx-label" style={{ margin: "var(--s4) 0 var(--s2)" }}>Responses</p>
                          <ul className="cx-small" style={{ margin: 0 }}>{Object.entries(op.responses).map(([code, r]) => <li key={code}><strong>{code}</strong> {r.description}</li>)}</ul>
                        </>
                      ) : null}
                      {method === "get" && !path.includes("{") && !op.security ? <Try path={path} /> : null}
                    </div>
                  </details>
                ))}
              </div>
            </Reveal>
          ))}
        </>
      ) : null}
    </div>
  );
}

"use client";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { CircleCheck, CircleHelp, CircleX, Minus, Plus, WifiOff } from "lucide-react";
import { DIETARY_LABELS } from "@/lib/dietary";
import { MAX_EXTRA_SEATS } from "@/lib/types";
import type { RsvpAnswer } from "@/lib/rsvp/core";
import { DietIcon } from "@/components/stage/DietIcon";
import { DIET_TEXT, confirmationFor } from "./copy";
import RsvpNotice, { type NoticeKind } from "./RsvpNotice";

type Coming = "yes" | "no" | "unsure";
type View = "form" | "done" | { notice: NoticeKind; message?: string };

interface Props {
  token: string;
  /** Close time already formatted in IST. */
  closesAtLabel: string;
  /** What we already know (by form or by email). */
  initial?: RsvpAnswer;
}

const OTHER_MAX = 120;
const FORM_LABELS = DIETARY_LABELS.filter((l) => l !== "other");

interface Fields {
  coming: Coming | null;
  extra: number;
  diet: Record<string, number>;
  other: string;
  stop: boolean;
}

function fieldsFrom(a: RsvpAnswer | undefined): Fields {
  const diet: Record<string, number> = {};
  let other = "";
  for (const d of a?.dietary ?? []) {
    if (d.label === "other") other = (d.note ?? "").slice(0, OTHER_MAX);
    else if ((FORM_LABELS as readonly string[]).includes(d.label)) diet[d.label] = Math.max(1, d.count);
  }
  return { coming: a?.coming ?? null, extra: Math.min(Math.max(a?.extraSeats ?? 0, 0), MAX_EXTRA_SEATS), diet, other, stop: a?.optedOut === true };
}

const CHOICES: { value: Coming; title: string; sub: string; Icon: typeof CircleCheck }[] = [
  { value: "yes", title: "Yes, I will be there", sub: "Count me in", Icon: CircleCheck },
  { value: "no", title: "No, I cannot make it", sub: "Thank you for letting us know", Icon: CircleX },
  { value: "unsure", title: "Not sure yet", sub: "We may send one short email to check in", Icon: CircleHelp },
];

export default function RsvpForm({ token, closesAtLabel, initial }: Props) {
  const uid = useId();
  const [f, setF] = useState<Fields>(() => fieldsFrom(initial));
  const [view, setView] = useState<View>("form");
  const [saved, setSaved] = useState<RsvpAnswer | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const legendRef = useRef<HTMLLegendElement>(null);
  const errorRef = useRef<HTMLDivElement>(null);
  const known = initial?.coming != null;

  useEffect(() => {
    const sync = () => setOffline(typeof navigator !== "undefined" && navigator.onLine === false);
    sync();
    window.addEventListener("online", sync);
    window.addEventListener("offline", sync);
    return () => {
      window.removeEventListener("online", sync);
      window.removeEventListener("offline", sync);
    };
  }, []);

  const set = useCallback(<K extends keyof Fields>(k: K, v: Fields[K]) => setF((p) => ({ ...p, [k]: v })), []);
  const party = f.extra + 1;

  const toggleDiet = (label: string) =>
    setF((p) => {
      const diet = { ...p.diet };
      if (diet[label] !== undefined) delete diet[label];
      else diet[label] = 1;
      return { ...p, diet };
    });

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setError(null);
    const coming: Coming | null = f.coming ?? (f.stop ? "no" : null);
    if (!coming) {
      setError("Please choose one of the three answers above.");
      requestAnimationFrame(() => errorRef.current?.focus());
      return;
    }
    const yes = coming === "yes" && !f.stop;
    const labels = yes ? Object.keys(f.diet) : [];
    const body = {
      coming,
      extraSeats: yes ? f.extra : 0,
      dietary: labels,
      dietaryCounts: Object.fromEntries(labels.map((l) => [l, Math.min(f.diet[l] ?? 1, party)])),
      ...(yes && f.other.trim() ? { other: f.other.trim() } : {}),
      ...(f.stop ? { stop: true } : {}),
    };
    setBusy(true);
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 20_000);
    try {
      const res = await fetch(`/api/rsvp/${encodeURIComponent(token)}`, {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), cache: "no-store", signal: ctl.signal,
      });
      let data: { ok?: boolean; answer?: RsvpAnswer; message?: string; state?: string; lateMessage?: string } = {};
      try {
        data = (await res.json()) as typeof data;
      } catch {
        data = {};
      }
      if (res.ok && data.ok && data.answer) {
        setSaved(data.answer);
        setView("done");
        requestAnimationFrame(() => headingRef.current?.focus());
      } else if (res.status === 410) {
        setView({ notice: data.state === "cancelled" ? "cancelled" : "closed", message: data.lateMessage ?? data.message });
      } else if (res.status === 404) {
        setView({ notice: "invalid" });
      } else if (res.status === 429) {
        setError(data.message ?? "Too many tries. Please wait a moment and send it again.");
      } else if (res.status === 422) {
        setError(data.message ?? "Something in your answer was not understood. Please check it and try again.");
      } else if (res.status === 503 && data.state === "unavailable") {
        setView({ notice: "unavailable", message: data.message });
      } else {
        setError("Something went wrong on our side, and your answer was not saved. Please try again, or just reply to the email you received.");
      }
    } catch {
      setError(
        typeof navigator !== "undefined" && navigator.onLine === false
          ? "You seem to be offline, so your answer has not been sent. Please reconnect and press send again."
          : "We could not reach the server, so your answer has not been sent. Please try again in a moment.",
      );
    } finally {
      clearTimeout(timer);
      setBusy(false);
    }
    requestAnimationFrame(() => errorRef.current?.focus());
  }

  function change() {
    if (saved) setF(fieldsFrom(saved));
    setError(null);
    setView("form");
    requestAnimationFrame(() => legendRef.current?.focus());
  }

  if (typeof view === "object") return <RsvpNotice kind={view.notice} message={view.message} />;

  if (view === "done" && saved) {
    const c = confirmationFor(saved, closesAtLabel);
    return (
      <section className="rv-panel rv-done" aria-labelledby={`${uid}-done`}>
        <span className="rv-done__icon" aria-hidden="true"><CircleCheck size={34} strokeWidth={1.75} /></span>
        <h2 id={`${uid}-done`} className="rv-h2" tabIndex={-1} ref={headingRef}>{c.heading}</h2>
        <div role="status" aria-live="polite">
          {c.lines.map((l) => <p key={l} className="rv-done__line">{l}</p>)}
        </div>
        <button type="button" className="rv-btn rv-btn--ghost" onClick={change}>Change my answer</button>
      </section>
    );
  }

  const yes = f.coming === "yes" && !f.stop;
  return (
    <form className="rv-panel" onSubmit={submit} noValidate aria-describedby={error ? `${uid}-err` : undefined}>
      {known ? <p className="rv-known" role="note">We already have an answer from you. Change it below if you need to.</p> : null}

      {offline ? (
        <p className="rv-banner" role="status"><WifiOff size={18} aria-hidden="true" /> You seem to be offline. You can fill this in, but it will only send when you are back online.</p>
      ) : null}

      <fieldset className="rv-fieldset">
        <legend className="rv-legend" tabIndex={-1} ref={legendRef}>Will you be there?</legend>
        <div className="rv-choices">
          {CHOICES.map(({ value, title, sub, Icon }) => (
            <label key={value} className="rv-opt rv-opt--choice">
              <input type="radio" name={`${uid}-coming`} value={value} checked={f.coming === value} onChange={() => set("coming", value)} />
              <span className="rv-opt__body">
                <span className="rv-opt__icon" aria-hidden="true"><Icon size={26} strokeWidth={1.75} /></span>
                <span className="rv-opt__text"><strong>{title}</strong><small>{sub}</small></span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      {yes ? (
        <>
          <div className="rv-block">
            <p className="rv-label" id={`${uid}-extra-l`}>Bringing anyone?</p>
            <div className="rv-stepper" role="group" aria-labelledby={`${uid}-extra-l`}>
              <button type="button" className="rv-step" aria-label="Fewer guests" disabled={f.extra <= 0} onClick={() => set("extra", Math.max(0, f.extra - 1))}><Minus size={20} aria-hidden="true" /></button>
              <output className="rv-step__value" aria-live="polite" aria-label={`${f.extra} extra ${f.extra === 1 ? "person" : "people"}`}>{f.extra}</output>
              <button type="button" className="rv-step" aria-label="More guests" disabled={f.extra >= MAX_EXTRA_SEATS} onClick={() => set("extra", Math.min(MAX_EXTRA_SEATS, f.extra + 1))}><Plus size={20} aria-hidden="true" /></button>
            </div>
            <p className="rv-hint">Each extra person takes a seat. Up to {MAX_EXTRA_SEATS}.</p>
          </div>

          <fieldset className="rv-fieldset">
            <legend className="rv-label">Any dietary needs in your party?</legend>
            <p className="rv-hint">Tick whatever applies. Leave all empty if none.</p>
            <div className="rv-diets">
              {FORM_LABELS.map((label) => {
                const meta = DIET_TEXT[label] ?? { name: label };
                const on = f.diet[label] !== undefined;
                return (
                  <div key={label} className={`rv-diet${on ? " is-on" : ""}`}>
                    <label className="rv-opt rv-opt--diet">
                      <input type="checkbox" checked={on} onChange={() => toggleDiet(label)} />
                      <span className="rv-opt__body">
                        <span className="rv-opt__icon" aria-hidden="true"><DietIcon label={label} size={20} /></span>
                        <span className="rv-opt__text">
                          <strong>{meta.name}</strong>
                          {meta.allergy ? <small className="rv-allergy">Allergy: please tell us</small> : null}
                        </span>
                      </span>
                    </label>
                    {on && party > 1 ? (
                      <label className="rv-count">
                        <span>How many of your party?</span>
                        <select value={Math.min(f.diet[label] ?? 1, party)} onChange={(e) => setF((p) => ({ ...p, diet: { ...p.diet, [label]: Number(e.target.value) } }))}>
                          {Array.from({ length: party }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n}</option>)}
                        </select>
                      </label>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </fieldset>

          <div className="rv-block">
            <label className="rv-label" htmlFor={`${uid}-other`}>Anything else the kitchen should know?</label>
            <input
              id={`${uid}-other`} className="rv-input" type="text" inputMode="text" autoComplete="off" maxLength={OTHER_MAX}
              value={f.other} onChange={(e) => set("other", e.target.value)} aria-describedby={`${uid}-other-n`}
            />
            <p className="rv-hint" id={`${uid}-other-n`}>{f.other.length} of {OTHER_MAX} characters</p>
          </div>
        </>
      ) : null}

      <div className="rv-block rv-stop">
        <label className="rv-opt rv-opt--diet">
          <input type="checkbox" checked={f.stop} onChange={(e) => set("stop", e.target.checked)} aria-describedby={f.stop ? `${uid}-stop-n` : undefined} />
          <span className="rv-opt__body">
            <span className="rv-opt__icon" aria-hidden="true"><CircleX size={20} /></span>
            <span className="rv-opt__text"><strong>Please do not contact me again</strong></span>
          </span>
        </label>
        {f.stop ? <p className="rv-hint" id={`${uid}-stop-n`}>We will not email you about this event again, and we will not count you in. If you plan to come, leave this unticked.</p> : null}
      </div>

      <div ref={errorRef} id={`${uid}-err`} tabIndex={-1} role="alert" className={error ? "rv-error" : "sr-only"}>{error ?? ""}</div>

      <button type="submit" className="rv-btn rv-btn--primary" disabled={busy} aria-busy={busy}>{busy ? "Sending..." : "Send my answer"}</button>
      <p className="rv-hint rv-center">You can change your answer until {closesAtLabel}.</p>
    </form>
  );
}

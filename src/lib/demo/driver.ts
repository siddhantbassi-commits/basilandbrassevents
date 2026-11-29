"use client";
/**
 * Plays the sample show's guests from the browser. Replies are timed against the run's own (fast) clock and sent through
 * the ordinary replies API, stamped with their scripted event time. The driver lives at module level, so it keeps going
 * when the visitor is carried to the event page by a client-side navigation. A small status badge (plain DOM) shows
 * progress there, with a real Stop button.
 */
import { SCRIPT, type ScriptedReply } from "./script";

export interface DriverState { sent: number; failed: number; total: number; done: boolean; stopped: boolean }

let timer: ReturnType<typeof setTimeout> | null = null;
let badge: HTMLElement | null = null;
let current: { stopped: boolean } | null = null;
let onStopPaint: (() => void) | null = null;

const BADGE_ID = "demo-show-badge";

function paint(s: DriverState): void {
  if (typeof document === "undefined") return;
  if (!badge || !document.body.contains(badge)) {
    document.getElementById(BADGE_ID)?.remove();
    badge = document.createElement("div");
    badge.id = BADGE_ID;
    badge.setAttribute("role", "status");
    badge.setAttribute("aria-live", "polite");
    badge.style.cssText = "position:fixed;left:12px;bottom:12px;z-index:900;max-width:calc(100vw - 24px);display:flex;gap:10px;align-items:center;flex-wrap:wrap;padding:10px 14px;border-radius:12px;background:var(--bg-raised,#1c0e12);color:var(--text,#f6efe0);border:1px solid var(--brass,#c9a24b);box-shadow:0 10px 30px rgba(0,0,0,.45);font:600 14px var(--font-body,system-ui)";
    document.body.appendChild(badge);
  }
  badge.textContent = "";
  const msg = document.createElement("span");
  msg.textContent = s.stopped ? `Sample show stopped after ${s.sent} of ${s.total} replies.` : s.done ? `Sample show: all ${s.total} guest replies sent. Watch for the curtain call.` : `Sample show (sandbox mail): ${s.sent} of ${s.total} guest replies sent. Keep this tab open.`;
  badge.appendChild(msg);
  const btn = document.createElement("button");
  btn.type = "button";
  btn.style.cssText = "min-height:44px;min-width:44px;padding:0 14px;border-radius:999px;border:1px solid var(--line-strong,#c9a24b);background:transparent;color:inherit;font:inherit;cursor:pointer";
  if (s.done || s.stopped) {
    btn.textContent = "Dismiss";
    btn.onclick = () => { badge?.remove(); badge = null; };
  } else {
    btn.textContent = "Stop the show";
    btn.onclick = () => stopDemoShow();
  }
  badge.appendChild(btn);
  if (s.done) { const b = badge; setTimeout(() => { if (b === badge) { b.remove(); badge = null; } }, 30_000); }
}

export function stopDemoShow(): void {
  if (timer) clearTimeout(timer);
  timer = null;
  const wasRunning = current !== null && !current.stopped;
  if (current) current.stopped = true;
  if (wasRunning && onStopPaint) onStopPaint();
}

export interface StartOptions { runId: string; startedAt: number; clockSpeed: number; virtualNow: number; script?: ScriptedReply[]; onProgress?: (s: DriverState) => void }

export function startDemoShow(o: StartOptions): void {
  stopDemoShow();
  const script = [...(o.script ?? SCRIPT)].sort((a, b) => a.min - b.min);
  const ctl = { stopped: false };
  current = ctl;
  const state: DriverState = { sent: 0, failed: 0, total: script.length, done: false, stopped: false };
  const realStart = Date.now() - (o.virtualNow - o.startedAt) / o.clockSpeed;
  let i = 0;
  let inflight = 0;
  const report = () => { paint(state); o.onProgress?.({ ...state }); };
  report();
  onStopPaint = () => { if (!state.done) { state.stopped = true; report(); } };

  const step = async () => {
    if (ctl.stopped) { state.stopped = true; report(); return; }
    const r = script[i];
    if (!r) { if (inflight === 0) { state.done = true; report(); } return; }
    const at = o.startedAt + r.min * 60_000;
    const wait = realStart + (at - o.startedAt) / o.clockSpeed - Date.now();
    if (wait > 25) { timer = setTimeout(() => void step(), wait); return; }
    i += 1;
    // Fire without waiting: reading a reply can take a couple of seconds, and the window must not outrun the script.
    void fetch(`/api/events/${encodeURIComponent(o.runId)}/replies`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ guest_id: r.guestId, body: r.body, at }) })
      .then((res) => { if (res.ok) state.sent += 1; else state.failed += 1; })
      .catch(() => { state.failed += 1; })
      .finally(() => { inflight -= 1; if (i >= script.length && inflight === 0) state.done = true; report(); });
    inflight += 1;
    timer = setTimeout(() => void step(), 0);
  };
  timer = setTimeout(() => void step(), 0);
}

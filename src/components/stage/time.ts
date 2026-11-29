/** Countdown and virtual-clock helpers. Pure. */

/** The run's "now" in virtual time: the server's view.now advanced by real elapsed time times the demo-clock speed. */
export function virtualNow(anchorNow: number, anchorReal: number, realNow: number, clockSpeed: number): number {
  const speed = Number.isFinite(clockSpeed) && clockSpeed > 0 ? clockSpeed : 1;
  return anchorNow + Math.max(0, realNow - anchorReal) * speed;
}

/** "2d 3h", "3h 05m", "12m 04s", "45s", "0s". Rounds down, never shows a time later than the real one. */
export function formatCountdown(msRemaining: number): string {
  if (!Number.isFinite(msRemaining) || msRemaining <= 0) return "0s";
  const total = Math.floor(msRemaining / 1000);
  const d = Math.floor(total / 86400);
  const h = Math.floor((total % 86400) / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${String(m).padStart(2, "0")}m`;
  if (m > 0) return `${m}m ${String(s).padStart(2, "0")}s`;
  return `${s}s`;
}

/** Spoken version for aria-label: "12 minutes 4 seconds". */
export function spokenCountdown(msRemaining: number): string {
  if (!Number.isFinite(msRemaining) || msRemaining <= 0) return "0 seconds";
  const total = Math.floor(msRemaining / 1000);
  const parts: [number, string][] = [
    [Math.floor(total / 86400), "day"],
    [Math.floor((total % 86400) / 3600), "hour"],
    [Math.floor((total % 3600) / 60), "minute"],
    [total % 60, "second"],
  ];
  const nonZero = parts.filter(([v]) => v > 0).slice(0, 2);
  return nonZero.map(([v, u]) => `${v} ${u}${v === 1 ? "" : "s"}`).join(" ") || "0 seconds";
}

/** 0..1: how much of the RSVP window has passed. */
export function windowProgress(startedAt: number, closesAt: number, now: number): number {
  const span = closesAt - startedAt;
  if (!(span > 0)) return 1;
  return Math.max(0, Math.min(1, (now - startedAt) / span));
}

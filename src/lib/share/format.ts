/** Small pure formatting helpers for the client view. Browser-safe. */

/** "2d 3h", "3h 05m", "12m 04s", "45s", "0s". Rounds down, never shows more time than there is. */
export function formatCountdown(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds) || totalSeconds <= 0) return "0s";
  const t = Math.floor(totalSeconds);
  const d = Math.floor(t / 86400);
  const h = Math.floor((t % 86400) / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = t % 60;
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${String(m).padStart(2, "0")}m`;
  if (m > 0) return `${m}m ${String(s).padStart(2, "0")}s`;
  return `${s}s`;
}

/** Spoken version for aria-label. */
export function spokenCountdown(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds) || totalSeconds <= 0) return "0 seconds";
  const t = Math.floor(totalSeconds);
  const parts: [number, string][] = [[Math.floor(t / 86400), "day"], [Math.floor((t % 86400) / 3600), "hour"], [Math.floor((t % 3600) / 60), "minute"], [t % 60, "second"]];
  return parts.filter(([v]) => v > 0).slice(0, 2).map(([v, u]) => `${v} ${u}${v === 1 ? "" : "s"}`).join(" ") || "0 seconds";
}

/** "3s ago", "2m ago". */
export function agoWords(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 5) return "just now";
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  return m < 60 ? `${m}m ago` : `${Math.floor(m / 60)}h ago`;
}

const IST = 330 * 60 * 1000;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "29 Nov, 5:45 pm" in India time, floored to the minute (never a later close than the real one). */
export function istStamp(ms: number): string {
  if (!Number.isFinite(ms)) return "";
  const d = new Date(Math.floor(ms / 60000) * 60000 + IST);
  const h = d.getUTCHours();
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}, ${h % 12 === 0 ? 12 : h % 12}:${String(d.getUTCMinutes()).padStart(2, "0")} ${h >= 12 ? "pm" : "am"} IST`;
}

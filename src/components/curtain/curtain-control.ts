/**
 * The opening curtain is a pure visual layer. It is switched on and off with ONE attribute on <html> (data-curtain="on"),
 * and its animation is plain CSS (curtain.css), so it never depends on React having hydrated and can always be cleared.
 */
import { CURTAIN_KEY } from "@/components/shell/theme";

let timer: ReturnType<typeof setTimeout> | undefined;

function prefersReducedMotion(): boolean {
  try {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch {
    return false;
  }
}

export function curtainIsOn(): boolean {
  return typeof document !== "undefined" && document.documentElement.getAttribute("data-curtain") === "on";
}

export function stopCurtain(): void {
  if (timer) clearTimeout(timer);
  timer = undefined;
  document.documentElement.removeAttribute("data-curtain");
}

/** Plays the curtain now. Reduced motion gets a short cross-fade of the title card instead of moving drapes. */
export function playCurtain(): void {
  if (typeof document === "undefined" || curtainIsOn()) return;
  const d = document.documentElement;
  const reduced = prefersReducedMotion();
  d.setAttribute("data-curtain-mode", reduced ? "fade" : "drapes");
  d.setAttribute("data-curtain", "on");
  if (timer) clearTimeout(timer);
  timer = setTimeout(stopCurtain, reduced ? 2300 : 3300);
}

/** Automatic first-visit-per-session rule, for a client-side arrival on "/" (a hard load is decided by the head script). */
export function maybeAutoplay(pathname: string): void {
  try {
    if (pathname !== "/" || window.location.hash) return;
    if (navigator.webdriver || prefersReducedMotion()) return;
    if (sessionStorage.getItem(CURTAIN_KEY)) return;
    sessionStorage.setItem(CURTAIN_KEY, "1");
    playCurtain();
  } catch {
    /* storage unavailable: no curtain, nothing else changes */
  }
}

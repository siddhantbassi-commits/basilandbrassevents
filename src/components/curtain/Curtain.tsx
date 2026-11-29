"use client";
import { useEffect } from "react";
import { usePathname } from "next/navigation";
import "./curtain.css";
import { curtainIsOn, maybeAutoplay, stopCurtain } from "./curtain-control";

/**
 * The opening curtain: velvet drapes part from the centre, a spotlight finds the title, then the layer clears (about 2.5 s).
 * - Always in the server HTML but display:none until <html data-curtain="on">, which the head script sets on the first
 *   landing-page visit of a browser session (never for reduced motion, automation, a #hash, or any other page).
 * - aria-hidden and pointer-events:none: it can never block a click, a script or a screen reader.
 * - The Skip button sits outside the hidden layer; Escape also skips.
 */
export default function Curtain() {
  const pathname = usePathname();

  useEffect(() => {
    maybeAutoplay(pathname);
  }, [pathname]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && curtainIsOn()) stopCurtain();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <>
      <div className="cc-curtain" aria-hidden="true" data-testid="curtain-layer">
        <div className="cc-curtain__backdrop" />
        <div className="cc-curtain__beam" />
        <div className="cc-curtain__title">
          <span className="cc-curtain__rule" />
          <span className="cc-curtain__name">Basil &amp; Brass</span>
          <span className="cc-curtain__sub">Events · RSVP and headcount desk</span>
        </div>
        <div className="cc-curtain__panel cc-curtain__panel--l" />
        <div className="cc-curtain__panel cc-curtain__panel--r" />
        <div className="cc-curtain__valance" />
      </div>
      <button type="button" className="cc-curtain__skip" onClick={stopCurtain}>
        Skip intro
      </button>
    </>
  );
}

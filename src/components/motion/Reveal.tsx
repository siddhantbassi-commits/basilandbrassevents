"use client";
import { createElement, useEffect, useRef, type CSSProperties, type ReactNode } from "react";

/**
 * Scroll-triggered reveal, once. The content is in the server HTML and fully visible without JavaScript or with reduced
 * motion: the hidden starting state only exists under html.cc-anim, which the head script sets for visitors who allow
 * motion and which it removes again if this code never loads. Animation = opacity + a short rise, transform and opacity only.
 *
 *   <Reveal>…</Reveal>                       one block
 *   <Stagger as="ul">…children…</Stagger>    each direct child enters in turn (delay = index x 70ms, capped)
 */
type Tag = "div" | "section" | "article" | "header" | "footer" | "p" | "ul" | "ol" | "li" | "dl" | "nav" | "aside" | "figure" | "span";

let shared: IntersectionObserver | null = null;
function observe(el: Element): () => void {
  if (typeof IntersectionObserver === "undefined") {
    el.setAttribute("data-in", "");
    return () => undefined;
  }
  shared ??= new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      e.target.setAttribute("data-in", "");
      shared?.unobserve(e.target);
    }
  }, { rootMargin: "0px 0px -8% 0px", threshold: 0.01 });
  shared.observe(el);
  return () => shared?.unobserve(el);
}

function useReveal<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  useEffect(() => {
    (window as unknown as { __ccReveal?: number }).__ccReveal = 1;
    const el = ref.current;
    return el ? observe(el) : undefined;
  }, []);
  return ref;
}

interface BaseProps { as?: Tag; className?: string; style?: CSSProperties; children?: ReactNode; id?: string; "aria-labelledby"?: string; "aria-label"?: string; role?: string }

export function Reveal({ as = "div", delay = 0, y, children, style, ...rest }: BaseProps & { delay?: number; y?: number }) {
  const ref = useReveal<HTMLElement>();
  const st = { ...(delay ? { "--reveal-delay": `${delay}ms` } : null), ...(y !== undefined ? { "--reveal-y": `${y}px` } : null), ...style } as CSSProperties;
  return createElement(as, { ref, "data-reveal": "", style: st, ...rest }, children);
}

export function Stagger({ as = "div", step, children, style, ...rest }: BaseProps & { step?: number }) {
  const ref = useReveal<HTMLElement>();
  const st = { ...(step ? { "--stagger": `${step}ms` } : null), ...style } as CSSProperties;
  return createElement(as, { ref, "data-stagger": "", style: st, ...rest }, children);
}

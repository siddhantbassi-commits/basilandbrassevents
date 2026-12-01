"use client";
import { LazyMotion } from "motion/react";
import { useEffect, type ReactNode } from "react";

/** Loads motion's feature bundle after first paint, so layout animations (sliding indicators, overlays) cost nothing up front. */
const loadFeatures = () => import("./features").then((m) => m.default);

export default function MotionProvider({ children }: { children: ReactNode }) {
  // Tells the head script the JS arrived, so the hidden "before reveal" state is never abandoned.
  useEffect(() => { (window as unknown as { __ccReveal?: number }).__ccReveal = 1; }, []);
  return <LazyMotion features={loadFeatures}>{children}</LazyMotion>;
}

"use client";
import dynamic from "next/dynamic";
import LazyMount from "@/components/motion/LazyMount";

/**
 * The diagrams as pages use them: each code-splits into its own chunk and mounts only when it is about to scroll into view
 * (LazyMount holds the exact space meanwhile, so nothing shifts). Server pages import from here.
 */
const Journey = dynamic(() => import("./InvitationJourney"), { ssr: false });
const Seats = dynamic(() => import("./SeatRule"), { ssr: false });
const Window = dynamic(() => import("./RsvpWindow"), { ssr: false });
const Seal = dynamic(() => import("./TrustSeal"), { ssr: false });
import type { LiveProbe } from "./TrustSeal";

export function JourneyDiagram() {
  return <LazyMount ratio={1000 / 450} ratioSm={400 / 770} extra={170} label="Drawing the journey of an invitation"><Journey /></LazyMount>;
}

export function SeatRuleDiagram({ compact = false }: { compact?: boolean }) {
  return <LazyMount ratio={compact ? 900 / 330 : 900 / 520} ratioSm={400 / (compact ? 520 : 700)} extra={compact ? 330 : 360} label="Drawing the rule of seats"><Seats compact={compact} /></LazyMount>;
}

export function RsvpWindowDiagram({ compact = false }: { compact?: boolean }) {
  return <LazyMount ratio={900 / 380} ratioSm={400 / 640} extra={compact ? 260 : 280} label="Drawing the RSVP window"><Window compact={compact} /></LazyMount>;
}

export function TrustSealDiagram({ probes }: { probes: LiveProbe[] | null }) {
  return <LazyMount ratio={900 / 380} ratioSm={1 / 1.6} extra={260} label="Drawing the seal"><Seal probes={probes} /></LazyMount>;
}

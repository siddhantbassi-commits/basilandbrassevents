"use client";
import type { ReactNode } from "react";
import Tabs from "@/components/motion/Tabs";
import { RsvpWindowDiagram, SeatRuleDiagram } from "./index";

/** The three explainers on How it works, as hash-linked tabs (#seats, #window, #steps) with a sliding brass pill. */
export default function ExplainerTabs({ steps }: { steps: ReactNode }) {
  return (
    <Tabs
      label="Explainers"
      tabs={[
        { id: "seats", label: "The rule of seats", panel: <SeatRuleDiagram /> },
        { id: "window", label: "The RSVP window", panel: <RsvpWindowDiagram /> },
        { id: "steps", label: "The same thing, as steps", panel: steps },
      ]}
    />
  );
}

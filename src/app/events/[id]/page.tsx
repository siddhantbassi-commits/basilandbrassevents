import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";
import { getRunView } from "@/lib/app/service";
import { looksLikeBadKey, resolveRunId } from "@/lib/api/ids";
import type { RunView } from "@/lib/types";
import EventClient from "./EventClient";

export const dynamic = "force-dynamic";

/** The [id] segment may be a run id (UUID) or an event id such as EV-01 (newest run of that event). */
const load = cache(async (id: string): Promise<{ runId: string; view: RunView } | null> => {
  const runId = await resolveRunId(id);
  if (!runId) return null;
  try {
    const view = await getRunView(runId);
    return view ? { runId, view } : null;
  } catch (e) {
    if (looksLikeBadKey(e)) return null;
    throw e;
  }
});

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  try {
    const found = await load(id);
    if (found) return { title: `${found.view.run.eventName} (${found.view.run.eventId})`, robots: { index: false } };
  } catch {
    /* the page itself reports the problem */
  }
  return { title: "Event not found", robots: { index: false } };
}

export default async function EventPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const found = await load(id);
  if (!found) notFound();
  return <EventClient runId={found.runId} initial={found.view} />;
}

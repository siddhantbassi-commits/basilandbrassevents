import { methodNotAllowed, preflight, route } from "@/lib/api/http";
import { createEvent, listEvents } from "@/lib/api/handlers/events";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export const GET = route(listEvents);
export const POST = route(createEvent);
export const OPTIONS = preflight;

export const PUT = methodNotAllowed(["GET", "POST"]);
export const PATCH = methodNotAllowed(["GET", "POST"]);
export const DELETE = methodNotAllowed(["GET", "POST"]);

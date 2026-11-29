import { methodNotAllowed, preflight, routeWithId } from "@/lib/api/http";
import { getEvent } from "@/lib/api/handlers/events";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export const GET = routeWithId(getEvent);
export const OPTIONS = preflight;

export const POST = methodNotAllowed(["GET"]);
export const PUT = methodNotAllowed(["GET"]);
export const PATCH = methodNotAllowed(["GET"]);
export const DELETE = methodNotAllowed(["GET"]);

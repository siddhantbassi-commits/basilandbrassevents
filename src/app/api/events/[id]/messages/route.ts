import { methodNotAllowed, preflight, routeWithId } from "@/lib/api/http";
import { getEventMessages } from "@/lib/api/handlers/events";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

export const GET = routeWithId(getEventMessages);
export const OPTIONS = preflight;

export const POST = methodNotAllowed(["GET"]);
export const PUT = methodNotAllowed(["GET"]);
export const PATCH = methodNotAllowed(["GET"]);
export const DELETE = methodNotAllowed(["GET"]);

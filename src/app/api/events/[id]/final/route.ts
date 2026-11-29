import { methodNotAllowed, preflight, routeWithId } from "@/lib/api/http";
import { getFinalHeadcount } from "@/lib/api/handlers/events";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export const GET = routeWithId(getFinalHeadcount);
export const OPTIONS = preflight;

export const POST = methodNotAllowed(["GET"]);
export const PUT = methodNotAllowed(["GET"]);
export const PATCH = methodNotAllowed(["GET"]);
export const DELETE = methodNotAllowed(["GET"]);

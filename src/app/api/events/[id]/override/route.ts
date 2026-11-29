import { methodNotAllowed, preflight, routeWithId } from "@/lib/api/http";
import { overrideGuest } from "@/lib/api/handlers/actions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

export const POST = routeWithId(overrideGuest);
export const OPTIONS = preflight;

export const GET = methodNotAllowed(["POST"]);
export const PUT = methodNotAllowed(["POST"]);
export const PATCH = methodNotAllowed(["POST"]);
export const DELETE = methodNotAllowed(["POST"]);
export const HEAD = methodNotAllowed(["POST"]);

import { methodNotAllowed, preflight, route } from "@/lib/api/http";
import { validateRoster } from "@/lib/api/handlers/events";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export const POST = route(validateRoster);
export const OPTIONS = preflight;

export const GET = methodNotAllowed(["POST"]);
export const PUT = methodNotAllowed(["POST"]);
export const PATCH = methodNotAllowed(["POST"]);
export const DELETE = methodNotAllowed(["POST"]);
export const HEAD = methodNotAllowed(["POST"]);

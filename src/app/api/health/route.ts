import { methodNotAllowed, preflight, route } from "@/lib/api/http";
import { healthCheck } from "@/lib/api/handlers/system";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 15;

export const GET = route(healthCheck);
export const OPTIONS = preflight;

export const POST = methodNotAllowed(["GET"]);
export const PUT = methodNotAllowed(["GET"]);
export const PATCH = methodNotAllowed(["GET"]);
export const DELETE = methodNotAllowed(["GET"]);

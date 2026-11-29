import { methodNotAllowed, preflight, route } from "@/lib/api/http";
import { workerTick } from "@/lib/api/handlers/system";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export const GET = route(workerTick);
export const POST = route(workerTick);
export const OPTIONS = preflight;

export const PUT = methodNotAllowed(["GET", "POST"]);
export const PATCH = methodNotAllowed(["GET", "POST"]);
export const DELETE = methodNotAllowed(["GET", "POST"]);

import { methodNotAllowed, preflight, routeWithId } from "@/lib/api/http";
import { closeEvent } from "@/lib/api/handlers/actions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export const POST = routeWithId(closeEvent);
export const OPTIONS = preflight;

export const GET = methodNotAllowed(["POST"]);
export const PUT = methodNotAllowed(["POST"]);
export const PATCH = methodNotAllowed(["POST"]);
export const DELETE = methodNotAllowed(["POST"]);
export const HEAD = methodNotAllowed(["POST"]);

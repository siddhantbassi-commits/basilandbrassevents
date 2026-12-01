import { methodNotAllowed, preflight, route } from "@/lib/api/http";
import { getAttention } from "@/lib/api/handlers/attention";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

export const GET = route(getAttention);
export const OPTIONS = preflight;

export const POST = methodNotAllowed(["GET"]);
export const PUT = methodNotAllowed(["GET"]);
export const PATCH = methodNotAllowed(["GET"]);
export const DELETE = methodNotAllowed(["GET"]);
export const HEAD = methodNotAllowed(["GET"]);

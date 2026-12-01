import { methodNotAllowed, preflight, route } from "@/lib/api/http";
import { getRsvpCalendar } from "@/lib/api/handlers/rsvp";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

interface TokenContext {
  params: Promise<{ token: string }>;
}

export async function GET(req: Request, ctx: TokenContext): Promise<Response> {
  const raw = (await ctx.params)?.token;
  const token = typeof raw === "string" ? raw : "";
  return route((r) => getRsvpCalendar(r, token))(req);
}

export const OPTIONS = preflight;

export const POST = methodNotAllowed(["GET"]);
export const PUT = methodNotAllowed(["GET"]);
export const PATCH = methodNotAllowed(["GET"]);
export const DELETE = methodNotAllowed(["GET"]);
export const HEAD = methodNotAllowed(["GET"]);

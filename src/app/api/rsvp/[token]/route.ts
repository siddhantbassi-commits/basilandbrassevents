import { methodNotAllowed, preflight, route } from "@/lib/api/http";
import { getRsvp, postRsvp } from "@/lib/api/handlers/rsvp";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

interface TokenContext {
  params: Promise<{ token: string }>;
}

async function tokenOf(ctx: TokenContext): Promise<string> {
  const raw = (await ctx.params)?.token;
  return typeof raw === "string" ? raw : "";
}

export async function GET(req: Request, ctx: TokenContext): Promise<Response> {
  const token = await tokenOf(ctx);
  return route((r) => getRsvp(r, token))(req);
}

export async function POST(req: Request, ctx: TokenContext): Promise<Response> {
  const token = await tokenOf(ctx);
  return route((r) => postRsvp(r, token))(req);
}

export const OPTIONS = preflight;

export const PUT = methodNotAllowed(["GET", "POST"]);
export const PATCH = methodNotAllowed(["GET", "POST"]);
export const DELETE = methodNotAllowed(["GET", "POST"]);
export const HEAD = methodNotAllowed(["GET", "POST"]);

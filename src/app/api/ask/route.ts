import { clientKey } from "@/lib/api/client-key";
import { errorResponse, jsonResponse, methodNotAllowed, preflight, route } from "@/lib/api/http";
import { ask, MAX_QUESTION_CHARS } from "@/lib/ask/agent";
import { ASK_LIMIT, askRateLimit } from "@/lib/ask/rate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const RESTING = "Ask is resting. The Stage and Guests tabs on each event page have everything.";

/**
 * POST /api/ask  { "question": "who is still silent?" }
 * Read-only. Gemini answers by calling three lookup tools; nothing it can reach changes anything.
 * 20 questions per hour per client. When the model is unavailable the answer is a polite "resting" notice, never a 500.
 */
export const POST = route(async (req) => {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return errorResponse(400, 'Send JSON such as { "question": "Who is still silent?" }.');
  }
  const q = typeof (body as { question?: unknown } | null)?.question === "string" ? ((body as { question: string }).question).replace(/\s+/g, " ").trim() : "";
  if (q.length < 3) return errorResponse(400, "Ask a question of at least a few words.");
  if (q.length > MAX_QUESTION_CHARS) return errorResponse(400, `Keep the question under ${MAX_QUESTION_CHARS} characters.`);

  const rl = askRateLimit(clientKey(req));
  if (!rl.allowed) {
    return errorResponse(429, `That is ${ASK_LIMIT} questions this hour, which is the limit. Try again in about ${Math.ceil(rl.retryAfterSec / 60)} minutes. The Stage and Guests tabs have everything meanwhile.`, {}, { "retry-after": String(rl.retryAfterSec) });
  }
  const out = await ask(q);
  if (!out.ok) return jsonResponse({ ok: true, resting: true, message: RESTING, remaining: rl.remaining });
  return jsonResponse({ ok: true, resting: false, answer: out.answer, evidence: out.evidence, model: out.model, remaining: rl.remaining });
});

export const OPTIONS = preflight;
export const GET = methodNotAllowed(["POST"]);
export const PUT = methodNotAllowed(["POST"]);
export const PATCH = methodNotAllowed(["POST"]);
export const DELETE = methodNotAllowed(["POST"]);

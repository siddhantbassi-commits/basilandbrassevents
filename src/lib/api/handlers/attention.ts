import * as service from "@/lib/app/service";
import { jsonResponse, queryOf } from "../http";

/** GET /api/attention: the "Needs you" inbox. Read only; lazily processes anything due unless tick=0. */
export async function getAttention(req: Request): Promise<Response> {
  const q = queryOf(req);
  const tick = !/^(0|false|no|off)$/i.test((q.get("tick") ?? "").trim());
  const rawLimit = Number(q.get("limit") ?? "60");
  const limit = Number.isFinite(rawLimit) ? Math.min(60, Math.max(1, Math.trunc(rawLimit))) : 60;
  const r = await service.getAttention({ tick, limit });
  return jsonResponse(r, 200);
}

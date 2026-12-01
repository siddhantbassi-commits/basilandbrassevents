/** OpenAPI paths for the "Needs you" inbox and the read-only client view. Spread into buildOpenApiDocument's `paths`. */
type Json = null | boolean | number | string | Json[] | { [k: string]: Json };
type Obj = { [k: string]: Json };

const jsonContent = (schema: Json, example?: Json): Obj => ({ "application/json": example === undefined ? { schema } : { schema, example } });
const err = (description: string, example?: Json): Obj => ({
  description,
  content: jsonContent({ $ref: "#/components/schemas/Error" }, example),
});
const fail = (code: string, message: string): Json => ({ ok: false, message, errors: [{ severity: "error", code, message }] });
const std500 = err("Unexpected server error. The body never contains internals.", fail("INTERNAL_ERROR", "Something went wrong on our side"));
const std503 = err("The database is not available.", fail("UNAVAILABLE", "The database is not available right now."));

const item: Obj = {
  type: "object",
  required: ["id", "severity", "kind", "runId", "eventId", "eventName", "title", "detail", "createdAt", "href"],
  properties: {
    id: { type: "string", description: "Stable across calls." },
    severity: { type: "string", enum: ["urgent", "soon", "heads-up"] },
    kind: { type: "string", enum: ["SILENT_VIP", "CLOSING_SOON", "BOUNCED_ADDRESS", "SEND_FAILED", "UNMATCHED_REPLY", "UNCLEAR_STUCK", "PLUS_ONE_UNKNOWN", "WAITLIST_PRESSURE", "OVER_CAPACITY_WARNING"] },
    runId: { type: ["string", "null"], description: "Null for mail that belongs to no event." },
    eventId: { type: ["string", "null"] },
    eventName: { type: ["string", "null"] },
    guestId: { type: "string" },
    guestName: { type: "string" },
    title: { type: "string" },
    detail: { type: "string", description: "One plain sentence: what happened and what the host can do." },
    createdAt: { type: "integer", description: "Epoch milliseconds." },
    dueAt: { type: "integer", description: "Epoch milliseconds: the deadline this is about, when there is one." },
    href: { type: "string", description: "A deep link into the event page, or the Mail room." },
  },
};

const attentionExample: Json = {
  ok: true,
  items: [{
    id: "SILENT_VIP:6f1d2c1e-5b8a-4f6e-9a57-0b2f4f1e7c11:G004", severity: "urgent", kind: "SILENT_VIP",
    runId: "6f1d2c1e-5b8a-4f6e-9a57-0b2f4f1e7c11", eventId: "EV-01", eventName: "Autumn Gala", guestId: "G004", guestName: "Meera Iyer",
    title: "VIP Meera Iyer has not replied", detail: "The window closes in 42 minutes and Meera Iyer is not counted yet, so phone them and count them in from the Guests tab if they are coming.",
    createdAt: 1795000000000, dueAt: 1795002700000, href: "/events/6f1d2c1e-5b8a-4f6e-9a57-0b2f4f1e7c11#guests",
  }],
  counts: { urgent: 1, soon: 0, headsUp: 0 }, generatedAt: 1795000100000, partial: false,
};

const shareExample: Json = {
  ok: true, eventName: "Autumn Gala", eventId: "EV-01", phase: "OPEN", startedAt: 1795000000000, closesAt: 1795002700000, closedAt: null, now: 1795000900000,
  clockSpeed: 1, secondsRemaining: 1800, generatedAt: 1795000900500, capacity: 60, totalHeadcount: 17, seatsFree: 43, projectedMin: 17, projectedMax: 40,
  guests: [{ id: "a1b2c3d4e5", name: "Meera I.", status: "ATTENDING", seats: 2, vip: true, dietary: ["vegetarian"] }],
};

export function extraPaths(): Obj {
  return {
    "/api/attention": {
      get: {
        operationId: "getAttention", summary: "The Needs you inbox", tags: ["Events"],
        description: "Everything a person should act on across the most recent events (up to 60), ranked: urgent first, then soon, then heads-up, then by deadline and age. Kinds: SILENT_VIP, CLOSING_SOON, BOUNCED_ADDRESS, SEND_FAILED (including a Final headcount or ESCALATION email that did not send), UNMATCHED_REPLY, UNCLEAR_STUCK, PLUS_ONE_UNKNOWN, WAITLIST_PRESSURE, OVER_CAPACITY_WARNING. Read only: it sends nothing and changes no seating, limit or Final headcount. Lazily processes anything due unless tick=0, and never waits more than about 8 seconds (`partial` is then true).",
        parameters: [
          { name: "tick", in: "query", required: false, description: "0 skips the lazy tick of open runs.", schema: { type: "string" } },
          { name: "limit", in: "query", required: false, description: "How many recent runs to read (1 to 60, default 60).", schema: { type: "integer", minimum: 1, maximum: 60 } },
        ],
        responses: {
          "200": {
            description: "The ranked items and their counts.",
            content: jsonContent({
              type: "object", required: ["ok", "items", "counts", "generatedAt"],
              properties: {
                ok: { const: true }, items: { type: "array", items: item },
                counts: { type: "object", properties: { urgent: { type: "integer" }, soon: { type: "integer" }, headsUp: { type: "integer" } } },
                generatedAt: { type: "integer" }, partial: { type: "boolean" },
              },
            }, attentionExample),
          },
          "503": std503, "500": std500,
        },
      },
    },
    "/api/view/{token}": {
      get: {
        operationId: "getShareView", summary: "The read-only client view of one event", tags: ["Events"],
        description: "Behind the link from POST /api/events/{id}/share (https://.../view/{token}). Returns a redacted, live picture of the event: its name, phase, countdown, capacity, headcount and, per guest, only an opaque id, \"First L.\" name, status, seats, VIP flag, dietary labels and waitlist position. Never an email address, guest id, reason, message, audit entry, mail count, warning or the host address. A malformed, forged, RSVP-link or unknown token is always the same plain 404. A cancelled event answers 410. The token is signed and stateless (label view:v1, the same secret as the RSVP link); an RSVP token never opens it and a view token never opens an RSVP page.",
        parameters: [{ name: "token", in: "path", required: true, description: "The signed token from the share link.", schema: { type: "string" } }],
        responses: {
          "200": {
            description: "The redacted view.",
            content: jsonContent({
              type: "object", required: ["ok", "eventName", "phase", "guests"],
              properties: {
                ok: { const: true }, eventName: { type: "string" }, eventId: { type: "string" }, phase: { type: "string", enum: ["OPEN", "CLOSING", "CLOSED"] },
                startedAt: { type: "integer" }, closesAt: { type: "integer" }, closedAt: { type: ["integer", "null"] }, now: { type: "integer" }, clockSpeed: { type: "number" },
                secondsRemaining: { type: "integer" }, generatedAt: { type: "integer" }, capacity: { type: "integer" }, totalHeadcount: { type: "integer" },
                seatsFree: { type: "integer" }, projectedMin: { type: "integer" }, projectedMax: { type: "integer" },
                guests: {
                  type: "array",
                  items: {
                    type: "object", required: ["id", "name", "status", "seats", "vip", "dietary"],
                    properties: {
                      id: { type: "string" }, name: { type: "string" }, status: { type: "string", enum: ["ATTENDING", "DECLINED", "WAITLISTED", "NO_REPLY"] },
                      seats: { type: "integer" }, vip: { type: "boolean" }, dietary: { type: "array", items: { type: "string" } },
                      waitlistPosition: { type: "integer" }, partySize: { type: "integer" },
                    },
                  },
                },
              },
            }, shareExample),
          },
          "404": err("Malformed, forged or unknown token. Always the same body.", { ok: false, message: "This link is not valid.", state: "invalid", errors: [{ severity: "error", code: "NOT_FOUND", message: "This link is not valid." }] }),
          "410": err("The event was cancelled.", { ok: false, message: "This event was cancelled.", state: "cancelled", errors: [{ severity: "error", code: "ERROR", message: "This event was cancelled." }] }),
          "503": std503, "500": std500,
        },
      },
    },
    "/api/events/{id}/share": {
      post: {
        operationId: "shareEvent", summary: "Make a read-only client link", tags: ["Events"],
        description: "Returns the shareable URL of the client view of this event (built from APP_URL, or the request origin). Nothing is stored: the link is a signed token, and it sends no email. With no RSVP_SECRET (or CRON_SECRET) the feature is off and this answers 503.",
        parameters: [{ name: "id", in: "path", required: true, description: "The runId (a UUID), or an event id such as EV-01 (the newest run).", schema: { type: "string" } }],
        responses: {
          "200": { description: "The link.", content: jsonContent({ type: "object", required: ["ok", "url"], properties: { ok: { const: true }, runId: { type: "string" }, url: { type: "string" } } }, { ok: true, runId: "6f1d2c1e-5b8a-4f6e-9a57-0b2f4f1e7c11", url: "https://example.app/view/NmYxZDJjMWUt...abc" }) },
          "404": err("Unknown or malformed id.", fail("NOT_FOUND", "No event was found with that id.")),
          "409": err("The event was cancelled.", fail("CONFLICT", "This event was cancelled, so there is nothing to share.")),
          "503": err("Client links are switched off (no secret configured), or the database is not available."), "500": std500,
        },
      },
    },
  };
}

/**
 * Hand-written OpenAPI 3.1 description of the HTTP API. Kept in code (not generated) so every response is described
 * exactly as the handlers produce it. tests/api/openapi.test.ts fails if a route file has no entry here.
 */

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };
type Obj = { [k: string]: Json };

const ref = (name: string): Obj => ({ $ref: `#/components/schemas/${name}` });
const jsonContent = (schema: Json, example?: Json): Obj => ({ "application/json": example === undefined ? { schema } : { schema, example } });
const errRef = (description: string, example?: Json): Obj => ({ description, content: jsonContent(ref("Error"), example) });

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

const idParam: Obj = {
  name: "id",
  in: "path",
  required: true,
  description: "The runId returned by POST /api/events (a UUID). An event id such as EV-01 also works and means the newest run of that event id.",
  schema: { type: "string" },
  example: "6f1d2c1e-5b8a-4f6e-9a57-0b2f4f1e7c11",
};

const intakeParams: Obj[] = [
  { name: "mail_mode", in: "query", required: false, description: "sandbox never sends to the internet (messages are stored as sandboxed); live sends real mail to non-reserved addresses. Sandbox can only tighten the server default.", schema: { type: "string", enum: ["sandbox", "live"] } },
  { name: "clock_speed", in: "query", required: false, description: "Demo clock for sandbox runs only: virtual time runs this many times faster than real time (60 means one real second is one virtual minute).", schema: { type: "number", exclusiveMinimum: 0, maximum: 100000 }, example: 60 },
];

const intakeBody: Obj = {
  required: true,
  description: "The roster workbook. Accepted: multipart/form-data (any field name, first file part is used; optional text fields mail_mode and clock_speed), the raw .xlsx bytes (xlsx or octet-stream content type), or JSON with file_base64.",
  content: {
    "multipart/form-data": {
      schema: {
        type: "object",
        properties: {
          file: { type: "string", contentEncoding: "binary", description: "The .xlsx roster. The field name does not matter." },
          mail_mode: { type: "string", enum: ["sandbox", "live"] },
          clock_speed: { type: "number" },
        },
      },
    },
    [XLSX]: { schema: { type: "string", contentEncoding: "binary" } },
    "application/octet-stream": { schema: { type: "string", contentEncoding: "binary" } },
    "application/json": {
      schema: ref("UploadJson"),
      example: { file_base64: "UEsDBBQABgAIAAAAIQ...", mail_mode: "sandbox", clock_speed: 60 },
    },
  },
};

const intakeErrors: Obj = {
  "400": errRef("Empty body, malformed JSON or multipart, missing file, bad base64, or an invalid mail_mode / clock_speed.", {
    ok: false,
    message: "The request body is empty. Attach the .xlsx roster as multipart/form-data, raw bytes, or JSON { \"file_base64\": \"...\" }.",
    errors: [{ severity: "error", code: "EMPTY_BODY", sheet: "File", message: "The request body is empty." }],
    hostNotified: false,
  }),
  "413": errRef("Larger than 2 MB (declared length or real byte count)."),
  "415": errRef("Content-Type is not supported, or the file is not an .xlsx workbook."),
  "422": errRef("The workbook was read but has problems. Every problem found is listed in errors. Nothing was sent to guests; the host is emailed when a valid host address could be read (hostNotified).", {
    ok: false,
    message: "The roster has 2 problems.",
    errors: [
      { severity: "error", code: "BAD_NUMBER", sheet: "Event", row: 2, column: "venue_capacity", message: "venue_capacity must be a positive whole number (found \"fifty\")." },
      { severity: "error", code: "GUEST_BAD_EMAIL", sheet: "Guests", row: 4, column: "email", guestId: "G003", message: "Guest G003 (row 4) has an invalid email address." },
    ],
    warnings: [],
    hostNotified: true,
  }),
  "429": errRef("Rate limited (per hashed client address). Retry after the Retry-After seconds."),
  "500": errRef("Unexpected server error. The body never contains internals."),
  "503": errRef("The database or mail layer is unavailable."),
};

const eventExample: Obj = { runId: "6f1d2c1e-5b8a-4f6e-9a57-0b2f4f1e7c11", eventId: "EV-01", eventName: "Autumn Gala", phase: "OPEN", startedAt: 1795000000000, closesAt: 1795002700000, capacity: 60, guests: 40, headcount: 17, mailMode: "sandbox" };

const stdErrors = (extra: Record<string, Obj> = {}): Obj => ({
  ...extra,
  "500": errRef("Unexpected server error. The body never contains internals.", { ok: false, message: "Something went wrong on our side", errors: [{ severity: "error", code: "INTERNAL_ERROR", message: "Something went wrong on our side" }] }),
});

const notFound = errRef("Unknown or malformed id.", { ok: false, message: "No event was found with that id.", errors: [{ severity: "error", code: "NOT_FOUND", message: "No event was found with that id." }] });

function intakeOperation(summary: string, operationId: string, extraDescription = ""): Obj {
  return {
    operationId,
    summary,
    description: `Creates a run: validates the roster, emails every guest once, and starts the RSVP window.${extraDescription}`,
    tags: ["Events"],
    parameters: intakeParams,
    requestBody: intakeBody,
    responses: {
      "201": {
        description: "The run was created and the first emails went out (or were stored as sandboxed).",
        headers: { Location: { description: "URL of the run.", schema: { type: "string" } } },
        content: jsonContent(ref("SubmitSuccess"), {
          ok: true,
          runId: "6f1d2c1e-5b8a-4f6e-9a57-0b2f4f1e7c11",
          eventId: "EV-01",
          guestCount: 3,
          warnings: [],
          firstEmailsSent: 3,
          mailMode: "sandbox",
          links: { view: "https://example.app/api/events/6f1d2c1e-5b8a-4f6e-9a57-0b2f4f1e7c11", final: "https://example.app/api/events/6f1d2c1e-5b8a-4f6e-9a57-0b2f4f1e7c11/final", messages: "https://example.app/api/events/6f1d2c1e-5b8a-4f6e-9a57-0b2f4f1e7c11/messages" },
        }),
      },
      ...intakeErrors,
    },
  };
}

function schemas(): Obj {
  const str: Obj = { type: "string" };
  const int: Obj = { type: "integer" };
  const num: Obj = { type: "number" };
  const bool: Obj = { type: "boolean" };
  const status: Obj = { type: "string", enum: ["ATTENDING", "DECLINED", "WAITLISTED", "NO_REPLY"] };
  const phase: Obj = { type: "string", enum: ["OPEN", "CLOSING", "CLOSED", "CANCELLED"] };
  const mailMode: Obj = { type: "string", enum: ["sandbox", "live"] };
  return {
    Issue: {
      type: "object",
      required: ["severity", "code", "message"],
      properties: {
        severity: { type: "string", enum: ["error", "warning"] },
        code: { ...str, description: "Stable machine code such as MISSING_SHEET, EMPTY_GUESTS, GUEST_NO_EMAIL, NO_HOST_EMAIL, BAD_NUMBER." },
        sheet: { type: "string", enum: ["Guests", "Event", "File"] },
        row: { ...int, description: "1-based spreadsheet row (header is row 1)." },
        column: str,
        guestId: str,
        message: { ...str, description: "Plain, specific sentence saying what is wrong and where." },
      },
    },
    Error: {
      type: "object",
      required: ["ok", "message", "errors"],
      properties: {
        ok: { const: false },
        message: str,
        errors: { type: "array", items: ref("Issue"), minItems: 1 },
        warnings: { type: "array", items: ref("Issue") },
        hostNotified: { ...bool, description: "True when an email explaining the problem went to the host." },
      },
    },
    UploadJson: {
      type: "object",
      required: ["file_base64"],
      properties: {
        file_base64: { ...str, description: "Base64 of the .xlsx bytes. A data: URL prefix is tolerated." },
        mail_mode: mailMode,
        clock_speed: num,
        filename: str,
      },
    },
    SubmitSuccess: {
      type: "object",
      required: ["ok", "runId", "eventId", "guestCount", "warnings", "firstEmailsSent", "mailMode", "links"],
      properties: {
        ok: { const: true },
        runId: str,
        eventId: str,
        guestCount: int,
        warnings: { type: "array", items: ref("Issue") },
        firstEmailsSent: int,
        mailMode,
        links: { type: "object", properties: { view: str, final: str, messages: str } },
      },
    },
    ValidateSuccess: {
      type: "object",
      required: ["ok", "valid", "errors", "warnings"],
      properties: { ok: { const: true }, valid: { const: true }, eventId: str, guestCount: int, errors: { type: "array", items: ref("Issue"), maxItems: 0 }, warnings: { type: "array", items: ref("Issue") } },
    },
    RunSummary: {
      type: "object",
      properties: { runId: str, eventId: str, eventName: str, phase, startedAt: int, closesAt: int, capacity: int, guests: int, headcount: int, mailMode },
    },
    EventList: {
      type: "object",
      required: ["ok", "count", "events"],
      properties: { ok: { const: true }, count: int, events: { type: "array", items: ref("RunSummary") } },
    },
    GuestRow: {
      type: "object",
      properties: {
        guestId: str, name: str, email: str, vip: bool, status, seats: int, requestedSeats: int, phase: str, reason: str,
        waitlistPosition: int, silentVip: bool, dietary: { type: "array", items: { type: "object", properties: { label: str, count: int, note: str } } },
        decidedAt: { type: ["integer", "null"] }, plusOneUnknown: bool, bounced: bool,
      },
    },
    EventView: {
      type: "object",
      description: "The full RunView (run, now, outcome, final, warnings, counts, nextDueAt, open) plus the flat convenience fields below, which are also repeated under `summary`.",
      required: ["ok", "status", "open", "headcount"],
      properties: {
        ok: { const: true },
        status: { ...phase, description: "Same as phase." },
        phase,
        open: { ...bool, description: "True while the window is open and the final email has not been sent." },
        closed: bool,
        runId: str, eventId: str, eventName: str, mailMode,
        clockSpeed: num,
        headcount: { ...int, description: "Seats held right now (provisional while open, frozen at close)." },
        capacity: int, seatsFree: int, projectedMin: int, projectedMax: int,
        guestCount: int, attending: int, declined: int, waitlisted: int, noReply: int,
        silentVips: { type: "array", items: str },
        dietary: { type: "object", additionalProperties: int },
        startedAt: int, closesAt: int, now: { ...int, description: "Virtual now for this run (equals real time unless a demo clock is used)." },
        secondsRemaining: { ...int, description: "Real seconds until the window closes (0 once closed)." },
        guests: { type: "array", items: { type: "object", properties: { guestId: str, name: str, status, seats: int, vip: bool } } },
        run: { type: "object" },
        outcome: { type: "object", properties: { rows: { type: "array", items: ref("GuestRow") }, capacity: int, totalHeadcount: int, seatsFree: int, dietary: { type: "array", items: { type: "object", properties: { label: str, count: int } } }, waitlist: { type: "array", items: { type: "object", properties: { guestId: str, seats: int } } }, projectedMin: int, projectedMax: int, silentVips: { type: "array", items: str } } },
        final: { type: ["object", "null"], description: "Present once the run is closed." },
        warnings: { type: "array", items: ref("Issue") },
        counts: { type: "object", properties: { guests: int, emailsSent: int, remindersSent: int, clarificationsSent: int, repliesReceived: int, bounced: int, unmatchedReplies: int } },
        nextDueAt: { type: ["integer", "null"] },
        summary: { type: "object", description: "The flat convenience fields only." },
        links: { type: "object", properties: { view: str, final: str, messages: str } },
      },
    },
    FinalLine: { type: "object", required: ["guestId", "status", "seats"], properties: { guestId: str, status, seats: int } },
    FinalOpen: {
      type: "object",
      required: ["ok", "closed", "closesAt", "secondsRemaining"],
      properties: { ok: { const: true }, runId: str, closed: { const: false }, status: phase, closesAt: int, secondsRemaining: int },
    },
    FinalClosed: {
      type: "object",
      required: ["ok", "closed", "subject", "body", "lines", "totalHeadcount", "dietary", "escalations"],
      properties: {
        ok: { const: true }, runId: str, closed: { const: true },
        subject: { ...str, description: "For example \"[EV-01] Final headcount\"." },
        body: { ...str, description: "The raw plain-text email sent to the host." },
        lines: { type: "array", items: ref("FinalLine"), description: "Parsed from the real email lines, in roster order." },
        totalHeadcount: int,
        dietary: { type: "object", additionalProperties: int, description: "Empty object when the email says \"none\"." },
        escalations: { type: "array", items: { type: "object", properties: { guestId: str, subject: { ...str, description: "For example \"[EV-01] ESCALATION [G004]\"." }, body: str } } },
      },
    },
    Message: {
      type: "object",
      properties: {
        id: str, runId: str, guestId: { type: ["string", "null"] }, direction: { type: "string", enum: ["OUT", "IN"] },
        kind: { type: "string", enum: ["INITIAL", "REMINDER", "CLARIFY", "CONFIRMED", "WAITLISTED_NOTICE", "FINAL_HEADCOUNT", "ESCALATION", "ROSTER_PROBLEM", "REPLY", "BOUNCE", "OTHER"] },
        seq: int, to: str, from: str, subject: str, body: str,
        status: { type: "string", enum: ["queued", "sent", "sandboxed", "failed", "received", "ignored"] },
        at: int, error: str,
      },
    },
    MessageList: {
      type: "object",
      required: ["ok", "count", "messages"],
      properties: { ok: { const: true }, runId: str, count: int, messages: { type: "array", items: ref("Message") } },
    },
    ReplyRequest: {
      type: "object",
      description: "Field names are tolerant: guest_id or guestId; body, text or message; message_id or messageId.",
      properties: {
        guest_id: str, guestId: str, from: { ...str, description: "Sender address (used when guest_id is not given)." }, to: str, subject: str,
        body: str, text: str, message: str, message_id: str, in_reply_to: str,
        at: { ...int, description: "Epoch ms the reply arrived (defaults to the run's current virtual time)." },
      },
    },
    IngestResult: {
      oneOf: [
        { type: "object", required: ["ok", "matched", "guestId", "intent", "late", "duplicate"], properties: { ok: { const: true }, matched: { const: true }, guestId: str, intent: str, late: bool, duplicate: bool } },
        { type: "object", required: ["ok", "matched", "reason"], properties: { ok: { const: true }, matched: { const: false }, reason: { type: "string", enum: ["UNMATCHED", "AUTO_REPLY", "BOUNCE", "LATE", "RUN_CLOSED"] } } },
      ],
    },
    OverrideRequest: {
      type: "object",
      required: ["guest_id", "seats"],
      properties: { guest_id: str, seats: { ...int, minimum: 0, maximum: 1000, description: "Seats to count (the guest plus any plus-ones)." }, reason: { ...str, description: "Recorded in the audit trail." } },
    },
    ActionOk: {
      type: "object",
      required: ["ok"],
      properties: { ok: { const: true }, runId: str, message: str, links: { type: "object" } },
    },
    TickSummary: {
      type: "object",
      required: ["ok", "runsChecked", "sent", "closed", "repliesRead", "errors"],
      properties: { ok: { const: true }, runsChecked: int, sent: int, closed: int, repliesRead: int, errors: { type: "array", items: str } },
    },
    Health: {
      type: "object",
      required: ["ok", "db", "ai", "mail"],
      properties: {
        ok: bool, db: bool, ai: bool,
        mail: { type: "object", properties: { mode: mailMode, smtp: bool, imap: bool } },
        commit: { type: ["string", "null"], description: "VERCEL_GIT_COMMIT_SHA when deployed on Vercel." },
        service: str, time: str, degraded: bool, problems: { type: "array", items: str },
      },
    },
  };
}

export function buildOpenApiDocument(origin = ""): Obj {
  const idGet = (operationId: string, summary: string, description: string, ok: Obj): Obj => ({
    operationId, summary, description, tags: ["Events"], parameters: [idParam],
    responses: { "200": ok, "404": notFound, ...stdErrors() },
  });
  const idPost = (operationId: string, summary: string, description: string, ok: Obj, requestBody?: Obj, extra: Record<string, Obj> = {}): Obj => ({
    operationId, summary, description, tags: ["Events"], parameters: [idParam],
    ...(requestBody ? { requestBody } : {}),
    responses: { "200": ok, "404": notFound, ...extra, ...stdErrors() },
  });
  const tickAuth: Obj[] = [{ cronSecret: [] }, { bearerAuth: [] }];
  const tickOp = (operationId: string, summary: string): Obj => ({
    operationId, summary, tags: ["System"], security: tickAuth,
    description: "Processes everything due: polls the inbox, reads replies, sends reminders and clarifications, closes runs whose window ended. Called every 5 minutes by the tick workflow. Requires the CRON_SECRET.",
    parameters: [{ name: "runId", in: "query", required: false, description: "Process only this run.", schema: { type: "string" } }],
    responses: {
      "200": { description: "Summary of the pass.", content: jsonContent(ref("TickSummary"), { ok: true, runsChecked: 2, sent: 5, closed: 1, repliesRead: 3, errors: [] }) },
      "401": errRef("Missing or wrong secret.", { ok: false, message: "Unauthorized. Send the worker secret in the x-cron-secret header or as Authorization: Bearer <secret>.", errors: [{ severity: "error", code: "UNAUTHORIZED", message: "Unauthorized." }] }),
      ...stdErrors(),
    },
  });

  return {
    openapi: "3.1.0",
    info: {
      title: "Curtain Call API",
      version: "1.0.0",
      description:
        "RSVP and headcount desk for Basil & Brass Events. Upload a roster, guests are emailed, replies are read, and the host receives one Final headcount email when the window closes. Every error is JSON { ok:false, message, errors:[Issue] }. All responses are JSON with Cache-Control: no-store. CORS is open for GET and OPTIONS (and POST for the public intake).",
    },
    servers: origin ? [{ url: origin }] : [],
    tags: [{ name: "Events" }, { name: "System" }],
    paths: {
      "/api/events": {
        get: {
          operationId: "listEvents", summary: "List runs", description: "Newest first. Lazily processes anything due unless tick=0.", tags: ["Events"],
          parameters: [
            { name: "limit", in: "query", required: false, schema: { type: "integer", minimum: 1, maximum: 200, default: 50 } },
            { name: "tick", in: "query", required: false, description: "Pass 0 to skip the lazy tick.", schema: { type: "string", enum: ["0", "1", "true", "false"] } },
          ],
          responses: { "200": { description: "The runs.", content: jsonContent(ref("EventList"), { ok: true, count: 1, events: [eventExample] }) }, ...stdErrors() },
        },
        post: intakeOperation("Upload a roster and start a run", "createEvent"),
      },
      "/api/upload": { post: intakeOperation("Alias of POST /api/events", "uploadRoster", " Behaves exactly like POST /api/events.") },
      "/api/rosters": { post: intakeOperation("Alias of POST /api/events", "postRoster", " Behaves exactly like POST /api/events.") },
      "/api/validate": {
        post: {
          operationId: "validateRoster", summary: "Validate a roster without sending anything",
          description: "Same body as POST /api/events. Reports every problem and warning; creates no run and sends no email (not even to the host). Status codes follow the same rules: 400, 413, 415, 422.",
          tags: ["Events"], parameters: intakeParams, requestBody: intakeBody,
          responses: {
            "200": { description: "The roster is valid.", content: jsonContent(ref("ValidateSuccess"), { ok: true, valid: true, eventId: "EV-01", guestCount: 3, errors: [], warnings: [] }) },
            ...intakeErrors,
          },
        },
      },
      "/api/events/{id}": {
        get: {
          ...idGet("getEvent", "Get a run", "The full RunView plus a flat block (status, open, headcount, closesAt, secondsRemaining, attending, declined, waitlisted, noReply, dietary, guests...). Lazily processes anything due unless tick=0.", {
            description: "The run.", content: jsonContent(ref("EventView"), { ok: true, status: "OPEN", open: true, headcount: 17, capacity: 60, closesAt: 1795002700000, secondsRemaining: 1200, attending: 9, declined: 2, waitlisted: 0, noReply: 29 }),
          }),
          parameters: [idParam, { name: "tick", in: "query", required: false, description: "Pass 0 to skip the lazy tick.", schema: { type: "string", enum: ["0", "1", "true", "false"] } }],
        },
      },
      "/api/events/{id}/final": {
        get: idGet("getFinal", "Final headcount", "While the window is open: closed=false with closesAt and secondsRemaining. Once closed: the subject and raw body of the Final headcount email plus lines, totalHeadcount, dietary and escalations parsed from it.", {
          description: "Open or closed.", content: jsonContent({ oneOf: [ref("FinalOpen"), ref("FinalClosed")] }, {
            ok: true, closed: true, subject: "[EV-01] Final headcount",
            body: "G001 | ATTENDING | 2\nG002 | DECLINED | 0\nG003 | NO_REPLY | 0\n\nTotal headcount: 2\n\nDietary requirements:\nvegan: 1\n",
            lines: [{ guestId: "G001", status: "ATTENDING", seats: 2 }, { guestId: "G002", status: "DECLINED", seats: 0 }, { guestId: "G003", status: "NO_REPLY", seats: 0 }],
            totalHeadcount: 2, dietary: { vegan: 1 }, escalations: [],
          }),
        }),
      },
      "/api/events/{id}/messages": {
        get: {
          ...idGet("getMessages", "Mail Room", "Every message of the run, oldest first: outbound emails (INITIAL, REMINDER, CLARIFY, CONFIRMED, WAITLISTED_NOTICE, FINAL_HEADCOUNT, ESCALATION) and inbound replies.", {
            description: "The messages.", content: jsonContent(ref("MessageList")),
          }),
          parameters: [
            idParam,
            { name: "direction", in: "query", required: false, schema: { type: "string", enum: ["OUT", "IN"] } },
            { name: "guest_id", in: "query", required: false, schema: { type: "string" } },
          ],
        },
      },
      "/api/events/{id}/replies": {
        post: idPost("postReply", "Submit a guest reply", "Hands a reply to the service as if it had arrived by email. Used by the demo and the grader; real replies arrive through the mailbox.", {
          description: "How the reply was handled.", content: jsonContent(ref("IngestResult"), { ok: true, matched: true, guestId: "G001", intent: "COMING", late: false, duplicate: false }),
        }, {
          required: true,
          content: { "application/json": { schema: ref("ReplyRequest"), example: { guest_id: "G001", body: "Yes, I'll be there and bringing my wife. We are both vegetarian." } } },
        }, { "400": errRef("Missing guest or body, or invalid JSON."), "413": errRef("Reply text too large."), "422": errRef("The service refused the reply."), "429": errRef("Rate limited.") }),
      },
      "/api/events/{id}/close": {
        post: idPost("closeEvent", "Close the window now", "Sends the Final headcount email immediately. Same result as the window ending.", { description: "Closed.", content: jsonContent(ref("ActionOk")) }, undefined, { "409": errRef("The run is already closed or cancelled.") }),
      },
      "/api/events/{id}/cancel": {
        post: idPost("cancelEvent", "Cancel the run", "No further emails are sent and no final email is produced.", { description: "Cancelled.", content: jsonContent(ref("ActionOk")) }, undefined, { "409": errRef("The run is already closed or cancelled.") }),
      },
      "/api/events/{id}/override": {
        post: idPost("overrideGuest", "Host override", "The host's call on a silent VIP (or anyone): count them with `seats` seats. Before close only. Recorded in the audit trail.", { description: "Recorded.", content: jsonContent(ref("ActionOk")) }, {
          required: true,
          content: { "application/json": { schema: ref("OverrideRequest"), example: { guest_id: "G004", seats: 2, reason: "Confirmed by phone" } } },
        }, { "400": errRef("guest_id missing or seats not a whole number."), "409": errRef("Not allowed (already closed, unknown guest...).") }),
      },
      "/api/worker/tick": {
        get: tickOp("tickGet", "Process due work (GET, for Vercel Cron)"),
        post: tickOp("tickPost", "Process due work"),
      },
      "/api/health": {
        get: {
          operationId: "health", summary: "Health", tags: ["System"],
          description: "Always HTTP 200. `ok` and the other fields say what is up and what is down (database, AI reader, SMTP, IMAP). Unconfigured mail is reported, not fatal.",
          responses: { "200": { description: "Health report.", content: jsonContent(ref("Health"), { ok: true, db: true, ai: true, mail: { mode: "sandbox", smtp: false, imap: false }, commit: "a1b2c3d", service: "curtain-call", time: "2026-11-29T10:00:00.000Z" }) } },
        },
      },
      "/api/ask": {
        post: {
          operationId: "ask", summary: "Ask a question about the events (read-only)", tags: ["System"],
          description: "Plain-English question answered by Gemini through three read-only lookups (list runs, get one run, get messages). Nothing it can reach changes anything. 20 questions per hour per client. If the model is unavailable the answer is `{ ok: true, resting: true, message }`, never a 500.",
          requestBody: { required: true, content: { "application/json": { schema: { type: "object", required: ["question"], properties: { question: { type: "string", maxLength: 500 } } }, example: { question: "Who is still silent?" } } } },
          responses: {
            "200": { description: "An answer with the evidence it looked at, or a resting notice.", content: { "application/json": { schema: { type: "object" }, example: { ok: true, resting: false, answer: "Two guests have not replied: Meera Iyer and Dev Malhotra.", evidence: [], model: "gemini-flash-latest", remaining: 19 } } } },
            "400": errRef("Missing, too short or too long question, or the body is not JSON."),
            "429": errRef("More than 20 questions this hour."),
            "500": errRef("Unexpected failure."),
          },
        },
      },
      "/api/ask/readings": {
        get: {
          operationId: "askReadings", summary: "What was understood from each reply (read-only)", tags: ["Events"],
          description: "Feeds the Why this number panel: for each reply the intent, seats, dietary needs, confidence and whether Gemini or the rules list read it, plus the host's hand-made decisions, from the audit log.",
          parameters: [{ name: "run", in: "query", required: true, description: "The runId (or an event id such as EV-01).", schema: { type: "string" } }],
          responses: { "200": { description: "Readings and decisions.", content: { "application/json": { schema: { type: "object" } } } }, "404": errRef("No such event."), "500": errRef("Unexpected failure.") },
        },
      },
      "/api/demo": {
        get: {
          operationId: "demoRoster", summary: "The sample show's roster (.xlsx)", tags: ["System"],
          description: "Builds and returns a 40-guest sample roster on example.com addresses. It creates nothing and sends nothing.",
          responses: { "200": { description: "An .xlsx workbook.", content: { [XLSX]: { schema: { type: "string", contentEncoding: "binary" } } } }, "500": errRef("Unexpected failure.") },
        },
      },
      "/api/openapi.json": {
        get: { operationId: "openapi", summary: "This document", tags: ["System"], responses: { "200": { description: "The OpenAPI 3.1 document.", content: { "application/json": { schema: { type: "object" } } } }, ...stdErrors() } },
      },
    },
    components: {
      schemas: schemas(),
      securitySchemes: {
        cronSecret: { type: "apiKey", in: "header", name: "x-cron-secret" },
        bearerAuth: { type: "http", scheme: "bearer" },
      },
    },
  };
}

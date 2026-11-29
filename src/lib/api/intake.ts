/**
 * Request intake for POST /api/events, /api/validate, /api/upload, /api/rosters.
 * Generous in what it accepts (multipart with any field name, raw bytes, JSON base64, query params),
 * strict and specific in what it returns. Never throws.
 */
import type { Issue, MailMode } from "@/lib/types";
import { isRecord, queryOf } from "./http";

export const MAX_UPLOAD_BYTES = 2 * 1024 * 1024;
/** Multipart framing overhead we tolerate on top of the file itself. */
const MULTIPART_OVERHEAD = 64 * 1024;
/** Base64 grows data by 4/3; JSON framing on top. */
const JSON_LIMIT = Math.ceil((MAX_UPLOAD_BYTES * 4) / 3) + 64 * 1024;
const HARD_CAP = JSON_LIMIT + MULTIPART_OVERHEAD;

export const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

const RAW_TYPES = new Set([
  XLSX_MIME,
  "application/octet-stream",
  "binary/octet-stream",
  "application/zip",
  "application/x-zip-compressed",
  "application/x-zip",
  "application/vnd.ms-excel",
  "application/vnd.ms-excel.sheet.macroenabled.12",
  "application/x-xlsx",
  "application/excel",
  "application/x-excel",
]);

export interface IntakeOk {
  ok: true;
  bytes: Uint8Array;
  filename?: string;
  mailMode?: MailMode;
  clockSpeed?: number;
}
export interface IntakeFail {
  ok: false;
  status: 400 | 413 | 415;
  message: string;
  errors: Issue[];
}
export type IntakeResult = IntakeOk | IntakeFail;

function fail(status: 400 | 413 | 415, code: string, message: string): IntakeFail {
  return { ok: false, status, message, errors: [{ severity: "error", code, sheet: "File", message }] };
}

function mimeOf(req: Request): string {
  return (req.headers.get("content-type") ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
}

function describeLimit(): string {
  return `${MAX_UPLOAD_BYTES / (1024 * 1024)} MB`;
}

function tooLarge(): IntakeFail {
  return fail(413, "TOO_LARGE", `The file is too large. The limit is ${describeLimit()}; please trim the roster and upload it again.`);
}

function limitForType(mime: string): number {
  if (mime.startsWith("multipart/")) return MAX_UPLOAD_BYTES + MULTIPART_OVERHEAD;
  if (mime.includes("json") || mime === "application/x-www-form-urlencoded") return JSON_LIMIT;
  return MAX_UPLOAD_BYTES;
}

/** Reads the body but stops as soon as `cap` bytes are exceeded (works without a Content-Length too). */
async function readCapped(req: Request, cap: number): Promise<Uint8Array | "TOO_LARGE" | "EMPTY"> {
  if (!req.body) return "EMPTY";
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      total += value.byteLength;
      if (total > cap) {
        await reader.cancel().catch(() => undefined);
        return "TOO_LARGE";
      }
      chunks.push(value);
    }
  }
  if (total === 0) return "EMPTY";
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.byteLength;
  }
  return out;
}

export function parseMailMode(v: unknown): MailMode | undefined | "INVALID" {
  if (v === undefined || v === null || v === "") return undefined;
  if (typeof v !== "string") return "INVALID";
  const s = v.trim().toLowerCase();
  if (s === "") return undefined;
  return s === "sandbox" || s === "live" ? s : "INVALID";
}

export function parseClockSpeed(v: unknown): number | undefined | "INVALID" {
  if (v === undefined || v === null || v === "") return undefined;
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v.trim()) : NaN;
  if (!Number.isFinite(n) || n <= 0 || n > 100000) return "INVALID";
  return n;
}

/** Decode base64 (standard or URL-safe, optional data: URL prefix, whitespace tolerated). null when it is not base64. */
export function decodeBase64(input: string): Uint8Array | null {
  let s = input.trim();
  const m = /^data:[^,]*,/i.exec(s);
  if (m) s = s.slice(m[0].length);
  s = s.replace(/\s+/g, "").replace(/-/g, "+").replace(/_/g, "/");
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(s)) return null;
  s = s.replace(/=+$/, "");
  if (s.length % 4 === 1) return null;
  return new Uint8Array(Buffer.from(s, "base64"));
}

function cleanFilename(v: unknown): string | undefined {
  if (typeof v !== "string") return undefined;
  const base = v.split(/[\\/]/).pop() ?? "";
  // eslint-disable-next-line no-control-regex
  const s = base.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 200);
  return s || undefined;
}

function filenameFromDisposition(req: Request): string | undefined {
  const cd = req.headers.get("content-disposition") ?? "";
  const m = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(cd);
  if (!m?.[1]) return undefined;
  try {
    return cleanFilename(decodeURIComponent(m[1]));
  } catch {
    return cleanFilename(m[1]);
  }
}

function firstString(o: Record<string, unknown>, keys: string[]): string | undefined {
  for (const k of keys) {
    const v = o[k];
    if (typeof v === "string") return v;
  }
  return undefined;
}

interface Opts {
  mailMode?: unknown;
  clockSpeed?: unknown;
  filename?: unknown;
}

function finish(bytes: Uint8Array, opts: Opts, query: URLSearchParams, fallbackName?: string): IntakeResult {
  const mm = parseMailMode(opts.mailMode ?? query.get("mail_mode") ?? query.get("mailMode"));
  if (mm === "INVALID") return fail(400, "BAD_MAIL_MODE", "mail_mode must be \"sandbox\" or \"live\".");
  const cs = parseClockSpeed(opts.clockSpeed ?? query.get("clock_speed") ?? query.get("clockSpeed"));
  if (cs === "INVALID") return fail(400, "BAD_CLOCK_SPEED", "clock_speed must be a positive number (for example 60 for a one minute per second demo clock).");
  if (bytes.byteLength === 0) return fail(400, "EMPTY_FILE", "The uploaded file is empty (0 bytes). Attach the .xlsx roster and try again.");
  if (bytes.byteLength > MAX_UPLOAD_BYTES) return tooLarge();
  const filename = cleanFilename(opts.filename) ?? cleanFilename(query.get("filename")) ?? fallbackName;
  return { ok: true, bytes, filename, mailMode: mm, clockSpeed: cs };
}

function isZip(bytes: Uint8Array): boolean {
  return bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b;
}

function fromJsonObject(o: Record<string, unknown>, query: URLSearchParams): IntakeResult {
  const b64 = firstString(o, ["file_base64", "fileBase64", "base64", "file", "data", "content"]);
  if (b64 === undefined) {
    return fail(400, "NO_FILE", "The JSON body needs a \"file_base64\" field holding the .xlsx file, base64 encoded.");
  }
  if (b64.trim() === "") return fail(400, "EMPTY_FILE", "\"file_base64\" is empty. Put the base64 of the .xlsx roster in it.");
  const bytes = decodeBase64(b64);
  if (!bytes) return fail(400, "BAD_BASE64", "\"file_base64\" is not valid base64. Encode the .xlsx file bytes (a data: URL prefix is fine).");
  return finish(bytes, { mailMode: o.mail_mode ?? o.mailMode, clockSpeed: o.clock_speed ?? o.clockSpeed, filename: o.filename ?? o.file_name ?? o.fileName }, query);
}

/** Parse any supported request into file bytes plus options, or a specific 400/413/415. */
export async function readIntake(req: Request): Promise<IntakeResult> {
  try {
    return await readIntakeUnsafe(req);
  } catch {
    return fail(400, "UNREADABLE_BODY", "The request body could not be read. Send the roster as multipart/form-data, as raw .xlsx bytes or as JSON with file_base64.");
  }
}

async function readIntakeUnsafe(req: Request): Promise<IntakeResult> {
  const query = queryOf(req);
  // Cheap query validation first so a bad option is reported even without a body.
  if (parseMailMode(query.get("mail_mode") ?? query.get("mailMode")) === "INVALID") return fail(400, "BAD_MAIL_MODE", "mail_mode must be \"sandbox\" or \"live\".");
  if (parseClockSpeed(query.get("clock_speed") ?? query.get("clockSpeed")) === "INVALID") return fail(400, "BAD_CLOCK_SPEED", "clock_speed must be a positive number (for example 60 for a one minute per second demo clock).");

  const mime = mimeOf(req);

  // Early rejection on the declared length, before reading anything.
  const declared = Number(req.headers.get("content-length"));
  if (Number.isFinite(declared) && req.headers.get("content-length") !== null) {
    if (declared === 0) return fail(400, "EMPTY_BODY", "The request body is empty. Attach the .xlsx roster as multipart/form-data, raw bytes, or JSON { \"file_base64\": \"...\" }.");
    if (declared > limitForType(mime) || declared > HARD_CAP) return tooLarge();
  }

  const body = await readCapped(req, Math.min(limitForType(mime), HARD_CAP));
  if (body === "TOO_LARGE") return tooLarge();
  if (body === "EMPTY") return fail(400, "EMPTY_BODY", "The request body is empty. Attach the .xlsx roster as multipart/form-data, raw bytes, or JSON { \"file_base64\": \"...\" }.");

  if (mime.startsWith("multipart/form-data")) return fromMultipart(req, body, mime, query);

  if (mime.includes("json")) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body));
    } catch {
      return fail(400, "BAD_JSON", "The request body is not valid JSON. Expected { \"file_base64\": \"<base64 of the .xlsx>\" }.");
    }
    if (!isRecord(parsed)) return fail(400, "BAD_JSON", "The JSON body must be an object like { \"file_base64\": \"<base64 of the .xlsx>\" }.");
    return fromJsonObject(parsed, query);
  }

  if (RAW_TYPES.has(mime)) return finish(body, {}, query, filenameFromDisposition(req));

  if (mime === "" || mime === "application/x-www-form-urlencoded") {
    // curl --data-binary without a header sends no type or the form type. Real xlsx bytes are a zip: accept them.
    if (isZip(body)) return finish(body, {}, query, filenameFromDisposition(req));
    if (mime === "application/x-www-form-urlencoded") {
      const params = new URLSearchParams(new TextDecoder().decode(body));
      const b64 = params.get("file_base64") ?? params.get("file");
      if (b64) return fromJsonObject({ file_base64: b64, mail_mode: params.get("mail_mode") ?? undefined, clock_speed: params.get("clock_speed") ?? undefined }, query);
    }
    if (mime === "") {
      // No type at all: tolerate JSON sent without a header.
      const text = new TextDecoder().decode(body.subarray(0, 1)).trim();
      if (text === "{") {
        try {
          const parsed: unknown = JSON.parse(new TextDecoder().decode(body));
          if (isRecord(parsed)) return fromJsonObject(parsed, query);
        } catch {
          return fail(400, "BAD_JSON", "The request body is not valid JSON. Expected { \"file_base64\": \"<base64 of the .xlsx>\" }.");
        }
      }
    }
  }

  return fail(
    415,
    "UNSUPPORTED_MEDIA_TYPE",
    `Content-Type "${mime || "(none)"}" is not supported. Send the roster as multipart/form-data, as ${XLSX_MIME}, as application/octet-stream, or as application/json with file_base64.`,
  );
}

async function fromMultipart(req: Request, body: Uint8Array, mime: string, query: URLSearchParams): Promise<IntakeResult> {
  void mime;
  let form: FormData;
  try {
    form = await new Response(body as BodyInit, { headers: { "content-type": req.headers.get("content-type") ?? "" } }).formData();
  } catch {
    return fail(400, "BAD_MULTIPART", "The multipart/form-data body could not be read. Check the boundary and send the file as a form field.");
  }
  let file: { bytes: Uint8Array; name?: string } | null = null;
  let sawEmptyFile = false;
  const fields: Record<string, string> = {};
  for (const [key, value] of form.entries()) {
    if (typeof value === "string") {
      if (!(key in fields)) fields[key] = value;
      continue;
    }
    if (file || sawEmptyFile) continue;
    const buf = new Uint8Array(await value.arrayBuffer());
    if (buf.byteLength === 0) {
      sawEmptyFile = true;
      continue;
    }
    file = { bytes: buf, name: cleanFilename(value.name) };
  }
  const opts: Opts = { mailMode: fields.mail_mode ?? fields.mailMode, clockSpeed: fields.clock_speed ?? fields.clockSpeed, filename: fields.filename };
  if (file) {
    if (file.bytes.byteLength > MAX_UPLOAD_BYTES) return tooLarge();
    return finish(file.bytes, opts, query, file.name);
  }
  if (sawEmptyFile) return fail(400, "EMPTY_FILE", "The uploaded file is empty (0 bytes). Attach the .xlsx roster and try again.");
  const b64 = fields.file_base64 ?? fields.fileBase64 ?? fields.base64;
  if (b64 !== undefined) return fromJsonObject({ file_base64: b64, ...opts }, query);
  return fail(400, "NO_FILE", "No file was found in the multipart upload. Attach the .xlsx roster as a form file field (any field name works).");
}

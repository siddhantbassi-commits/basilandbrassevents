import { describe, expect, it } from "vitest";
import { MAX_UPLOAD_BYTES, decodeBase64, readIntake } from "@/lib/api/intake";
import { BASE, FAKE_XLSX, XLSX_TYPE, multipartWith, post } from "./helpers";

const b64 = (b: Uint8Array) => Buffer.from(b).toString("base64");

async function intake(req: Request) {
  return readIntake(req);
}

describe("intake: accepted shapes", () => {
  it("multipart with an arbitrary field name takes the first file part", async () => {
    for (const field of ["file", "upload", "roster", "xlsx", "whatever_123"]) {
      const r = await intake(post("/api/events", { body: multipartWith(field, FAKE_XLSX, "my.xlsx") }));
      expect(r.ok).toBe(true);
      if (r.ok) {
        expect(Array.from(r.bytes)).toEqual(Array.from(FAKE_XLSX));
        expect(r.filename).toBe("my.xlsx");
      }
    }
  });

  it("multipart text fields mail_mode and clock_speed are read", async () => {
    const r = await intake(post("/api/events", { body: multipartWith("file", FAKE_XLSX, "a.xlsx", { mail_mode: "sandbox", clock_speed: "60" }) }));
    expect(r).toMatchObject({ ok: true, mailMode: "sandbox", clockSpeed: 60 });
  });

  it("multipart: first file wins and later files are ignored", async () => {
    const form = new FormData();
    form.append("a", new File([FAKE_XLSX as BlobPart], "first.xlsx"));
    form.append("b", new File([new Uint8Array([9, 9, 9])], "second.xlsx"));
    const r = await intake(post("/api/events", { body: form }));
    expect(r.ok && r.filename).toBe("first.xlsx");
  });

  it.each([XLSX_TYPE, "application/octet-stream", "application/zip", "application/vnd.ms-excel", `${XLSX_TYPE}; charset=binary`])("raw body with content-type %s", async (type) => {
    const r = await intake(post("/api/events", { body: FAKE_XLSX, type }));
    expect(r.ok).toBe(true);
  });

  it("raw zip bytes without a content-type or with the form type (curl --data-binary) are accepted", async () => {
    expect((await intake(post("/api/events", { body: FAKE_XLSX }))).ok).toBe(true);
    expect((await intake(post("/api/events", { body: FAKE_XLSX, type: "application/x-www-form-urlencoded" }))).ok).toBe(true);
  });

  it("JSON file_base64, with options in the body", async () => {
    const r = await intake(post("/api/events", { type: "application/json", body: JSON.stringify({ file_base64: b64(FAKE_XLSX), mail_mode: "sandbox", clock_speed: 120, filename: "x.xlsx" }) }));
    expect(r).toMatchObject({ ok: true, mailMode: "sandbox", clockSpeed: 120, filename: "x.xlsx" });
  });

  it("JSON tolerates a data: URL prefix, URL-safe base64, whitespace and missing padding", async () => {
    const wide = new Uint8Array(100).map((_, i) => (i * 7) % 256);
    wide[0] = 0xfb; wide[1] = 0xff;
    const std = b64(wide);
    const urlsafe = std.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    for (const s of [`data:application/vnd.openxmlformats-officedocument.spreadsheetml.sheet;base64,${std}`, urlsafe, std.replace(/(.{20})/g, "$1\n")]) {
      const r = await intake(post("/api/events", { type: "application/json", body: JSON.stringify({ file_base64: s }) }));
      expect(r.ok).toBe(true);
      if (r.ok) expect(Array.from(r.bytes)).toEqual(Array.from(wide));
    }
  });

  it("query parameters ?mail_mode= and ?clock_speed=", async () => {
    const r = await intake(post("/api/events?mail_mode=SANDBOX&clock_speed=60", { body: FAKE_XLSX, type: "application/octet-stream" }));
    expect(r).toMatchObject({ ok: true, mailMode: "sandbox", clockSpeed: 60 });
  });

  it("the body option wins over the query option", async () => {
    const r = await intake(post("/api/events?clock_speed=5", { type: "application/json", body: JSON.stringify({ file_base64: b64(FAKE_XLSX), clock_speed: 10 }) }));
    expect(r).toMatchObject({ ok: true, clockSpeed: 10 });
  });

  it("exactly 2 MB is accepted", async () => {
    const big = new Uint8Array(MAX_UPLOAD_BYTES);
    big[0] = 0x50; big[1] = 0x4b;
    const r = await intake(post("/api/events", { body: big, type: "application/octet-stream" }));
    expect(r.ok).toBe(true);
  });
});

describe("intake: rejections", () => {
  it("empty raw body is 400", async () => {
    for (const type of ["application/octet-stream", XLSX_TYPE, "text/plain", undefined]) {
      const r = await intake(post("/api/events", { body: new Uint8Array(0), type }));
      expect(r).toMatchObject({ ok: false, status: 400 });
    }
  });

  it("no body at all is 400", async () => {
    const r = await intake(post("/api/events"));
    expect(r).toMatchObject({ ok: false, status: 400 });
  });

  it("an empty file part is 400 with a clear message", async () => {
    const r = await intake(post("/api/events", { body: multipartWith("file", new Uint8Array(0), "empty.xlsx") }));
    expect(r).toMatchObject({ ok: false, status: 400 });
    expect(!r.ok && r.message).toMatch(/empty/i);
  });

  it("multipart without a file part is 400", async () => {
    const form = new FormData();
    form.append("mail_mode", "sandbox");
    const r = await intake(post("/api/events", { body: form }));
    expect(r).toMatchObject({ ok: false, status: 400 });
    expect(!r.ok && r.message).toMatch(/no file/i);
  });

  it("a broken multipart body is 400", async () => {
    const r = await intake(post("/api/events", { body: "not really multipart", type: "multipart/form-data; boundary=zzz" }));
    expect(r).toMatchObject({ ok: false, status: 400 });
  });

  it.each(["text/plain", "image/png", "text/html", "application/pdf", "application/xml"])("wrong content-type %s is 415", async (type) => {
    const r = await intake(post("/api/events", { body: "hello", type }));
    expect(r).toMatchObject({ ok: false, status: 415 });
    expect(!r.ok && r.message).toContain(type);
  });

  it("non-zip bytes with no content-type are 415", async () => {
    const r = await intake(post("/api/events", { body: new Uint8Array([1, 2, 3, 4]) }));
    expect(r).toMatchObject({ ok: false, status: 415 });
  });

  it("JSON garbage, arrays, and missing fields are 400", async () => {
    for (const body of ["{not json", "[1,2,3]", "\"str\"", "{}", "{\"other\":1}"]) {
      const r = await intake(post("/api/events", { type: "application/json", body }));
      expect(r).toMatchObject({ ok: false, status: 400 });
    }
  });

  it("empty or invalid base64 is 400", async () => {
    for (const s of ["", "   ", "!!!not base64!!!", "abc$def"]) {
      const r = await intake(post("/api/events", { type: "application/json", body: JSON.stringify({ file_base64: s }) }));
      expect(r).toMatchObject({ ok: false, status: 400 });
    }
  });

  it("invalid mail_mode and clock_speed are 400 (query and body)", async () => {
    for (const q of ["mail_mode=nope", "clock_speed=abc", "clock_speed=-5", "clock_speed=0", "clock_speed=1e9"]) {
      const r = await intake(post(`/api/events?${q}`, { body: FAKE_XLSX, type: "application/octet-stream" }));
      expect(r, q).toMatchObject({ ok: false, status: 400 });
    }
    const r = await intake(post("/api/events", { type: "application/json", body: JSON.stringify({ file_base64: b64(FAKE_XLSX), mail_mode: "bogus" }) }));
    expect(r).toMatchObject({ ok: false, status: 400 });
  });

  it("over 2 MB raw is 413 by the real byte count even without Content-Length", async () => {
    const big = new Uint8Array(MAX_UPLOAD_BYTES + 1);
    big[0] = 0x50; big[1] = 0x4b;
    const stream = new ReadableStream<Uint8Array>({ start(c) { c.enqueue(big); c.close(); } });
    const req = new Request(`${BASE}/api/events`, { method: "POST", headers: { "content-type": "application/octet-stream" }, body: stream, duplex: "half" } as RequestInit);
    expect(req.headers.get("content-length")).toBeNull();
    const r = await intake(req);
    expect(r).toMatchObject({ ok: false, status: 413 });
  });

  it("over 2 MB in a multipart file is 413", async () => {
    const big = new Uint8Array(MAX_UPLOAD_BYTES + 1);
    const r = await intake(post("/api/events", { body: multipartWith("file", big) }));
    expect(r).toMatchObject({ ok: false, status: 413 });
  });

  it("over 2 MB decoded from JSON base64 is 413", async () => {
    const big = new Uint8Array(MAX_UPLOAD_BYTES + 1);
    const r = await intake(post("/api/events", { type: "application/json", body: JSON.stringify({ file_base64: b64(big) }) }));
    expect(r).toMatchObject({ ok: false, status: 413 });
  });

  it("Content-Length is checked early: a lying huge length is 413 without reading the stream", async () => {
    let pulled = false;
    const stream = new ReadableStream<Uint8Array>({ pull() { pulled = true; throw new Error("body must not be read"); } }, { highWaterMark: 0 });
    const req = new Request(`${BASE}/api/events`, {
      method: "POST",
      headers: { "content-type": "application/octet-stream", "content-length": String(50 * 1024 * 1024) },
      body: stream,
      duplex: "half",
    } as RequestInit);
    const r = await intake(req);
    expect(r).toMatchObject({ ok: false, status: 413 });
    expect(pulled).toBe(false);
  });

  it("errors carry an Issue list", async () => {
    const r = await intake(post("/api/events", { type: "application/json", body: "{" }));
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.errors.length).toBeGreaterThan(0);
      expect(r.errors[0]).toMatchObject({ severity: "error", sheet: "File" });
      expect(r.errors[0]?.message.length).toBeGreaterThan(10);
    }
  });
});

describe("decodeBase64", () => {
  it("round trips and rejects junk", () => {
    expect(Array.from(decodeBase64("AQID") ?? [])).toEqual([1, 2, 3]);
    expect(decodeBase64("a")).toBeNull();
    expect(decodeBase64("@@@@")).toBeNull();
  });
});

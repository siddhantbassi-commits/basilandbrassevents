/** HTTP client for the grader simulator: fetch with timeouts, 429 back-off, and safe JSON access. */

export type Json = null | boolean | number | string | Json[] | { [k: string]: Json };
export type Obj = Record<string, unknown>;

export interface Resp {
  status: number;
  headers: Headers;
  text: string;
  json: unknown;
  ms: number;
}

export interface ReqInit {
  headers?: Record<string, string>;
  body?: BodyInit | null;
  timeoutMs?: number;
}

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export function isObj(v: unknown): v is Obj {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
export function obj(v: unknown): Obj {
  return isObj(v) ? v : {};
}
export function arr(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}
export function str(v: unknown): string {
  return typeof v === "string" ? v : "";
}
export function num(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) ? v : NaN;
}

export class Api {
  /** Number of 429 responses that were waited out. */
  retried429 = 0;
  netRetries = 0;
  requests = 0;

  /** Sends a fresh random x-forwarded-for per request so a per-address upload limit does not throttle the whole run (local servers only). */
  spoofIp: boolean;

  constructor(public readonly base: string, private readonly verbose = false, spoofIp?: boolean) {
    this.spoofIp = spoofIp ?? /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/i.test(base);
  }

  url(path: string): string {
    return this.base.replace(/\/+$/, "") + path;
  }

  /** One request. Retries on 429 (honouring Retry-After). Never throws: a network failure is status 0. */
  async send(method: string, path: string, init: ReqInit = {}): Promise<Resp> {
    for (let attempt = 0; ; attempt++) {
      const r = await this.once(method, path, init);
      // A dropped connection on a read is retried (up to 3 times): the case is judged on what the server answers, not on a
      // flaky link between this machine and the host. Every retry is counted and printed in the summary.
      if (r.status === 0 && method === "GET" && attempt < 3) {
        this.netRetries++;
        if (this.verbose) console.log(`  (network drop on GET ${path}, retrying)`);
        await sleep(1200 * (attempt + 1));
        continue;
      }
      if (r.status === 429 && attempt < 8) {
        this.retried429++;
        const ra = Number(r.headers.get("retry-after"));
        const wait = Math.min(30_000, Math.max(1500, Number.isFinite(ra) && ra > 0 ? ra * 1000 : 5000));
        if (this.verbose) console.log(`  (429 on ${method} ${path}, waiting ${wait} ms)`);
        await sleep(wait);
        continue;
      }
      return r;
    }
  }

  private async once(method: string, path: string, init: ReqInit): Promise<Resp> {
    const started = Date.now();
    this.requests++;
    try {
      const res = await fetch(this.url(path), {
        method,
        headers: this.spoofIp ? { "x-forwarded-for": `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${1 + Math.floor(Math.random() * 250)}`, ...(init.headers ?? {}) } : init.headers,
        body: init.body ?? undefined,
        signal: AbortSignal.timeout(init.timeoutMs ?? 60_000),
        redirect: "manual",
      });
      const text = await res.text();
      let json: unknown = undefined;
      try {
        json = text ? JSON.parse(text) : undefined;
      } catch {
        json = undefined;
      }
      return { status: res.status, headers: res.headers, text, json, ms: Date.now() - started };
    } catch (e) {
      return { status: 0, headers: new Headers(), text: `network error: ${e instanceof Error ? e.message : String(e)}`, json: undefined, ms: Date.now() - started };
    }
  }

  get(path: string, init: ReqInit = {}): Promise<Resp> {
    return this.send("GET", path, init);
  }

  postJson(path: string, body: unknown, init: ReqInit = {}): Promise<Resp> {
    return this.send("POST", path, { ...init, headers: { "content-type": "application/json", ...(init.headers ?? {}) }, body: JSON.stringify(body) });
  }

  /** Multipart upload; the field name is arbitrary on purpose. */
  uploadMultipart(path: string, bytes: Uint8Array, opts: { field?: string; filename?: string; type?: string; fields?: Record<string, string> } = {}): Promise<Resp> {
    const form = new FormData();
    for (const [k, v] of Object.entries(opts.fields ?? {})) form.append(k, v);
    form.append(opts.field ?? "roster", new Blob([bytes as BlobPart], { type: opts.type ?? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), opts.filename ?? "roster.xlsx");
    return this.send("POST", path, { body: form });
  }
}

/** Tiny assertion collector: every check is recorded (pass or fail) and nothing throws. */

export interface CheckResult {
  name: string;
  ok: boolean;
  detail: string;
}

export class Checks {
  readonly items: CheckResult[] = [];
  readonly notes: string[] = [];

  ok(name: string, cond: boolean, detail = ""): boolean {
    this.items.push({ name, ok: cond, detail: cond ? "" : detail });
    return cond;
  }

  eq<T>(name: string, actual: T, expected: T): boolean {
    const a = JSON.stringify(actual);
    const e = JSON.stringify(expected);
    return this.ok(name, a === e, `expected ${e}, got ${a}`);
  }

  note(text: string): void {
    this.notes.push(text);
  }

  get failures(): CheckResult[] {
    return this.items.filter((i) => !i.ok);
  }
  get passed(): boolean {
    return this.failures.length === 0 && this.items.length > 0;
  }
}

export interface CaseResult {
  group: "health" | "valid" | "exceptions";
  id: string;
  title: string;
  passed: boolean;
  ms: number;
  checks: number;
  failures: string[];
  notes: string[];
}

export function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

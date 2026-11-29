import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const SCRIPT = path.resolve(__dirname, "../../scripts/secret-scan.mjs");
const dirs: string[] = [];

/** The fakes are assembled at runtime so this test file itself passes the scan. */
const FAKES: Record<string, string> = {
  "google-aiza.ts": `const k = "${"AI" + "za"}${"Sy" + "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r"}";`,
  "google-aq.ts": `const k = "${"AQ" + "."}${"A" + "b3Cd4Ef5Gh6Ij7Kl8Mn9Op0Qr1St2Uv3Wx4Yz5Ab6C"}";`,
  "sk.ts": `const k = "${"sk" + "-"}${"proj" + "abcdefghijklmnopqrstuvwxyz0123456789"}";`,
  "anthropic.ts": `const k = "${"sk" + "-ant-"}${"api03" + "-abcdefghijklmnopqrstuvwxyz_0123456789"}";`,
  "key.pem": `${"-----BEGIN " + "PRIVATE KEY-----"}\nMIIEvQIBADANBg\n${"-----END " + "PRIVATE KEY-----"}\n`,
  "rsa.pem": `${"-----BEGIN RSA " + "PRIVATE KEY-----"}\nabc\n`,
  "smtp.txt": `${"SMTP_APP_" + "PASSWORD"}="kqzp wnvd rhtm yclx"`,
  "smtp-ts.ts": `const env = { ${"SMTP_APP_" + "PASSWORD"}: "kqzpwnvdrhtmyclx" };`,
  "gemini-ts.ts": `process.env.${"GEMINI_API_" + "KEY"} = "Zq8xK2mP9vLwRt5Y";`,
  "smtp2.txt": `${"SMTP_APP_" + "PASSWORD"}=hunter2hunter2`,
  "gemini.txt": `${"GEMINI_API_" + "KEY"}=notarealvalue123`,
  "jwt.ts": `const t = "${"ey" + "Jhbgcio"}iJIUzI1NiJ9.${"ey" + "Jyb2xl"}IjoiYW5vbiJ9.c2lnbmF0dXJlMTIzNDU2Nzg5MA";`,
  "db.ts": `const url = "${"postgres" + "://"}app_user:Zq8xK2mP9vLw@db.internal.example:5432/app";`,
  "db2.ts": `const url = "${"postgresql" + "://"}svc:S3cr3tPassw0rd@aws-0-eu.pooler.supabase.com:6543/postgres";`,
};

const CLEAN: Record<string, string> = {
  "readme.md": ["Set SMTP_USER and the app password in your environment.", "SMTP_APP_" + "PASSWORD=", "GEMINI_API_" + "KEY=", ""].join("\n"),
  "example.env.txt": ["SMTP_APP_" + "PASSWORD=<your app password>", "GEMINI_API_" + "KEY=your-key-here", "SMTP_APP_" + "PASSWORD=$" + "{SMTP_APP_PASSWORD}", "GEMINI_API_" + "KEY=xxxxxxxx", ""].join("\n"),
  "code.ts": ["const key = process.env.GEMINI_API_" + "KEY;", "const db = 'postgres" + "://user:password@localhost:5432/db';", "const d = 'postgres" + "://postgres:postgres@localhost/x';", "const tail = 'task-list-item and ask-me-anything';", ""].join("\n"),
  "lorem.txt": "AIza is a prefix people mention. So is sk- and eyJ in prose, and AQ.A too.\n",
  "sheet.md": "| id | name |\n| G001 | Asha |\n",
  "fixtures.ts": [
    `getEnv({ ${"SMTP_APP_" + "PASSWORD"}: "p" });`,
    `getEnv({ ${"SMTP_APP_" + "PASSWORD"}: "x" });`,
    `getEnv({ ${"SMTP_APP_" + "PASSWORD"}: "abcd efgh ijkl mnop" });`,
    `getEnv({ ${"SMTP_APP_" + "PASSWORD"}: 'changeme' });`,
    `getEnv({ ${"SMTP_APP_" + "PASSWORD"}: "your-app-password" });`,
    `process.env.${"GEMINI_API_" + "KEY"} = prev;`,
    `lines.filter((l) => !l.startsWith("${"SMTP_APP_" + "PASSWORD"}="));`,
    `const a = "${"postgres" + "://"}u:p@h/db";`,
    `const b = "${"postgres" + "://"}u:p@localhost:5432/db";`,
    `const c = "${"postgres" + "://"}admin:Zq8xK2mP9vLw@db.example.com/db";`,
    `const d = "${"postgresql" + "://"}admin:Zq8xK2mP9vLw@localhost/db";`,
  ].join("\n"),
  "allowed.ts": `const k = "${"AI" + "za"}${"Sy" + "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r"}"; // secret-scan:ignore`,
};

function scan(files: Record<string, string>) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "secret-scan-"));
  dirs.push(dir);
  for (const [name, content] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), content);
  const r = spawnSync(process.execPath, [SCRIPT, "--root", dir], { encoding: "utf8" });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
}

afterAll(() => {
  for (const d of dirs) fs.rmSync(d, { recursive: true, force: true });
});

describe("secret-scan", () => {
  it.each(Object.keys(FAKES))("catches a planted fake in %s", (name) => {
    const r = scan({ [name]: FAKES[name] as string });
    expect(r.status).toBe(1);
    expect(r.out).toContain(name);
  });

  it("passes clean files, placeholders and documentation", () => {
    const r = scan(CLEAN);
    expect(r.out).toContain("nothing suspicious");
    expect(r.status).toBe(0);
  });

  it("placeholder rules: short values, example hosts and known placeholders pass; long real-looking values do not", () => {
    expect(scan({ "fixtures.ts": CLEAN["fixtures.ts"] as string }).status).toBe(0);
    for (const planted of [
      `${"SMTP_APP_" + "PASSWORD"}: "kqzpwnvdrhtmyclx"`,
      `${"SMTP_APP_" + "PASSWORD"}='kqzp wnvd rhtm yclx'`,
      `${"GEMINI_API_" + "KEY"}: "Zq8xK2mP9vLwRt5Y"`,
      `"${"postgres" + "://"}admin:Zq8xK2mP9vLw@db.prod-host.io/db"`,
      `"${"postgres" + "://"}admin:Zq8xK2mP9vLw@example.com.evil.io/db"`,
    ]) {
      expect(scan({ "planted.ts": planted }).status, planted.slice(0, 40)).toBe(1);
    }
  });

  it("reports every file and never prints a secret in full", () => {
    const r = scan(FAKES);
    expect(r.status).toBe(1);
    for (const name of Object.keys(FAKES)) expect(r.out).toContain(name);
    expect(r.out).not.toContain("hunter2hunter2");
    expect(r.out).not.toContain("Zq8xK2mP9vLw");
    expect(r.out).not.toContain("S3cr3tPassw0rd");
  });

  it("reports the line number", () => {
    const r = scan({ "multi.ts": `line one\nline two\n${FAKES["sk.ts"]}\n` });
    expect(r.out).toMatch(/multi\.ts:3 /);
  });

  it("ignores env files that git would ignore, but scans .env.example", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "secret-scan-"));
    dirs.push(dir);
    fs.writeFileSync(path.join(dir, ".env.local"), FAKES["gemini.txt"] as string);
    fs.mkdirSync(path.join(dir, "node_modules"));
    fs.writeFileSync(path.join(dir, "node_modules", "x.js"), FAKES["sk.ts"] as string);
    const ok = spawnSync(process.execPath, [SCRIPT, "--root", dir], { encoding: "utf8" });
    expect(ok.status).toBe(0);
    fs.writeFileSync(path.join(dir, ".env.example"), FAKES["gemini.txt"] as string);
    const bad = spawnSync(process.execPath, [SCRIPT, "--root", dir], { encoding: "utf8" });
    expect(bad.status).toBe(1);
  });

  it("skips binary files without crashing", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "secret-scan-"));
    dirs.push(dir);
    fs.writeFileSync(path.join(dir, "blob.dat"), Buffer.from([0, 1, 2, 0, 255, 254]));
    fs.writeFileSync(path.join(dir, "img.png"), Buffer.from("AIza" + "x".repeat(40)));
    expect(spawnSync(process.execPath, [SCRIPT, "--root", dir], { encoding: "utf8" }).status).toBe(0);
  });
});

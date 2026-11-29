// Stores the Gmail app password in .env.local without ever showing it. Run: node scripts/set-mail-password.mjs
import fs from "node:fs";
import readline from "node:readline";

const file = ".env.local";
const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
rl._writeToOutput = (s) => { if (s.includes("Paste")) process.stdout.write(s); else if (s === "\r\n" || s === "\n") process.stdout.write(s); else process.stdout.write("*"); };
rl.question("Paste the 16-character app password (hidden), then press Enter: ", (answer) => {
  rl.close();
  const pw = answer.replace(/\s+/g, "");
  if (pw.length < 12) { console.error("\nThat looks too short. Nothing saved."); process.exit(1); }
  const lines = fs.readFileSync(file, "utf8").split("\n").filter((l) => !l.startsWith("SMTP_APP_PASSWORD="));
  while (lines.length && lines[lines.length - 1] === "") lines.pop();
  lines.push(`SMTP_APP_PASSWORD=${pw}`, "");
  fs.writeFileSync(file, lines.join("\n"), { mode: 0o600 });
  console.log(`\nSaved (${pw.length} characters). Nothing was displayed.`);
});

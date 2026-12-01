/**
 * Turns a recording made by scripts/record-demo.ts (a folder of screencast frames plus a manifest) into a sharp H.264 MP4,
 * using only what ships with macOS (Swift and AVFoundation, no downloads). The MP4 is not fragmented and has its index first.
 *
 *   npx tsx scripts/frames-to-mp4.ts <manifest.json> <out.mp4> [options]
 *     --start 1.2            drop everything before this second
 *     --end 90               stop at this second
 *     --cut 12-15.5          drop this span (jump cut); repeatable
 *     --drop-scene name      drop a whole scene (scenes are the "scene:" marks in the manifest); repeatable
 *     --speed 20-30:2        play this span at 2x; repeatable
 *     --fps 30  --width 1920 --height 1080  --mbps 8  --quality 0.9 (0 to 1; the encoder's own quality target)
 *     --keep-waits           do not apply the recorder's own jump cuts and speed-ups (page loads, network waits, tab switches)
 *     --list                 print the marks and scenes with their times, then exit
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

type Mark = { t: number; label: string };
const args = process.argv.slice(2);
const pos: string[] = [];
const opt = { start: 0, end: Infinity, cuts: [] as [number, number][], drops: [] as string[], speeds: [] as [number, number, number][], fps: 30, width: 1920, height: 1080, mbps: 8, quality: 0.8, list: false };
for (let i = 0; i < args.length; i++) {
  const a = args[i]!;
  if (a === "--start") opt.start = Number(args[++i]);
  else if (a === "--end") opt.end = Number(args[++i]);
  else if (a === "--cut") { const [x, y] = args[++i]!.split("-").map(Number); opt.cuts.push([x!, y!]); }
  else if (a === "--drop-scene") opt.drops.push(args[++i]!);
  else if (a === "--speed") { const [r, k] = args[++i]!.split(":"); const [x, y] = r!.split("-").map(Number); opt.speeds.push([x!, y!, Number(k)]); }
  else if (a === "--fps") opt.fps = Number(args[++i]);
  else if (a === "--width") opt.width = Number(args[++i]);
  else if (a === "--height") opt.height = Number(args[++i]);
  else if (a === "--mbps") opt.mbps = Number(args[++i]);
  else if (a === "--quality") opt.quality = Number(args[++i]);
  else if (a === "--list") opt.list = true;
  else if (a === "--keep-waits") continue;
  else pos.push(a);
}
const manifestPath = path.resolve(pos[0] ?? "docs/demo/_rec-full.json");
const out = path.resolve(pos[1] ?? "docs/demo/basilandbrassevents-demo-full.mp4");
const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as { dir: string; frames: { t: number; file: string }[]; marks?: Mark[]; cuts?: [number, number][]; speeds?: [number, number, number][] };
// the screencast only emits a frame when the picture changes, so the real end of the video is the recorder's "done" mark
const lastFrameT = manifest.frames.at(-1)!.t;
const lastT = Math.max(lastFrameT, (manifest.marks ?? []).find((m) => m.label === "done")?.t ?? 0);
const marks = manifest.marks ?? [];
const scenes = marks.filter((m) => m.label.startsWith("scene:")).map((m, i, all) => ({ name: m.label.slice(6), from: m.t, to: all[i + 1]?.t ?? lastT }));

if (opt.list) {
  for (const m of marks) console.log(`${m.t.toFixed(1).padStart(7)}s  ${m.label}`);
  console.log("scenes:", scenes.map((s) => `${s.name} ${s.from.toFixed(1)}-${s.to.toFixed(1)}`).join(" | "), `| total ${lastT.toFixed(1)}s`);
  process.exit(0);
}

// build the kept spans, then split them at speed boundaries
const end = Math.min(opt.end, lastT);
const keepWaits = args.includes("--keep-waits");
const allSpeeds = [...(keepWaits ? [] : manifest.speeds ?? []), ...opt.speeds];
const hookAt = marks.find((m) => m.label === "scene:hook")?.t ?? 0; // the first shot: everything before it is the blank lead-in
if (!args.includes("--start")) opt.start = hookAt;
const dropped: [number, number][] = [...(keepWaits ? [] : manifest.cuts ?? []), ...opt.cuts, ...opt.drops.map((n) => { const s = scenes.find((x) => x.name === n); if (!s) throw new Error(`no scene ${n}`); return [s.from, s.to] as [number, number]; })];
let spans: [number, number][] = [[opt.start, end]];
for (const [a, b] of dropped) spans = spans.flatMap(([x, y]): [number, number][] => (b <= x || a >= y ? [[x, y]] : [[x, Math.max(x, a)], [Math.min(y, b), y]])).filter(([x, y]) => y - x > 0.02);
const segments: { from: number; to: number; speed: number }[] = [];
for (const [x, y] of spans) {
  const cuts = new Set<number>([x, y]);
  for (const [a, b] of allSpeeds) { if (a > x && a < y) cuts.add(a); if (b > x && b < y) cuts.add(b); }
  const pts = [...cuts].sort((p, q) => p - q);
  for (let i = 0; i + 1 < pts.length; i++) {
    const mid = (pts[i]! + pts[i + 1]!) / 2;
    const sp = allSpeeds.find(([a, b]) => mid >= a && mid < b)?.[2] ?? 1;
    segments.push({ from: pts[i]!, to: pts[i + 1]!, speed: sp });
  }
}
const total = segments.reduce((s, g) => s + (g.to - g.from) / g.speed, 0);

const here = path.dirname(path.resolve(process.argv[1]!));
const binDir = path.join(path.dirname(manifestPath), "_bin");
fs.mkdirSync(binDir, { recursive: true });
const bin = path.join(binDir, "frames-to-mp4");
if (!fs.existsSync(bin) || fs.statSync(bin).mtimeMs < fs.statSync(path.join(here, "frames-to-mp4.swift")).mtimeMs) {
  console.log("Compiling the encoder (once)...");
  execFileSync("swiftc", ["-O", "-suppress-warnings", path.join(here, "frames-to-mp4.swift"), "-o", bin], { stdio: "inherit" });
}
const plan = { dir: path.resolve(manifest.dir), out, width: opt.width, height: opt.height, fps: opt.fps, bitrate: Math.round(opt.mbps * 1_000_000), quality: opt.quality, frames: manifest.frames, segments };
const planPath = path.join(binDir, "plan.json");
fs.writeFileSync(planPath, JSON.stringify(plan));
console.log(`Encoding ${total.toFixed(1)} s at ${opt.width}x${opt.height}, ${opt.fps} fps, ${opt.mbps} Mbps...`);
execFileSync(bin, [planPath], { stdio: "inherit" });
console.log(`Saved ${out} (${(fs.statSync(out).size / 1048576).toFixed(1)} MB)`);

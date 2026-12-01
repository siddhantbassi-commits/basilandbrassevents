/**
 * Converts the demo recording (WebM) to MP4 (H.264) using only the Chrome already installed: the file is played in a page and
 * re-encoded by the browser's own MediaRecorder, in real time (about as long as the video). No downloads, no extra tools.
 *   npx tsx scripts/webm-to-mp4.ts [in.webm] [out.mp4]
 */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";

// usage: npx tsx scripts/webm-to-mp4.ts [in.webm] [out.mp4] [--cut 86-91.5] ...  (each --cut drops that span of seconds: a jump cut)
const args = process.argv.slice(2);
const cuts: [number, number][] = [];
const positional: string[] = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--cut" && args[i + 1]) { const [a, b] = args[++i]!.split("-").map(Number); if (Number.isFinite(a) && Number.isFinite(b) && b > a!) cuts.push([a!, b!]); }
  else positional.push(args[i]!);
}
const input = path.resolve(positional[0] ?? "docs/demo/basilandbrassevents-demo.webm");
const output = path.resolve(positional[1] ?? "docs/demo/basilandbrassevents-demo.mp4");

const PAGE = `<!doctype html><meta charset="utf-8"><body style="margin:0;background:#000">
<video id="v" src="/v.webm" muted playsinline style="width:1600px;height:900px"></video>
<script>
window.__convert = async (cuts) => {
  const v = document.getElementById("v");
  await new Promise((r) => { if (v.readyState >= 3) r(); else v.addEventListener("canplaythrough", r, { once: true }); });
  const candidates = ["video/mp4;codecs=avc1.640028", "video/mp4;codecs=avc1.4d0028", "video/mp4;codecs=avc1", "video/mp4"];
  const mime = candidates.find((m) => MediaRecorder.isTypeSupported(m));
  if (!mime) return { error: "This Chrome cannot encode MP4 (H.264). Supported: none of " + candidates.join(", ") };
  const stream = v.captureStream(25);
  const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 5_000_000 });
  const chunks = [];
  rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
  const done = new Promise((r) => { rec.onstop = r; });
  rec.start(1000);
  v.currentTime = 0;
  await v.play();
  // jump cuts: skip the listed spans while recording
  const jumper = setInterval(() => { for (const [a, b] of cuts) if (v.currentTime >= a && v.currentTime < b) v.currentTime = b; }, 25);
  await new Promise((r) => v.addEventListener("ended", r, { once: true }));
  clearInterval(jumper);
  await new Promise((r) => setTimeout(r, 400));
  rec.stop();
  await done;
  const blob = new Blob(chunks, { type: mime });
  const buf = new Uint8Array(await blob.arrayBuffer());
  let bin = ""; const step = 0x8000;
  for (let i = 0; i < buf.length; i += step) bin += String.fromCharCode.apply(null, buf.subarray(i, i + step));
  return { mime, bytes: buf.length, base64: btoa(bin) };
};
</script>`;

async function main() {
  const server = http.createServer((req, res) => {
    if (req.url === "/v.webm") {
      const stat = fs.statSync(input);
      res.writeHead(200, { "content-type": "video/webm", "content-length": stat.size, "accept-ranges": "bytes" });
      fs.createReadStream(input).pipe(res);
    } else { res.writeHead(200, { "content-type": "text/html" }); res.end(PAGE); }
  });
  await new Promise<void>((r) => server.listen(4555, "127.0.0.1", r));
  const browser = await chromium.launch({ channel: "chrome", headless: true, args: ["--autoplay-policy=no-user-gesture-required", "--force-device-scale-factor=1"] });
  const page = await (await browser.newContext({ viewport: { width: 1600, height: 900 } })).newPage();
  await page.goto("http://127.0.0.1:4555/");
  console.log("Re-encoding in Chrome (takes about as long as the video)...");
  const r = (await page.evaluate(`window.__convert(${JSON.stringify(cuts)})`)) as { error?: string; mime?: string; bytes?: number; base64?: string };
  await browser.close();
  server.close();
  if (r.error || !r.base64) { console.error(r.error ?? "no data"); process.exit(1); }
  fs.writeFileSync(output, Buffer.from(r.base64, "base64"));
  console.log(`Saved ${output} (${(r.bytes! / 1048576).toFixed(1)} MB, ${r.mime})`);
}
main().catch((e) => { console.error("failed:", String(e).slice(0, 200)); process.exit(1); });

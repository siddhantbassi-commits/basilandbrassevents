/**
 * Frame capture for the demo recorder. Playwright's built-in recordVideo is a small, heavily compressed VP8 stream, so text looks soft.
 * Instead this takes the browser's own screencast (JPEG frames at the page's real pixel size, optionally at device scale factor > 1)
 * and stores every frame with its timestamp. scripts/frames-to-mp4.ts then turns the frames into a crisp H.264 MP4.
 */
import type { BrowserContext, CDPSession, Page } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

export type FrameLog = { t: number; file: string }[];

export class Screencast {
  private cdp!: CDPSession;
  private n = 0;
  private t0 = 0; // first frame's browser timestamp (seconds)
  readonly frames: FrameLog = [];
  private pending: Promise<unknown>[] = [];
  constructor(private dir: string, private opts: { width: number; height: number; quality?: number }) {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
  }

  async start(context: BrowserContext, page: Page) {
    this.cdp = await context.newCDPSession(page);
    this.cdp.on("Page.screencastFrame", (ev: { data: string; metadata: { timestamp?: number }; sessionId: number }) => {
      const ts = ev.metadata.timestamp ?? Date.now() / 1000;
      if (!this.t0) this.t0 = ts;
      const file = path.join(this.dir, `f${String(this.n++).padStart(6, "0")}.jpg`);
      this.frames.push({ t: ts - this.t0, file: path.basename(file) });
      this.pending.push(fs.promises.writeFile(file, Buffer.from(ev.data, "base64")));
      this.cdp.send("Page.screencastFrameAck", { sessionId: ev.sessionId }).catch(() => undefined);
    });
    await this.cdp.send("Page.startScreencast", { format: "jpeg", quality: this.opts.quality ?? 92, maxWidth: this.opts.width, maxHeight: this.opts.height, everyNthFrame: 1 });
  }

  /** Seconds on the frames' own timeline (screencast timestamps are epoch seconds), so markers line up with the frames. */
  now() { return this.t0 ? Date.now() / 1000 - this.t0 : 0; }

  async stop() {
    await this.cdp.send("Page.stopScreencast").catch(() => undefined);
    await Promise.all(this.pending);
  }

  writeManifest(manifestPath: string, extra: Record<string, unknown>) {
    fs.writeFileSync(manifestPath, JSON.stringify({ dir: this.dir, frames: this.frames, ...extra }));
  }
}

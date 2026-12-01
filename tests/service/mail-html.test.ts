import { describe, expect, it } from "vitest";
import { toMessageRecord, type StoredMessage } from "@/lib/db/store";

const stored = (o: Partial<StoredMessage> = {}): StoredMessage => ({
  id: "m1", runId: "r1", guestId: "G001", direction: "OUT", kind: "INITIAL", seq: 0, to: "a@example.com", from: "b@example.com",
  subject: "[EV-01] hello", body: "plain", status: "sandboxed", at: 1, html: "<p>styled</p>", providerMessageId: null, inReplyTo: null,
  attempts: 0, claimedUntil: null, processedAt: null, ...o,
} as StoredMessage);

describe("message records and the styled html", () => {
  it("leaves the html out by default (keeps list responses small)", () => {
    expect(toMessageRecord(stored())).not.toHaveProperty("html");
  });
  it("includes it only when asked, and only when there is one", () => {
    expect(toMessageRecord(stored(), true).html).toBe("<p>styled</p>");
    expect(toMessageRecord(stored({ html: null }), true)).not.toHaveProperty("html");
  });
});

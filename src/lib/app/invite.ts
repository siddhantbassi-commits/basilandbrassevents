/**
 * The calendar invite that goes with a CONFIRMED email. The engine stays pure; this small module is where the service
 * turns a run's optional event details into an attachment. Nothing here sends anything.
 */
import type { MailAttachment } from "../mail/types";
import type { RunConfig } from "../types";
import { hasCalendarInvite } from "../engine/event-details";
import { ICS_ATTACHMENT_LINE, ICS_CONTENT_TYPE, ICS_FILENAME, buildIcs, calendarUid } from "../engine/ics";

/** The invite for one guest of one run, or null when the event has no date. `now` is the DTSTAMP moment (injected). */
export function inviteFor(run: Pick<RunConfig, "shortCode" | "eventName" | "details">, guestId: string, now: number): MailAttachment | null {
  if (!hasCalendarInvite(run.details)) return null;
  const content = buildIcs({ uid: calendarUid(run.shortCode, guestId), eventName: run.eventName, details: run.details, sequence: 0, now });
  return { filename: ICS_FILENAME, contentType: ICS_CONTENT_TYPE, content };
}

/** The stored text of a CONFIRMED email that has an invite: a visible line for the Mail Room. */
export const withAttachmentLine = (text: string): string => `${text.replace(/\n+$/, "")}\n\n${ICS_ATTACHMENT_LINE}\n`;

/** What actually goes to the guest: the same text without the Mail Room's marker line (the real file is attached). */
export const withoutAttachmentLine = (text: string): string => text.replace(new RegExp(`\\n*${ICS_ATTACHMENT_LINE.replace(/[[\]]/g, "\\$&")}\\n?$`), "\n");

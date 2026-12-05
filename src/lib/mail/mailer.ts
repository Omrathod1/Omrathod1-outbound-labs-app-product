/**
 * How the Sender hands an approved email to a mailbox. Each customer sends
 * from their own lookalike domains (D12); the provider that connects those
 * mailboxes plugs in here.
 */
export type OutgoingEmail = {
  emailId: string;
  workspaceId: string;
  to: string;
  subject: string;
  body: string;
  /** For follow-ups: the provider id of the first email, so it threads as a reply. */
  inReplyTo?: string;
};

export type SendResult = { ok: true; providerMessageId: string } | { ok: false; reason: string };

export interface Mailer {
  /** Emails this workspace may still send today across all its mailboxes. */
  remainingToday(workspaceId: string): Promise<number>;
  send(email: OutgoingEmail): Promise<SendResult>;
}

/** Up to 40 emails per mailbox per day (approved product fact). */
export const EMAILS_PER_MAILBOX_PER_DAY = 40;

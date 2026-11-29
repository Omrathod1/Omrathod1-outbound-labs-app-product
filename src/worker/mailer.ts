import type { Mailer } from "@/lib/mail/mailer";

/**
 * Picks the mailbox provider from the environment. None is wired up yet:
 * mailboxes on each customer's lookalike domains (D12) come next, and until
 * then the Sender leaves approved emails waiting rather than sending them
 * from anywhere else.
 */
export function mailerFromEnv(): Mailer | null {
  return null;
}

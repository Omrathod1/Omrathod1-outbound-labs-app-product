// Timing rules for quiet threads and out-of-office replies (playbook 4 and 6.2).
// Business days are Monday to Friday in UTC until we store each lead's time zone.

/** Nudges after their last message, in business days. The 4th is the closing note. */
export const NUDGE_OFFSETS = [1, 2, 4, 7] as const;
export const MAX_NUDGES = NUDGE_OFFSETS.length;
/** The one revival, this many days after the closing nudge, with a new reason. */
export const REVIVAL_AFTER_DAYS = 90;
/** Out of office with no return date: wait this long. */
export const OOO_DEFAULT_DAYS = 7;

const DAY = 86_400_000;

export function addBusinessDays(from: Date, days: number): Date {
  const d = new Date(from);
  let left = days;
  while (left > 0) {
    d.setTime(d.getTime() + DAY);
    const wd = d.getUTCDay();
    if (wd !== 0 && wd !== 6) left--;
  }
  return d;
}

/** 9:00 UTC on that day, so a nudge lands in the morning rather than at midnight. */
function morningOf(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 9));
}

/**
 * When the next nudge on a quiet thread is due, or null if the thread is done.
 * `sent` counts nudges already sent since their last message; `revived` says
 * whether the one revival was used.
 */
export function nextNudge(input: {
  theirLastAt: Date;
  ourLastAt: Date;
  sent: number;
  revived: boolean;
}): { step: number; kind: "nudge" | "revival"; dueAt: Date } | null {
  if (input.ourLastAt < input.theirLastAt) return null; // we haven't answered yet; not a quiet thread
  if (input.sent < MAX_NUDGES) {
    const byPlaybook = morningOf(addBusinessDays(input.theirLastAt, NUDGE_OFFSETS[input.sent]));
    // Never two of our messages within a business day of each other.
    const spacing = morningOf(addBusinessDays(input.ourLastAt, 1));
    return { step: input.sent + 1, kind: "nudge", dueAt: byPlaybook > spacing ? byPlaybook : spacing };
  }
  if (input.revived) return null;
  return { step: MAX_NUDGES + 1, kind: "revival", dueAt: new Date(input.ourLastAt.getTime() + REVIVAL_AFTER_DAYS * DAY) };
}

/** When an out-of-office lead's sequence may carry on: one business day after they're back. */
export function resumeAfterAway(returnDate: string | null, receivedAt: Date): Date {
  if (returnDate) {
    const back = new Date(`${returnDate}T00:00:00Z`);
    if (!Number.isNaN(back.getTime()) && back > receivedAt) return morningOf(addBusinessDays(back, 1));
  }
  return morningOf(new Date(receivedAt.getTime() + OOO_DEFAULT_DAYS * DAY));
}

import Link from "next/link";
import { getDb } from "@/db";
import { getUsage } from "@/lib/billing/usage";
import { requireSession } from "@/lib/session";

/** The running total in the header (U3). */
export async function UsageBadge() {
  const { session } = await requireSession();
  if (!session.activeOrganizationId) return null;
  const { email } = await getUsage(getDb(), session.activeOrganizationId);
  return (
    <Link
      href="/app/billing"
      className={`rounded-[10px] px-3 py-1.5 font-mono text-xs hover:text-ink ${email.remaining === 0 ? "text-amber" : "text-soft"}`}
    >
      {email.remaining.toLocaleString("en-US")} {email.remaining === 1 ? "email" : "emails"} left
    </Link>
  );
}

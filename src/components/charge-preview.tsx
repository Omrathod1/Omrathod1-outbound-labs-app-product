import Link from "next/link";
import type { BatchPreview } from "@/lib/billing/usage";

const n = (v: number) => v.toLocaleString("en-US");
const usd = (cents: number) => `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: cents % 100 ? 2 : 0 })}`;
const noun = (p: BatchPreview, count: number) =>
  p.kind === "email" ? (count === 1 ? "email" : "emails") : count === 1 ? "contact" : "contacts";

/** The charge preview shown before a batch (U3). Says plainly whether anything costs extra. */
export function ChargePreview({ preview: p }: { preview: BatchPreview }) {
  if (p.short === 0) {
    return (
      <p className="rounded-[10px] border border-hairline px-4 py-3 text-sm text-soft">
        This uses {n(p.needed)} of your {n(p.remaining)} remaining {noun(p, p.remaining)}. No extra charge.
      </p>
    );
  }
  return (
    <div className="rounded-[10px] border border-orange/40 px-4 py-3 text-sm">
      <p className="text-ink">
        This needs {n(p.needed)} {noun(p, p.needed)} and you have {n(p.remaining)} left. The last {n(p.short)} won&apos;t
        send until you add more. Nothing is charged automatically.
      </p>
      <p className="mt-1 text-soft">
        {p.packsNeeded > 0
          ? `${n(p.packsNeeded)} top-up ${p.packsNeeded === 1 ? "pack" : "packs"} would cover it for ${usd(p.packCostCents)}${
              p.fitsTopUpCap ? ", inside your top-up cap. " : ", which is over your top-up cap. "
            }`
          : "Upgrade your plan to cover it. "}
        <Link href="/app/billing" className="text-sky hover:underline">
          Plan and usage
        </Link>
      </p>
    </div>
  );
}

import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { z } from "zod";
import { getDb } from "@/db";
import { getImport } from "@/lib/imports/queries";
import { requireSession } from "@/lib/session";

export const metadata: Metadata = { title: "Import results" };

const SHOWN = 200;
const n = (v: number) => v.toLocaleString("en-US");

export default function ImportResultPage({ params }: PageProps<"/app/imports/[id]">) {
  return (
    <Suspense fallback={<p className="text-dim">Loading the import</p>}>
      <Result params={params} />
    </Suspense>
  );
}

async function Result({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { session } = await requireSession();
  if (!session.activeOrganizationId) redirect("/app");
  if (!z.string().uuid().safeParse(id).success) notFound();
  const row = await getImport(getDb(), session.activeOrganizationId, id);
  if (!row) notFound();
  const { imp, campaignName } = row;

  return (
    <section className="rise-in flex flex-col gap-8">
      <div>
        <p className="label">Import · {imp.fileName}</p>
        <h1 className="mt-2 text-[40px] leading-tight font-[450] tracking-[-0.03em]">
          {n(imp.importedRows)} of {n(imp.totalRows)} leads imported
        </h1>
        <p className="mt-2 text-[19px] text-soft">
          They&apos;re in the draft campaign{" "}
          <Link href={`/app/campaigns/${imp.campaignId}`} className="text-sky hover:underline">
            {campaignName}
          </Link>
          . Nothing has been sent.
        </p>
      </div>

      {imp.skipped.length > 0 && (
        <div className="rounded-[18px] border border-hairline p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-[19px] font-medium tracking-[-0.015em]">{n(imp.skipped.length)} rows not imported</h2>
            <a
              href={`/app/imports/${imp.id}/skipped.csv`}
              className="rounded-[10px] border border-hairline px-3 py-1.5 text-sm text-soft hover:text-ink"
            >
              Download as CSV
            </a>
          </div>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-dim">
                <tr>
                  <th className="py-2 pr-4 font-normal">Row</th>
                  <th className="py-2 pr-4 font-normal">Email</th>
                  <th className="py-2 font-normal">Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-hairline">
                {imp.skipped.slice(0, SHOWN).map((s) => (
                  <tr key={s.row}>
                    <td className="py-2 pr-4 font-mono text-dim">{n(s.row)}</td>
                    <td className="py-2 pr-4 font-mono">{s.email ?? "(empty)"}</td>
                    <td className="py-2 text-soft">{s.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {imp.skipped.length > SHOWN && (
            <p className="mt-3 text-sm text-dim">Showing the first {SHOWN}. The download has every row.</p>
          )}
        </div>
      )}
    </section>
  );
}

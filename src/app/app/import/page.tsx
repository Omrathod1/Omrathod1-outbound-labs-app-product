import type { Metadata } from "next";
import Link from "next/link";
import { ImportForm } from "./import-form";

export const metadata: Metadata = { title: "Import leads" };

export default function ImportPage() {
  return (
    <section className="rise-in">
      <Link href="/app" className="text-sm text-sky hover:underline">
        ← All campaigns
      </Link>
      <h1 className="mt-6 text-[40px] leading-tight font-[450] tracking-[-0.03em]">Import leads</h1>
      <p className="mt-2 max-w-xl text-[19px] text-soft">
        Upload a CSV and we&apos;ll start a draft campaign with those leads. Columns we read: email, first name, last
        name, company and title. Every row you don&apos;t see imported is listed with the reason.
      </p>
      <ImportForm />
    </section>
  );
}

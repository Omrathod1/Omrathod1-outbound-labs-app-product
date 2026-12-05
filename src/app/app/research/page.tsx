import type { Metadata } from "next";
import Link from "next/link";
import { ResearchForm } from "./research-form";

export const metadata: Metadata = { title: "Research your business" };

export default function ResearchPage() {
  return (
    <section className="rise-in">
      <Link href="/app" className="text-sm text-sky hover:underline">
        ← Workspace
      </Link>
      <h1 className="mt-6 text-[40px] leading-tight font-[450] tracking-[-0.03em]">Research your business</h1>
      <p className="mt-2 max-w-xl text-[19px] text-soft">
        The Researcher reads your site and writes a short profile: what you sell, your prices, who buys and your proof.
        Each fact links to the page it came from, so emails only claim what you can back up.
      </p>
      <ResearchForm />
    </section>
  );
}

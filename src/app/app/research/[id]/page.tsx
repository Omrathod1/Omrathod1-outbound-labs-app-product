import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { z } from "zod";
import { getDb } from "@/db";
import type { Awareness } from "@/db/schema";
import { readStoredProfile, type SourcedClaim } from "@/lib/research/profile";
import { getResearchRun, queuePosition } from "@/lib/research/run";
import { segmentsForRun } from "@/lib/strategist/run";
import { requireSession } from "@/lib/session";
import { Refresher } from "./refresher";

export const metadata: Metadata = { title: "Business profile" };

export default function ResearchRunPage({ params }: PageProps<"/app/research/[id]">) {
  return (
    <Suspense fallback={<p className="text-dim">Loading the profile</p>}>
      <Run params={params} />
    </Suspense>
  );
}

const AWARENESS_LABEL: Record<Awareness, string> = {
  unaware: "mostly unaware of the problem",
  problem_aware: "aware of the problem, not yet looking for a fix",
  solution_aware: "aware that tools like this exist",
  product_aware: "aware of products like yours",
  most_aware: "close to buying",
};

function sourceLabel(source: string) {
  if (source === "answers") return "your answers";
  try {
    const u = new URL(source);
    return u.pathname === "/" ? u.hostname.replace(/^www\./, "") : u.pathname;
  } catch {
    return source;
  }
}

function List({ title, items }: { title: string; items: string[] }) {
  return (
    <div>
      <h4 className="label">{title}</h4>
      <ul className="mt-1.5 flex flex-col gap-1 text-soft">
        {items.length ? items.map((x, i) => <li key={i}>{x}</li>) : <li className="text-dim">None given</li>}
      </ul>
    </div>
  );
}

function Claims({ title, items, empty }: { title: string; items: SourcedClaim[]; empty: string }) {
  return (
    <div>
      <h2 className="label">{title}</h2>
      {items.length === 0 ? (
        <p className="mt-2 text-dim">{empty}</p>
      ) : (
        <ul className="mt-2 flex flex-col gap-2">
          {items.map((c, i) => (
            <li key={i} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5">
              <span>{c.text}</span>
              {c.source === "answers" ? (
                <span className="font-mono text-xs text-dim">{sourceLabel(c.source)}</span>
              ) : (
                <a href={c.source} target="_blank" rel="noreferrer noopener" className="font-mono text-xs text-sky hover:underline">
                  {sourceLabel(c.source)}
                </a>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

async function Run({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { session } = await requireSession();
  if (!session.activeOrganizationId) redirect("/app");
  if (!z.string().uuid().safeParse(id).success) notFound();
  const db = getDb();
  const [run, segments] = await Promise.all([
    getResearchRun(db, session.activeOrganizationId, id),
    segmentsForRun(db, session.activeOrganizationId, id),
  ]);
  if (!run) notFound();

  const subject = run.input.kind === "url" ? new URL(run.input.url).hostname.replace(/^www\./, "") : "your answers";

  if (run.status === "queued" || run.status === "running") {
    const { ahead, waitedSeconds } = run.status === "queued" ? await queuePosition(db, run) : { ahead: 0, waitedSeconds: 0 };
    const waitingLong = waitedSeconds > 60;
    return (
      <section className="rise-in">
        <Refresher />
        <p className="label">Researcher · {subject}</p>
        <h1 className="mt-2 text-[40px] leading-tight font-[450] tracking-[-0.03em]">
          {run.status === "running" ? "Reading and writing your profile" : "Waiting to start"}
        </h1>
        <p className="mt-2 max-w-xl text-[19px] text-soft">
          {run.status === "running"
            ? "This usually takes under 2 minutes. You can leave this page; the profile will be here when you come back."
            : ahead > 0
              ? `${ahead.toLocaleString("en-US")} ${ahead === 1 ? "request is" : "requests are"} ahead of yours.`
              : "Your request is next."}
        </p>
        {waitingLong && (
          <p className="mt-4 max-w-xl text-sm text-amber">
            This hasn&apos;t started after a minute. The Researcher may not be connected yet. Your request is saved and
            will start once it is.
          </p>
        )}
      </section>
    );
  }

  if (run.status === "failed") {
    return (
      <section className="rise-in">
        <p className="label">Researcher · {subject}</p>
        <h1 className="mt-2 text-[40px] leading-tight font-[450] tracking-[-0.03em]">We couldn&apos;t build the profile</h1>
        <p role="alert" className="mt-2 max-w-xl text-[19px] text-amber">
          {run.error}
        </p>
        <p className="mt-2 max-w-xl text-soft">Nothing was sent to anyone.</p>
        <Link href="/app/research" className="btn-primary mt-6 inline-block px-4 py-2.5 font-medium">
          Try again
        </Link>
      </section>
    );
  }

  const profile = readStoredProfile(run.profile);
  if (!profile) {
    return (
      <section className="rise-in">
        <h1 className="text-[40px] leading-tight font-[450] tracking-[-0.03em]">This profile needs rebuilding</h1>
        <p className="mt-2 text-soft">It was saved in an older format. Start the research again to refresh it.</p>
        <Link href="/app/research" className="btn-primary mt-6 inline-block px-4 py-2.5 font-medium">
          Research again
        </Link>
      </section>
    );
  }

  return (
    <section className="rise-in flex flex-col gap-8">
      <div>
        <Link href="/app" className="text-sm text-sky hover:underline">
          ← Workspace
        </Link>
        <p className="label mt-6">Business profile · from {subject}</p>
        <h1 className="mt-2 text-[40px] leading-tight font-[450] tracking-[-0.03em]">{profile.companyName}</h1>
        <p className="mt-2 max-w-2xl text-[19px] text-soft">{profile.oneLiner}</p>
      </div>

      <div className="grid gap-8 rounded-[18px] border border-hairline p-6 md:grid-cols-2">
        <Claims title="What you sell" items={profile.offers} empty="Nothing found." />
        <Claims title="Pricing" items={profile.pricing} empty="No prices published." />
        <Claims title="Proof" items={profile.proof} empty="No customers, figures or case studies found." />
        <Claims title="What sets you apart" items={profile.differentiators} empty="Nothing stated." />
      </div>

      {segments.length > 0 ? (
        <div className="flex flex-col gap-4">
          <div>
            <h2 className="text-[19px] font-medium tracking-[-0.015em]">Segments to email, best fit first</h2>
            <p className="mt-1 text-soft">
              The Strategist scores each segment out of 100: problem fit (40), proof (25), how easy they are to find (20) and
              ability to pay (15). Pick one when you write a campaign.
            </p>
          </div>
          {segments.map((sg) => (
            <article key={sg.id} className="rounded-[18px] border border-hairline p-6">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="max-w-2xl">
                  <h3 className="text-[19px] font-medium tracking-[-0.015em]">{sg.name}</h3>
                  <p className="mt-1 text-soft">{sg.description}</p>
                </div>
                <p className="font-mono text-[28px] leading-none" aria-label={`Fit score ${sg.fitScore} out of 100`}>
                  {sg.fitScore}
                  <span className="text-sm text-dim">/100</span>
                </p>
              </div>
              <p className="mt-3">{sg.why}</p>
              <div className="mt-4 grid gap-4 text-sm md:grid-cols-3">
                <List title="Their pains" items={sg.insight.pains} />
                <List title="What makes it urgent" items={sg.insight.triggers} />
                <List title="Who to skip" items={sg.insight.disqualifiers} />
              </div>
              <p className="mt-4 text-sm text-dim">
                Opening angle: {sg.angle} Buyers are {AWARENESS_LABEL[sg.awareness]}.
                <br />
                Contacts: {[...sg.filters.buyerTitles, ...sg.filters.championTitles].join(", ") || "not set"} · Size:{" "}
                {sg.filters.companySizes.join(", ") || "any"} · Where: {sg.filters.regions.join(", ") || "any"} · Language:{" "}
                {sg.language}
                <br />
                Score: problem {sg.fit.problemFit}/40, proof {sg.fit.proof}/25, reach {sg.fit.reachability}/20, budget{" "}
                {sg.fit.abilityToPay}/15
              </p>
            </article>
          ))}
        </div>
      ) : (
        <div className="rounded-[18px] border border-hairline p-6">
          <h2 className="label">Likely buyers</h2>
          <ul className="mt-2 flex flex-col gap-2">
            {profile.buyers.map((b, i) => (
              <li key={i}>
                <span className="font-medium">{b.segment}</span> <span className="text-soft">{b.why}</span>
              </li>
            ))}
          </ul>
          <p className="mt-4 text-sm text-dim">
            Regions: {profile.regions.length ? profile.regions.join(", ") : "not stated"} · Languages:{" "}
            {profile.languages.length ? profile.languages.join(", ") : "not stated"}
          </p>
          <p className="mt-1 text-sm text-dim">Scored segments appear here once the Strategist has looked at this profile.</p>
        </div>
      )}

      {profile.gaps.length > 0 && (
        <div className="rounded-[18px] border border-hairline p-6">
          <h2 className="label">What we couldn&apos;t find</h2>
          <ul className="mt-2 list-disc pl-5 text-soft">
            {profile.gaps.map((g, i) => (
              <li key={i}>{g}</li>
            ))}
          </ul>
        </div>
      )}

      {run.sources.length > 0 && (
        <p className="text-sm text-dim">
          Read {run.sources.length.toLocaleString("en-US")} {run.sources.length === 1 ? "page" : "pages"}:{" "}
          {run.sources.map((s) => sourceLabel(s.url)).join(", ")}.{" "}
          <Link href="/app/research" className="text-sky hover:underline">
            Research again
          </Link>
        </p>
      )}
    </section>
  );
}

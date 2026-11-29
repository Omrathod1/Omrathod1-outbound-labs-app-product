// What the Writer sends the model for each lead, and how its answer is checked.
// The system prompt carries the business profile and campaign settings; it's
// identical for every lead in a campaign, so it's cached and billed once at
// full price, then at the cache-read price for every other lead.
import { z } from "zod";
import type { Awareness } from "@/db/schema";
import { AWARENESS_ANGLES, WORD_LIMITS, WRITER_PLAYBOOK, findBannedPhrase, wordCount } from "@/lib/playbook";
import type { BusinessProfile } from "@/lib/research/profile";

/** Languages the Writer offers (P6). */
export const LANGUAGES = [
  "English", "Spanish", "French", "German", "Italian", "Portuguese", "Dutch", "Swedish", "Danish", "Norwegian",
  "Finnish", "Polish", "Czech", "Slovak", "Hungarian", "Romanian", "Bulgarian", "Greek", "Croatian", "Slovenian",
  "Estonian", "Latvian", "Lithuanian", "Turkish", "Ukrainian", "Hebrew", "Arabic", "Hindi", "Indonesian", "Japanese",
  "Korean", "Chinese (Simplified)",
] as const;
export type Language = (typeof LANGUAGES)[number];

export const MAX_STEPS = 3;

export const EmailSequence = z.object({
  emails: z.array(
    z.object({
      subject: z.string().describe("For the first email: 2 to 5 plain words. Follow-ups repeat the first subject exactly."),
      body: z.string().describe("Plain-text body with line breaks between short paragraphs. Greeting, the message, then a short sign-off without a name."),
    }),
  ),
});
export type EmailSequence = z.infer<typeof EmailSequence>;

export type LeadFacts = {
  firstName: string | null;
  lastName: string | null;
  company: string | null;
  title: string | null;
};

export type CampaignSettings = { language: string; steps: number; followUpWaits: number[] };

export type SegmentBrief = {
  name: string;
  description: string;
  why: string;
  angle: string;
  insight: { pains: string[]; triggers: string[]; proofToUse: string[] };
  awareness?: Awareness;
};

export function buildSystem(profile: BusinessProfile, settings: CampaignSettings, segment: SegmentBrief | null = null): string {
  const facts = {
    company: profile.companyName,
    oneLiner: profile.oneLiner,
    offers: profile.offers.map((c) => c.text),
    pricing: profile.pricing.map((c) => c.text),
    proof: profile.proof.map((c) => c.text),
    differentiators: profile.differentiators.map((c) => c.text),
    regions: profile.regions,
  };
  const audience = segment
    ? {
        segment: segment.name,
        whoTheyAre: segment.description,
        whyTheydBuy: segment.why,
        openingAngle: segment.angle,
        buyerAwareness: segment.awareness ?? "problem_aware",
        howToOpenForThatAwareness: AWARENESS_ANGLES[segment.awareness ?? "problem_aware"],
        theirPains: segment.insight.pains,
        whatMakesItUrgent: segment.insight.triggers,
        proofToLeadWith: segment.insight.proofToUse,
      }
    : { segment: "Not set. Infer the most likely problem from the lead's title and company, using the likely buyers below.", likelyBuyers: profile.buyers };
  const sequence =
    settings.steps === 1
      ? "Write 1 email: the first email only."
      : `Write ${settings.steps} emails: the first email and ${settings.steps - 1} follow-up${settings.steps > 2 ? "s" : ""} in the same thread, sent only if there's no reply: ${followUpTiming(settings)}.${settings.steps > 2 ? " The last follow-up is the polite close." : ""}`;

  return `You are a top SDR writing cold email for ${profile.companyName}. Every email is reviewed by a person before anything sends, and the goal is a reply from the right person that leads to a meeting.

${WRITER_PLAYBOOK}

${sequence} Write in ${settings.language}. If a detail like the first name is unknown, write around it naturally.

Business facts (the only facts you may state about ${profile.companyName}):
${JSON.stringify(facts, null, 2)}

Audience:
${JSON.stringify(audience, null, 2)}`;
}

/** "follow-up 1 on day 6, follow-up 2 on day 10" */
export function followUpTiming({ steps, followUpWaits }: Pick<CampaignSettings, "steps" | "followUpWaits">): string {
  const waits = followUpWaits.length ? followUpWaits : [0];
  let day = 1;
  return Array.from({ length: steps - 1 }, (_, i) => {
    day += waits[Math.min(i, waits.length - 1)];
    return `follow-up ${i + 1} on day ${day}`;
  }).join(", ");
}

export function buildLeadMessage(lead: LeadFacts): string {
  const line = (label: string, v: string | null) => (v ? `${label}: ${v}` : `${label}: unknown`);
  return [
    "Write the sequence for this lead.",
    line("First name", lead.firstName),
    line("Last name", lead.lastName),
    line("Company", lead.company),
    line("Job title", lead.title),
  ].join("\n");
}

/** Reasons an answer can't become drafts. Empty means it's fine. */
export function checkSequence(seq: EmailSequence, steps: number): string[] {
  const problems: string[] = [];
  if (seq.emails.length !== steps) problems.push(`expected ${steps} emails, got ${seq.emails.length}`);
  seq.emails.forEach((e, i) => {
    const n = i + 1;
    const all = `${e.subject}\n${e.body}`;
    if (!e.subject.trim() || !e.body.trim()) problems.push(`email ${n} is empty`);
    if (/\[[A-Za-z ]+\]|\{[A-Za-z_ ]+\}/.test(all)) problems.push(`email ${n} has a placeholder`);
    if (/https?:\/\/|www\./i.test(e.body)) problems.push(`email ${n} has a link`);
    if (/!/.test(all)) problems.push(`email ${n} has an exclamation mark`);
    const banned = findBannedPhrase(all);
    if (banned) problems.push(`email ${n} uses "${banned}"`);
    const limit = i === 0 ? WORD_LIMITS.first : WORD_LIMITS.followUp;
    if (wordCount(e.body) > limit) problems.push(`email ${n} is over ${limit} words`);
    if (i === 0 && wordCount(e.subject) > 7) problems.push("the subject is over 7 words");
  });
  return problems;
}

/** Follow-ups reuse the first subject so they thread under it in the lead's inbox. */
export function threadSubjects(seq: EmailSequence): EmailSequence {
  const first = seq.emails[0]?.subject.trim() ?? "";
  return { emails: seq.emails.map((e) => ({ ...e, subject: first })) };
}

/** Parse the model's JSON answer. Returns null if it isn't a valid sequence. */
export function parseSequence(text: string): EmailSequence | null {
  try {
    const parsed = EmailSequence.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

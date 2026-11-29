// What the Writer sends the model for each lead, and how its answer is checked.
// The system prompt carries the business profile and campaign settings; it's
// identical for every lead in a campaign, so it's cached and billed once at
// full price, then at the cache-read price for every other lead.
import { z } from "zod";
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
      subject: z.string().describe("Short, plain subject line, under 60 characters, no clickbait."),
      body: z.string().describe("Plain-text body. Greeting, 2 to 4 short paragraphs, sign-off line without a name."),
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

export type CampaignSettings = { language: string; steps: number; followUpDays: number };

export function buildSystem(profile: BusinessProfile, settings: CampaignSettings): string {
  const facts = {
    company: profile.companyName,
    oneLiner: profile.oneLiner,
    offers: profile.offers.map((c) => c.text),
    pricing: profile.pricing.map((c) => c.text),
    proof: profile.proof.map((c) => c.text),
    differentiators: profile.differentiators.map((c) => c.text),
    buyers: profile.buyers,
    regions: profile.regions,
  };
  return `You write cold outreach emails for ${profile.companyName}, to be reviewed by a person before anything sends.

Write ${settings.steps} ${settings.steps === 1 ? "email" : "emails"} for the lead you're given: a first email${
    settings.steps > 1 ? ` and ${settings.steps - 1} short follow-up${settings.steps > 2 ? "s" : ""}, each sent ${settings.followUpDays} days after the one before if there's no reply` : ""
  }. Write in ${settings.language}.

Rules:
- Only state facts about ${profile.companyName} that appear in the business facts below. Never invent customers, numbers, prices, results or features.
- About the lead, use only the details given. Don't claim to have read their posts or news.
- Plain text. No links, no images, no placeholders like [Name] or {company}, no emoji, no exclamation marks.
- Short: the first email under 120 words, follow-ups under 70.
- One clear, low-effort ask, such as a reply or a short call.
- Follow-ups add something new and don't repeat "just following up".
- If a detail like the first name is missing, write around it naturally.

Business facts:
${JSON.stringify(facts, null, 2)}`;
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
    if (!e.subject.trim() || !e.body.trim()) problems.push(`email ${i + 1} is empty`);
    if (/\[[A-Za-z ]+\]|\{[A-Za-z_ ]+\}/.test(e.subject + e.body)) problems.push(`email ${i + 1} has a placeholder`);
    if (/https?:\/\//i.test(e.body)) problems.push(`email ${i + 1} has a link`);
    if (e.subject.length > 120) problems.push(`email ${i + 1} subject is too long`);
  });
  return problems;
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

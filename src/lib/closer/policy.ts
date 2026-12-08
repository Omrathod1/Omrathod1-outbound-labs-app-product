// What the Closer does with each kind of reply, and when it may send on its
// own (playbook section 4, D16). Pure functions, so every rule is tested.
import type { ReplyClass, ReplyTopic } from "@/db/schema";
import { REPLY_WORD_LIMIT, findBannedPhrase, wordCount } from "@/lib/playbook";

/** Topics a person always answers. Never auto-sent. */
export const HUMAN_ONLY_TOPICS: ReplyTopic[] = ["pricing_negotiation", "legal", "security", "contract", "bot_question"];

/** Classes the Closer may answer on its own, on an opted-in campaign. */
export const AUTO_SEND_CLASSES: ReplyClass[] = ["interested", "question", "not_now"];

export const AUTO_SEND_CONFIDENCE = 0.85;
/** Below this, a person checks the class before anything else happens. */
export const REVIEW_CONFIDENCE = 0.6;

export type Plan = {
  /** Write a reply draft. */
  draft: boolean;
  /** Never email this address again from this workspace. */
  suppress: "unsubscribe" | "complaint" | "bounce" | null;
  /** Out of office: let the sequence carry on after they're back. */
  resumeSequence: boolean;
  task: "check_back" | "referral" | "complaint" | null;
  /** Why a person must look, or null. */
  human: string | null;
};

export function planFor(c: { replyClass: ReplyClass; confidence: number; topics: ReplyTopic[] }): Plan {
  const base: Plan = { draft: false, suppress: null, resumeSequence: false, task: null, human: null };
  if (c.confidence < REVIEW_CONFIDENCE && !["unsubscribe", "complaint", "bounce"].includes(c.replyClass)) {
    return { ...base, draft: true, human: `Not sure what this reply means (${Math.round(c.confidence * 100)}% sure it's ${label(c.replyClass)}). Check it.` };
  }
  switch (c.replyClass) {
    case "interested":
    case "question":
      return { ...base, draft: true, human: humanTopic(c.topics) };
    case "objection":
      return { ...base, draft: true, human: "Objections always get a person's eye before a reply goes out." };
    case "not_now":
      return { ...base, draft: true, task: "check_back", human: humanTopic(c.topics) };
    case "wrong_person":
      return { ...base, draft: true };
    case "referral":
      return { ...base, draft: true, task: "referral", human: "They named someone else. Add them as a lead if they fit; they need approval like any lead." };
    case "unsubscribe":
      return { ...base, suppress: "unsubscribe" };
    case "complaint":
      return { ...base, suppress: "complaint", task: "complaint", human: "They complained. Nothing was sent back and they won't be emailed again." };
    case "bounce":
      return { ...base, suppress: "bounce" };
    case "out_of_office":
      return { ...base, resumeSequence: true };
    case "auto_reply":
    case "other":
      return { ...base, draft: true, human: "This isn't a clear reply. Check whether it needs an answer." };
  }
}

function humanTopic(topics: ReplyTopic[]): string | null {
  const t = topics.find((x) => HUMAN_ONLY_TOPICS.includes(x));
  if (!t) return null;
  const what: Record<string, string> = {
    pricing_negotiation: "They want to negotiate price",
    legal: "They raised a legal question",
    security: "They asked about security",
    contract: "They asked about a contract",
    bot_question: "They asked whether this is automated",
  };
  return `${what[t]}, so a person answers.`;
}

export function label(c: ReplyClass): string {
  return c.replace(/_/g, " ");
}

/**
 * True only when everything lines up: the campaign opted in, the class and
 * confidence allow it, no human-only topic, the draft passed every check and
 * didn't ask for a person.
 */
export function canAutoSend(input: {
  optedIn: boolean;
  replyClass: ReplyClass;
  confidence: number;
  topics: ReplyTopic[];
  plan: Plan;
  needsHuman: boolean;
  problems: string[];
}): boolean {
  return (
    input.optedIn &&
    AUTO_SEND_CLASSES.includes(input.replyClass) &&
    input.confidence >= AUTO_SEND_CONFIDENCE &&
    !input.topics.some((t) => HUMAN_ONLY_TOPICS.includes(t)) &&
    input.plan.human === null &&
    !input.needsHuman &&
    input.problems.length === 0
  );
}

/** Reasons a reply can't go out as written. Empty means it passes. */
export function checkReply(input: {
  body: string;
  theirs: string;
  bookingUrl: string | null;
  facts: string[];
  factsUsed: string[];
}): string[] {
  const problems: string[] = [];
  const body = input.body.trim();
  if (!body) return ["the reply is empty"];
  const words = wordCount(body);
  if (words > REPLY_WORD_LIMIT) problems.push(`over ${REPLY_WORD_LIMIT} words`);
  // Never more than twice their length, with room for a greeting and sign-off.
  const theirWords = wordCount(input.theirs);
  if (words > Math.max(2 * theirWords, 0) + 15) problems.push("much longer than their message");
  if (/!/.test(body) && !/!/.test(input.theirs)) problems.push("has an exclamation mark they didn't use");
  if (/\[[A-Za-z ]+\]|\{[A-Za-z_ ]+\}/.test(body)) problems.push("has a placeholder");
  const links = body.match(/https?:\/\/\S+|www\.\S+/gi) ?? [];
  const allowed = input.bookingUrl?.replace(/\/$/, "");
  const stray = links.filter((l) => !allowed || l.replace(/[.,)]+$/, "").replace(/\/$/, "") !== allowed);
  if (stray.length) problems.push("has a link that isn't the booking link");
  if (links.length > 1) problems.push("has more than one link");
  const banned = findBannedPhrase(body);
  if (banned) problems.push(`uses "${banned}"`);
  const known = new Set(input.facts.map(norm));
  const unknown = input.factsUsed.filter((f) => !known.has(norm(f)));
  if (unknown.length) problems.push(`states something not in the facts: "${unknown[0]}"`);
  return problems;
}

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");

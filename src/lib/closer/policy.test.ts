import { describe, expect, it } from "vitest";
import type { ReplyClass, ReplyTopic } from "@/db/schema";
import { canAutoSend, checkReply, planFor } from "./policy";
import { addBusinessDays, nextNudge, resumeAfterAway } from "./schedule";

const plan = (replyClass: ReplyClass, topics: ReplyTopic[] = [], confidence = 0.95) => planFor({ replyClass, confidence, topics });

describe("planFor: the playbook's seed cases", () => {
  it.each([
    ["Sounds interesting, how much is it?", "interested", ["pricing"], { draft: true, human: null }],
    ["Send me your pricing and a discount for 3 seats", "question", ["pricing_negotiation"], { draft: true, human: "They want to negotiate price, so a person answers." }],
    ["Out until the 18th, back Monday", "out_of_office", [], { draft: false, resumeSequence: true, human: null }],
    ["Not me, talk to Priya in sales", "referral", [], { draft: true, task: "referral" }],
    ["Stop emailing me.", "unsubscribe", [], { draft: false, suppress: "unsubscribe", human: null }],
    ["This is spam, I will report you", "complaint", [], { draft: false, suppress: "complaint", task: "complaint" }],
    ["We use Outreach already", "objection", ["competitor"], { draft: true, human: "Objections always get a person's eye before a reply goes out." }],
    ["Maybe next quarter", "not_now", ["timing"], { draft: true, task: "check_back", human: null }],
    ["Can you sign our DPA?", "question", ["legal"], { draft: true, human: "They raised a legal question, so a person answers." }],
    ["Is this an AI?", "question", ["bot_question"], { draft: true, human: "They asked whether this is automated, so a person answers." }],
  ] as const)("%s", (_, replyClass, topics, expected) => {
    expect(plan(replyClass, [...topics])).toMatchObject(expected);
  });

  it("sends a low-confidence read to a person, but always acts on unsubscribes", () => {
    expect(plan("interested", [], 0.5).human).toMatch(/Not sure/);
    expect(plan("unsubscribe", [], 0.5)).toMatchObject({ suppress: "unsubscribe", human: null });
  });
});

describe("canAutoSend", () => {
  const base = { optedIn: true, replyClass: "interested" as ReplyClass, confidence: 0.9, topics: [] as ReplyTopic[], needsHuman: false, problems: [] as string[] };
  const ok = (over: Partial<typeof base> = {}) => {
    const x = { ...base, ...over };
    return canAutoSend({ ...x, plan: planFor(x) });
  };
  it("needs every condition", () => {
    expect(ok()).toBe(true);
    expect(ok({ optedIn: false })).toBe(false);
    expect(ok({ confidence: 0.84 })).toBe(false);
    expect(ok({ topics: ["security"] })).toBe(false);
    expect(ok({ replyClass: "objection" })).toBe(false);
    expect(ok({ replyClass: "referral" })).toBe(false);
    expect(ok({ needsHuman: true })).toBe(false);
    expect(ok({ problems: ["over 80 words"] })).toBe(false);
    expect(ok({ replyClass: "not_now" })).toBe(true);
  });

  it("never auto-sends on a human-only topic, whatever the class and confidence", () => {
    for (const t of ["pricing_negotiation", "legal", "security", "contract", "bot_question"] as ReplyTopic[]) {
      for (const c of ["interested", "question", "not_now"] as ReplyClass[]) expect(ok({ replyClass: c, topics: [t], confidence: 1 })).toBe(false);
    }
  });
});

describe("checkReply", () => {
  const facts = ["Team plan, $39 per engineer a month"];
  const check = (body: string, theirs = "sure, tell me more, how does this actually work for a team like ours?", bookingUrl: string | null = null, factsUsed: string[] = []) =>
    checkReply({ body, theirs, bookingUrl, facts, factsUsed });

  it("passes a short honest reply", () => {
    expect(check("Happy to. It plans the day's visits. How many engineers do you run?", undefined, null, ["team plan, $39 per engineer a month"])).toEqual([]);
  });
  it("allows only the booking link", () => {
    expect(check("Grab a time here: https://cal.example/dana", undefined, "https://cal.example/dana/")).toEqual([]);
    expect(check("See https://kestrel.example", undefined, "https://cal.example/dana")).toEqual(["has a link that isn't the booking link"]);
  });
  it("matches their length and energy", () => {
    expect(check("word ".repeat(40), "busy this week")).toEqual(["much longer than their message"]);
    expect(check("Great, talk soon!", "ok")).toEqual(["has an exclamation mark they didn't use"]);
    expect(check("Great, talk soon!", "LOVE this!! can we talk tomorrow??")).toEqual([]);
    expect(check("word ".repeat(81), "word ".repeat(100))).toEqual(["over 80 words"]);
  });
  it("blocks banned phrases and invented facts", () => {
    expect(check("Sorry to bother you, how many engineers?")).toEqual(['uses "sorry to bother you"']);
    expect(check("Used by 500 firms.", undefined, null, ["Used by 500 firms"])).toEqual(['states something not in the facts: "Used by 500 firms"']);
  });
});

describe("schedule", () => {
  const fri = new Date("2026-12-04T15:00:00Z");
  it("counts business days", () => {
    expect(addBusinessDays(fri, 1).toISOString().slice(0, 10)).toBe("2026-12-07");
    expect(addBusinessDays(fri, 7).toISOString().slice(0, 10)).toBe("2026-12-15");
  });

  it("nudges at +1, +2, +4 and +7 business days, then revives once after 90 days", () => {
    const due = (sent: number, revived = false, ourLastAt = fri) => nextNudge({ theirLastAt: fri, ourLastAt, sent, revived });
    expect(due(0)?.dueAt.toISOString()).toBe("2026-12-07T09:00:00.000Z");
    expect(due(1, false, new Date("2026-12-07T09:00:00Z"))?.dueAt.toISOString()).toBe("2026-12-08T09:00:00.000Z");
    expect(due(2, false, new Date("2026-12-08T09:00:00Z"))?.dueAt.toISOString()).toBe("2026-12-10T09:00:00.000Z");
    expect(due(3, false, new Date("2026-12-10T09:00:00Z"))).toMatchObject({ step: 4, dueAt: new Date("2026-12-15T09:00:00Z") });
    expect(due(4, false, new Date("2026-12-15T09:00:00Z"))).toMatchObject({ kind: "revival", dueAt: new Date("2027-03-15T09:00:00Z") });
    expect(due(4, true)).toBeNull();
  });

  it("never nudges before we've answered", () => {
    expect(nextNudge({ theirLastAt: fri, ourLastAt: new Date("2026-12-01"), sent: 0, revived: false })).toBeNull();
  });

  it("resumes an away lead the business day after they're back", () => {
    expect(resumeAfterAway("2026-12-18", fri).toISOString()).toBe("2026-12-21T09:00:00.000Z");
    expect(resumeAfterAway(null, fri).toISOString()).toBe("2026-12-11T09:00:00.000Z");
    expect(resumeAfterAway("2020-01-01", fri).toISOString()).toBe("2026-12-11T09:00:00.000Z");
  });
});

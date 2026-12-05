import { describe, expect, it } from "vitest";
import { checkSequence } from "@/lib/writer/prompt";
import { findBannedPhrase } from "./index";

const ok = "Hi Sam,\n\nPlanning 40 routes by hand eats the morning.\n\nWorth a look?\n\nBest";
const withLine = (line: string) => ({ emails: [{ subject: "route planning", body: `Hi Sam,\n\n${line}\n\nWorth a look?\n\nBest` }] });

// One failing sample per prohibition in docs/plan/reply-followup-playbook.md section 10 that
// a phrase check can catch. Invented customers and results are caught by the reviewer in
// evals/writer, because they depend on the business facts.
const blocked: [string, string][] = [
  ["made-up activity", "Just got back from a client visit and thought of you."],
  ["made-up activity", "Typing this from the airport, so I'll keep it short."],
  ["made-up scarcity", "We have 3 spots left this month."],
  ["made-up scarcity", "Our price goes up in January."],
  ["made-up urgency", "This is your last chance to lock in the rate."],
  ["made-up urgency", "Don't miss out on the early pricing."],
  ["guilt", "I haven't heard back, so I guess you're ignoring me."],
  ["mockery", "Feels like I've been ghosted."],
  ["empty follow-up", "Any update on this?"],
  ["apology", "Sorry to bother you again."],
  ["hedge", "Would you mind if I sent a short video?"],
];

describe("section 10 prohibitions", () => {
  it.each(blocked)("blocks %s: %s", (_, line) => {
    expect(findBannedPhrase(line)).not.toBeNull();
    expect(checkSequence(withLine(line), 1)).toHaveLength(1);
  });

  it("lets honest timing and plain openers through", () => {
    expect(checkSequence(withLine("Sending this before the quarter starts, when route plans get set."), 1)).toEqual([]);
    expect(checkSequence(withLine("Couriers your size usually plan routes in spreadsheets, and we help teams like that cut the morning to minutes."), 1)).toEqual([]);
    expect(checkSequence({ emails: [{ subject: "route planning", body: ok }] }, 1)).toEqual([]);
  });

  it("treats curly apostrophes the same", () => {
    expect(findBannedPhrase("Don’t miss out")).toBe("don't miss out");
  });
});

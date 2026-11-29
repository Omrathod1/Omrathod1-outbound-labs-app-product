// The business profile the Researcher produces. Later steps (the Writer's
// claim check, U2) only use claims that carry a source: a page we read, or
// "answers" when the customer told us in the 3-question form.
import { z } from "zod";

const sourced = z.object({
  text: z.string().describe("One short factual statement, in plain words."),
  source: z
    .string()
    .describe('The exact URL of the page that says this, or "answers" if it came from the customer\'s answers.'),
});

export const BusinessProfile = z.object({
  companyName: z.string(),
  oneLiner: z.string().describe("What the business sells and to whom, in one sentence of at most 25 words."),
  offers: z.array(sourced).describe("Products or services the business sells."),
  pricing: z.array(sourced).describe("Prices or plans exactly as stated. Empty if no price is published."),
  buyers: z
    .array(z.object({ segment: z.string(), why: z.string() }))
    .describe("2 to 5 kinds of buyer who would plausibly pay for this, each with a one-line reason."),
  regions: z.array(z.string()).describe("Countries or regions the business serves, if stated."),
  languages: z.array(z.string()).describe("Languages the site or business uses."),
  proof: z.array(sourced).describe("Customer names, case studies, figures and awards the site states."),
  differentiators: z.array(sourced).describe("What the business says sets it apart."),
  gaps: z.array(z.string()).describe("Things a salesperson would want to know that we couldn't find."),
});
export type BusinessProfile = z.infer<typeof BusinessProfile>;
export type SourcedClaim = z.infer<typeof sourced>;

const CLAIM_LISTS = ["offers", "pricing", "proof", "differentiators"] as const;

function sameUrl(a: string, b: string) {
  const norm = (u: string) => u.trim().replace(/#.*$/, "").replace(/\/$/, "").replace(/^https?:\/\/(www\.)?/i, "");
  return norm(a) === norm(b);
}

/**
 * Keep only claims we can trace. A claim survives if its source is one of the
 * pages we read (normalised to that page's URL) or "answers" on the
 * 3-question path. Returns the cleaned profile and how many claims were cut.
 */
export function keepTraceableClaims(
  profile: BusinessProfile,
  allowed: { pages: string[]; answers: boolean },
): { profile: BusinessProfile; dropped: number } {
  let dropped = 0;
  const out = { ...profile };
  for (const key of CLAIM_LISTS) {
    out[key] = profile[key].flatMap((claim) => {
      if (allowed.answers && claim.source.trim().toLowerCase() === "answers") return [{ ...claim, source: "answers" }];
      const page = allowed.pages.find((p) => sameUrl(p, claim.source));
      if (page) return [{ ...claim, source: page }];
      dropped++;
      return [];
    });
  }
  return { profile: out, dropped };
}

/** Parse a stored profile; returns null if the shape changed or it's missing. */
export function readStoredProfile(value: unknown): BusinessProfile | null {
  const parsed = BusinessProfile.safeParse(value);
  return parsed.success ? parsed.data : null;
}

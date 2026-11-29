// The Strategist proposes buyer segments with fit scores from a business
// profile. It runs about once per workspace, after research, so it uses the
// top model: segment choice decides who we email, which matters more than
// any one email.
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { STRATEGIST_PLAYBOOK } from "@/lib/playbook";
import type { BusinessProfile } from "@/lib/research/profile";
import { LANGUAGES } from "@/lib/writer/prompt";
import { AWARENESS } from "@/db/schema";

export const STRATEGIST_MODEL = "claude-opus-5-5";
const INPUT_MICROS = 4;
const OUTPUT_MICROS = 20;

export const SegmentProposal = z.object({
  segments: z.array(
    z.object({
      name: z.string().describe("Short, specific name, e.g. 'Regional couriers, 20 to 200 drivers, planning in spreadsheets'."),
      description: z.string().describe("Who they are, in one or two plain sentences."),
      why: z.string().describe("Why they'd buy, tied to a specific offer, price or proof in the profile."),
      angle: z.string().describe("The opening angle a first email should lead with, in one sentence."),
      pains: z.array(z.string()).describe("2 or 3 problems in the buyer's own words."),
      triggers: z.array(z.string()).describe("2 to 4 observable events that make the problem urgent now."),
      disqualifiers: z.array(z.string()).describe("Who in this segment not to contact, and why."),
      proofToUse: z.array(z.string()).describe("Offers, prices or proof from the profile to use with this segment. Empty if none."),
      fit: z.object({
        problemFit: z.number().int().describe("0 to 40"),
        proof: z.number().int().describe("0 to 25"),
        reachability: z.number().int().describe("0 to 20"),
        abilityToPay: z.number().int().describe("0 to 15"),
      }),
      language: z.string().describe("The language to write to this segment in, from the allowed list."),
      awareness: z.enum(AWARENESS).describe("How aware most buyers in this segment are of the problem and of solutions like this one."),
      filters: z.object({
        industries: z.array(z.string()),
        buyerTitles: z.array(z.string()).describe("Job titles of the person who signs."),
        championTitles: z.array(z.string()).describe("Job titles of the person who feels the problem daily."),
        companySizes: z.array(z.string()).describe("Employee ranges such as '11-50' or '51-200'."),
        regions: z.array(z.string()).describe("Countries or regions."),
      }),
    }),
  ),
});
export type SegmentProposal = z.infer<typeof SegmentProposal>;
export type ProposedSegment = SegmentProposal["segments"][number] & { fitScore: number };

export type ProposalResult = { proposal: SegmentProposal; costMicros: number };

export interface SegmentStrategist {
  propose(profile: BusinessProfile): Promise<ProposalResult>;
}

export class StrategistError extends Error {}

const SYSTEM = `You are the Strategist for an outbound sales team: a senior go-to-market lead who has booked thousands of meetings. From a business profile, propose 3 to 5 buyer segments worth emailing.

${STRATEGIST_PLAYBOOK}

Pick each segment's language from this list: ${LANGUAGES.join(", ")}. Use the language its buyers read business email in.
The profile is the only source of facts about the business. Plain words, no hype.`;

const clamp = (v: number, max: number) => Math.max(0, Math.min(max, Math.round(v)));

/** Keep the proposal usable: clamp the parts, compute the score, fix languages, sort, cap at 5. */
export function tidyProposal(p: SegmentProposal): ProposedSegment[] {
  const langs = LANGUAGES as readonly string[];
  return p.segments
    .filter((s) => s.name.trim() && s.why.trim())
    .map((s) => {
      const fit = {
        problemFit: clamp(s.fit.problemFit, 40),
        proof: clamp(s.fit.proof, 25),
        reachability: clamp(s.fit.reachability, 20),
        abilityToPay: clamp(s.fit.abilityToPay, 15),
      };
      return {
        ...s,
        fit,
        fitScore: fit.problemFit + fit.proof + fit.reachability + fit.abilityToPay,
        language: langs.includes(s.language) ? s.language : "English",
      };
    })
    .sort((a, b) => b.fitScore - a.fitScore)
    .slice(0, 5);
}

export function anthropicStrategist(apiKey: string): SegmentStrategist {
  const client = new Anthropic({ apiKey, timeout: 110_000, maxRetries: 2 });
  return {
    async propose(profile) {
      let response;
      try {
        response = await client.beta.messages.parse({
          model: STRATEGIST_MODEL,
          max_tokens: 16000,
          betas: ["server-side-fallback-2026-07-01"],
          fallbacks: "default",
          system: SYSTEM,
          messages: [{ role: "user", content: `<profile>\n${JSON.stringify(profile, null, 2)}\n</profile>\n\nPropose the segments.` }],
          output_config: { effort: "high", format: betaZodOutputFormat(SegmentProposal) },
        });
      } catch (err) {
        throw new StrategistError(
          err instanceof Anthropic.APIError ? `The AI service returned an error (${err.status ?? "unknown"}).` : "We couldn't reach the AI service.",
        );
      }
      if (response.stop_reason === "refusal") throw new StrategistError("The model declined to propose segments.");
      if (!response.parsed_output) throw new StrategistError("The segments came back incomplete.");
      return {
        proposal: response.parsed_output,
        costMicros: response.usage.input_tokens * INPUT_MICROS + response.usage.output_tokens * OUTPUT_MICROS,
      };
    },
  };
}

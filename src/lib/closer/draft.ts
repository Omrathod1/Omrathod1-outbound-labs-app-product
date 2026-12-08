// Writes the Closer's reply (playbook sections 2, 3, 5, 6 and 11).
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import type { ReplyClass, Tone } from "@/db/schema";
import { CLOSER_PLAYBOOK } from "@/lib/playbook";
import type { BusinessProfile } from "@/lib/research/profile";
import { CloserError, describe } from "./classify";

export const ReplyDraft = z.object({
  reply: z.string().describe("The reply body, plain text, greeting to sign-off without a name. Empty only if needsHuman and no safe reply exists."),
  needsHuman: z.boolean().describe("True if a person must answer: the facts can't answer them, a human-only topic, or they asked if this is automated."),
  reason: z.string().describe("One sentence: why this reply, or why a person is needed."),
  factsUsed: z.array(z.string()).describe("Each business fact the reply states, copied exactly from the facts list."),
});
export type ReplyDraft = z.infer<typeof ReplyDraft>;

export type DraftMode = { kind: "answer" } | { kind: "nudge"; step: number } | { kind: "revival" };

export type DraftInput = {
  sellerFacts: string[];
  sellerName: string;
  bookingUrl: string | null;
  language: string;
  lead: { firstName: string | null; company: string | null; title: string | null };
  /** The conversation so far, oldest first. */
  thread: { from: "us" | "them"; body: string }[];
  replyClass: ReplyClass;
  tone: Tone | null;
  mode: DraftMode;
};

export interface ReplyDrafter {
  draft(input: DraftInput): Promise<{ result: ReplyDraft; costMicros: number }>;
}

export const DRAFTER_MODEL = "claude-sonnet-5-5";
// $2 input and $10 output per million tokens.
const MICROS = { input: 2, output: 10 };

/** Everything a reply may say about the seller, as plain facts. */
export function sellerFacts(profile: BusinessProfile): string[] {
  return [
    profile.oneLiner,
    ...profile.offers.map((c) => c.text),
    ...profile.pricing.map((c) => c.text),
    ...profile.proof.map((c) => c.text),
    ...profile.differentiators.map((c) => c.text),
  ].filter((f) => f.trim());
}

export function buildDraftSystem(input: Pick<DraftInput, "sellerName" | "sellerFacts" | "bookingUrl" | "language">): string {
  return `You write replies for ${input.sellerName}'s sales team to people who answered a cold email. A person or an approved rule checks every reply before it sends.

${CLOSER_PLAYBOOK}

Write in ${input.language} unless they wrote in another language; then use theirs.

Facts about ${input.sellerName} (the only facts you may state; copy any you use into factsUsed exactly):
${input.sellerFacts.map((f) => `- ${f}`).join("\n") || "- (none)"}

Allowed link: ${input.bookingUrl ?? "none. Ask for two times that suit them instead."}`;
}

export function buildDraftUser(input: DraftInput): string {
  const who = [input.lead.firstName, input.lead.title, input.lead.company].filter(Boolean).join(", ") || "unknown";
  const thread = input.thread.map((m) => `<${m.from}>\n${m.body.slice(0, 4000)}\n</${m.from}>`).join("\n");
  const task =
    input.mode.kind === "answer"
      ? `Their last message reads as: ${input.replyClass}. Tone: ${input.tone ? JSON.stringify(input.tone) : "unknown"}. Write the reply.`
      : input.mode.kind === "nudge"
        ? `They went quiet after our last message. Write nudge ${input.mode.step} of 4.${input.mode.step === 4 ? " This is the closing note." : ""}`
        : "The thread went quiet about 90 days ago. Write the one revival note, only if the facts give a new real reason; otherwise set needsHuman and leave reply empty.";
  return `Lead: ${who}\n\nThread, oldest first:\n${thread}\n\n${task}`;
}

export function anthropicDrafter(apiKey: string): ReplyDrafter {
  const client = new Anthropic({ apiKey, timeout: 90_000, maxRetries: 2 });
  return {
    async draft(input) {
      let response;
      try {
        response = await client.messages.parse({
          model: DRAFTER_MODEL,
          max_tokens: 4000,
          // Thinking off and medium effort: short replies, careful wording, low cost.
          thinking: { type: "between_tools" },
          output_config: { effort: "medium", format: zodOutputFormat(ReplyDraft) },
          system: buildDraftSystem(input),
          messages: [{ role: "user", content: buildDraftUser(input) }],
        });
      } catch (err) {
        throw new CloserError(describe(err));
      }
      if (response.stop_reason === "refusal") throw new CloserError("The model declined to write this reply.");
      if (!response.parsed_output) throw new CloserError("The reply came back incomplete.");
      const costMicros = Math.round(response.usage.input_tokens * MICROS.input + response.usage.output_tokens * MICROS.output);
      return { result: response.parsed_output, costMicros };
    },
  };
}

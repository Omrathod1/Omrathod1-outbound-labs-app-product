// Reads a reply and says what it is (playbook section 4). Behind an interface
// so the Closer is testable without the API.
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import { REPLY_CLASSES, REPLY_TOPICS, type ReplyClass } from "@/db/schema";
import { CLASSIFIER_GUIDE } from "@/lib/playbook";

export const ReplyClassification = z.object({
  reason: z.string().describe("One sentence quoting or paraphrasing the evidence. Written first."),
  replyClass: z.enum(REPLY_CLASSES),
  confidence: z.number().describe("0 to 1."),
  topics: z.array(z.enum(REPLY_TOPICS)),
  tone: z.object({
    length: z.enum(["terse", "normal", "detailed"]),
    formality: z.enum(["casual", "neutral", "formal"]),
    energy: z.enum(["flat", "warm", "high"]),
    stance: z.enum(["friendly", "direct", "sceptical", "busy"]),
  }),
  entities: z.object({
    proposedTimes: z.array(z.string()).describe("Times they offered, as they wrote them."),
    returnDate: z.string().nullable().describe("YYYY-MM-DD they are back or want to hear again, if stated."),
    referredPerson: z
      .object({ name: z.string().nullable(), email: z.string().nullable(), title: z.string().nullable() })
      .nullable(),
  }),
});
export type ReplyClassification = z.infer<typeof ReplyClassification>;

export type ClassifyInput = {
  /** What we sent last, so the classifier sees what they're answering. */
  ourLastMessage: string | null;
  theirMessage: { subject: string; body: string; receivedAt: Date };
  /** Corrected examples from this workspace, as few-shot hints. */
  examples: { body: string; replyClass: ReplyClass }[];
};

export interface ReplyClassifier {
  classify(input: ClassifyInput): Promise<{ result: ReplyClassification; costMicros: number }>;
}

export class CloserError extends Error {}

export const CLASSIFIER_MODEL = "claude-haiku-5-5";
// $0.10 input and $0.50 output per million tokens.
const MICROS = { input: 0.1, output: 0.5 };

export function buildClassifyPrompt(input: ClassifyInput): string {
  const parts: string[] = [];
  if (input.examples.length) {
    parts.push(
      "Replies a person in this workspace already classified:\n" +
        input.examples.map((e) => `<example class="${e.replyClass}">\n${e.body.slice(0, 600)}\n</example>`).join("\n"),
    );
  }
  if (input.ourLastMessage) parts.push(`What we sent them:\n<ours>\n${input.ourLastMessage}\n</ours>`);
  parts.push(
    `Their reply, received ${input.theirMessage.receivedAt.toISOString().slice(0, 10)}:\n<theirs>\nSubject: ${input.theirMessage.subject}\n\n${input.theirMessage.body.slice(0, 8000)}\n</theirs>`,
  );
  parts.push("Classify their reply.");
  return parts.join("\n\n");
}

/** Keep a classification usable whatever the model returned. */
export function tidyClassification(c: ReplyClassification): ReplyClassification {
  const returnDate = c.entities.returnDate && /^\d{4}-\d{2}-\d{2}$/.test(c.entities.returnDate) ? c.entities.returnDate : null;
  return {
    ...c,
    confidence: Math.max(0, Math.min(1, Number.isFinite(c.confidence) ? c.confidence : 0)),
    topics: [...new Set(c.topics)],
    entities: { ...c.entities, returnDate },
  };
}

export function anthropicClassifier(apiKey: string): ReplyClassifier {
  const client = new Anthropic({ apiKey, timeout: 60_000, maxRetries: 2 });
  return {
    async classify(input) {
      let response;
      try {
        response = await client.messages.parse({
          model: CLASSIFIER_MODEL,
          max_tokens: 2000,
          // Classification needs no long reasoning; thinking off keeps it fast and cheap.
          thinking: { type: "disabled" },
          output_config: { effort: "low", format: zodOutputFormat(ReplyClassification) },
          system: `You classify replies to cold emails for a sales team.\n\n${CLASSIFIER_GUIDE}`,
          messages: [{ role: "user", content: buildClassifyPrompt(input) }],
        });
      } catch (err) {
        throw new CloserError(describe(err));
      }
      if (response.stop_reason === "refusal") throw new CloserError("The model declined to classify this reply.");
      if (!response.parsed_output) throw new CloserError("The classification came back incomplete.");
      const costMicros = Math.round(response.usage.input_tokens * MICROS.input + response.usage.output_tokens * MICROS.output);
      return { result: tidyClassification(response.parsed_output), costMicros };
    },
  };
}

export function describe(err: unknown): string {
  if (err instanceof Anthropic.AuthenticationError) return "The Anthropic API key was rejected. Check ANTHROPIC_API_KEY.";
  if (err instanceof Anthropic.RateLimitError) return "The AI service is busy. It will try again in a minute.";
  if (err instanceof Anthropic.APIConnectionError) return "We couldn't reach the AI service. It will try again in a minute.";
  if (err instanceof Anthropic.APIError) return `The AI service returned an error (${err.status ?? "unknown"}).`;
  return err instanceof Error ? err.message : String(err);
}

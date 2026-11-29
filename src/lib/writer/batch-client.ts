// The Writer's connection to the Message Batches API, behind an interface so
// the queue logic is testable without the API.
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { EmailSequence } from "./prompt";

export const WRITER_MODEL = "claude-sonnet-5-5";

export type WriteRequest = { customId: string; system: string; user: string };
export type Usage = {
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
};
export type WriteResult =
  | { customId: string; ok: true; text: string; usage: Usage }
  | { customId: string; ok: false; reason: string; usage?: Usage };

export interface WriterBatchClient {
  submit(requests: WriteRequest[]): Promise<string>;
  /** True once every request in the batch has finished, one way or another. */
  isDone(batchId: string): Promise<boolean>;
  results(batchId: string): AsyncIterable<WriteResult>;
}

// Batch prices in micro-dollars per token: half of Sonnet 5.5's $2 input,
// $10 output, $0.10 cache read and $2.50 five-minute cache write per million.
const MICROS = { input: 1, output: 5, cacheRead: 0.05, cacheWrite: 1.25 };

export function costMicros(u: Usage): number {
  return Math.round(
    u.input_tokens * MICROS.input +
      u.output_tokens * MICROS.output +
      (u.cache_read_input_tokens ?? 0) * MICROS.cacheRead +
      (u.cache_creation_input_tokens ?? 0) * MICROS.cacheWrite,
  );
}

export function anthropicBatchClient(apiKey: string): WriterBatchClient {
  const client = new Anthropic({ apiKey, maxRetries: 3 });
  const format = zodOutputFormat(EmailSequence);
  return {
    async submit(requests) {
      const batch = await client.messages.batches.create({
        requests: requests.map((r) => ({
          custom_id: r.customId,
          params: {
            model: WRITER_MODEL,
            max_tokens: 4000,
            // Thinking off and low effort: short emails don't need it, and it keeps output tokens down.
            thinking: { type: "between_tools" },
            output_config: { effort: "low", format: { type: "json_schema", schema: format.schema } },
            system: [{ type: "text", text: r.system, cache_control: { type: "ephemeral" } }],
            messages: [{ role: "user", content: r.user }],
          },
        })),
      });
      return batch.id;
    },
    async isDone(batchId) {
      const batch = await client.messages.batches.retrieve(batchId);
      return batch.processing_status === "ended";
    },
    async *results(batchId) {
      for await (const r of await client.messages.batches.results(batchId)) {
        const res = r.result;
        if (res.type === "succeeded") {
          const msg = res.message;
          if (msg.stop_reason === "refusal") {
            yield { customId: r.custom_id, ok: false, reason: "The model declined to write this one.", usage: msg.usage };
            continue;
          }
          if (msg.stop_reason === "max_tokens") {
            yield { customId: r.custom_id, ok: false, reason: "The answer was cut off.", usage: msg.usage };
            continue;
          }
          const text = msg.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
          yield { customId: r.custom_id, ok: true, text, usage: msg.usage };
        } else if (res.type === "errored") {
          yield { customId: r.custom_id, ok: false, reason: `The AI service returned an error (${res.error.error.type}).` };
        } else {
          yield { customId: r.custom_id, ok: false, reason: res.type === "expired" ? "The batch expired before this one ran." : "The batch was cancelled." };
        }
      }
    },
  };
}

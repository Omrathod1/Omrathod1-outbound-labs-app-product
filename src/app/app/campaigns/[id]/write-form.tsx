"use client";

import { useActionState } from "react";
import { LANGUAGES, MAX_STEPS } from "@/lib/writer/prompt";
import { writeEmailsAction, type ActionState } from "../actions";

const select =
  "rounded-[10px] border border-hairline bg-black px-3 py-2 text-ink focus:border-sky focus:outline-none";

export function WriteForm({ campaignId, language, steps }: { campaignId: string; language: string; steps: number }) {
  const [state, action, pending] = useActionState<ActionState, FormData>(writeEmailsAction, {});
  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="campaignId" value={campaignId} />
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1.5">
          <span className="text-sm text-soft">Language</span>
          <select name="language" defaultValue={language} className={select}>
            {LANGUAGES.map((l) => (
              <option key={l}>{l}</option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="text-sm text-soft">Emails per lead</span>
          <select name="steps" defaultValue={steps} className={select}>
            {Array.from({ length: MAX_STEPS }, (_, i) => i + 1).map((n) => (
              <option key={n} value={n}>
                {n === 1 ? "1, no follow-up" : `${n}, with ${n - 1} follow-up${n > 2 ? "s" : ""}`}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" disabled={pending} className="btn-primary px-4 py-2.5 font-medium disabled:opacity-60">
          {pending ? "Starting" : "Write emails"}
        </button>
      </div>
      {state.error && (
        <p role="alert" className="text-sm text-amber">
          {state.error}
        </p>
      )}
    </form>
  );
}

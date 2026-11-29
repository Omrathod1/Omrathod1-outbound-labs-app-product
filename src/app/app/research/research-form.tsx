"use client";

import { useActionState, useState } from "react";
import { startResearchAction, type ResearchFormState } from "./actions";

const input =
  "w-full rounded-[10px] border border-hairline bg-transparent px-3 py-2.5 text-ink focus:border-sky focus:outline-none";

const QUESTIONS = [
  { name: "sells", label: "What do you sell?", placeholder: "Wedding cakes and dessert tables" },
  { name: "buyers", label: "Who buys it?", placeholder: "Couples, wedding planners and venues" },
  { name: "regions", label: "Where are your customers?", placeholder: "Leeds and West Yorkshire" },
] as const;

export function ResearchForm() {
  const [mode, setMode] = useState<"url" | "answers">("url");
  const [state, action, pending] = useActionState<ResearchFormState, FormData>(startResearchAction, {});
  return (
    <form action={action} className="mt-8 flex max-w-md flex-col gap-4">
      <input type="hidden" name="mode" value={mode} />
      {mode === "url" ? (
        <label className="flex flex-col gap-1.5">
          <span className="text-sm text-soft">Your website</span>
          <input name="url" inputMode="url" autoComplete="url" placeholder="acme.com" required className={input} />
          <span className="text-xs text-dim">We read the homepage and up to 4 pages such as pricing and about.</span>
        </label>
      ) : (
        QUESTIONS.map((q) => (
          <label key={q.name} className="flex flex-col gap-1.5">
            <span className="text-sm text-soft">{q.label}</span>
            <input name={q.name} placeholder={q.placeholder} required minLength={3} maxLength={500} className={input} />
          </label>
        ))
      )}
      {state.error && (
        <p role="alert" className="text-sm text-amber">
          {state.error}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-4">
        <button type="submit" disabled={pending} className="btn-primary px-4 py-2.5 font-medium disabled:opacity-60">
          {pending ? "Starting" : "Build my profile"}
        </button>
        <button
          type="button"
          onClick={() => setMode(mode === "url" ? "answers" : "url")}
          className="text-sm text-sky hover:underline"
        >
          {mode === "url" ? "No website? Answer 3 questions" : "Use my website instead"}
        </button>
      </div>
    </form>
  );
}

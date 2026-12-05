"use client";

import { useActionState } from "react";
import { setCapAction, topUpAction, type BillingState } from "./actions";

function Status({ state }: { state: BillingState }) {
  if (state.error) return <p role="alert" className="text-sm text-amber">{state.error}</p>;
  if (state.done) return <p role="status" className="text-sm text-mint">{state.done}</p>;
  return null;
}

export function CapForm({ capDollars, disabled }: { capDollars: number; disabled: boolean }) {
  const [state, action, pending] = useActionState<BillingState, FormData>(setCapAction, {});
  return (
    <form action={action} className="flex flex-col gap-2">
      <label className="flex flex-col gap-1.5">
        <span className="text-sm text-soft">Monthly top-up cap, in dollars</span>
        <div className="flex gap-2">
          <input
            name="cap"
            inputMode="decimal"
            defaultValue={capDollars}
            disabled={disabled}
            className="w-32 rounded-[10px] border border-hairline bg-transparent px-3 py-2 text-ink focus:border-sky focus:outline-none disabled:opacity-60"
          />
          <button
            type="submit"
            disabled={pending || disabled}
            className="rounded-[10px] border border-hairline px-3 py-1.5 text-sm text-soft hover:text-ink disabled:opacity-60"
          >
            {pending ? "Saving" : "Save cap"}
          </button>
        </div>
      </label>
      <Status state={state} />
    </form>
  );
}

export function TopUpButton({ kind, label, disabled }: { kind: "email" | "contact"; label: string; disabled: boolean }) {
  const [state, action, pending] = useActionState<BillingState, FormData>(topUpAction, {});
  return (
    <form action={action} className="flex flex-col items-start gap-1.5">
      <input type="hidden" name="kind" value={kind} />
      <button
        type="submit"
        disabled={pending || disabled}
        className="rounded-[10px] border border-hairline px-3 py-1.5 text-sm text-soft hover:text-ink disabled:opacity-60"
      >
        {pending ? "Requesting" : label}
      </button>
      <Status state={state} />
    </form>
  );
}

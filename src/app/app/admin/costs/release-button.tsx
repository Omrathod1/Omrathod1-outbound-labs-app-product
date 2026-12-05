"use client";

import { useActionState } from "react";
import { releaseAction, type ReleaseState } from "./actions";

export function ReleaseButton({ batchId }: { batchId: string }) {
  const [state, action, pending] = useActionState<ReleaseState, FormData>(releaseAction, {});
  return (
    <form action={action} className="flex flex-col items-end gap-1">
      <input type="hidden" name="batchId" value={batchId} />
      <button
        type="submit"
        disabled={pending}
        className="rounded-[10px] border border-hairline px-3 py-1.5 text-sm text-soft hover:text-ink disabled:opacity-60"
      >
        {pending ? "Releasing" : "Release"}
      </button>
      {state.error && (
        <p role="alert" className="text-sm text-amber">
          {state.error}
        </p>
      )}
    </form>
  );
}

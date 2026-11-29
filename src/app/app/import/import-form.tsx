"use client";

import { useActionState } from "react";
import { importAction, type ImportState } from "./actions";

const input =
  "w-full rounded-[10px] border border-hairline bg-transparent px-3 py-2.5 text-ink focus:border-sky focus:outline-none";

export function ImportForm() {
  const [state, action, pending] = useActionState<ImportState, FormData>(importAction, {});
  return (
    <form action={action} className="mt-8 flex max-w-md flex-col gap-4">
      <label className="flex flex-col gap-1.5">
        <span className="text-sm text-soft">CSV file</span>
        <input
          name="file"
          type="file"
          accept=".csv,text/csv"
          required
          className={`${input} file:mr-3 file:rounded-[8px] file:border-0 file:bg-white/10 file:px-3 file:py-1 file:text-ink`}
        />
        <span className="text-xs text-dim">Up to 30,000 rows and 5 MB. Needs an email column.</span>
      </label>
      <label className="flex flex-col gap-1.5">
        <span className="text-sm text-soft">Campaign name</span>
        <input name="name" placeholder="Uses the file name if left blank" className={input} />
      </label>
      {state.error && (
        <p role="alert" className="text-sm text-amber">
          {state.error}
        </p>
      )}
      <button type="submit" disabled={pending} className="btn-primary self-start px-4 py-2.5 font-medium disabled:opacity-60">
        {pending ? "Importing" : "Import leads"}
      </button>
    </form>
  );
}

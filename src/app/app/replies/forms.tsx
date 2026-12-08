"use client";

import { useActionState } from "react";
import {
  approveReplyAction,
  autoRepliesAction,
  closeInboundAction,
  completeTaskAction,
  discardReplyAction,
  reclassifyAction,
  saveSettingsAction,
  type ReplyState,
} from "./actions";

const ghost = "rounded-[10px] border border-hairline px-3 py-1.5 text-sm text-soft hover:text-ink disabled:opacity-60";

function Status({ state }: { state: ReplyState }) {
  if (state.error) return <p role="alert" className="text-sm text-amber">{state.error}</p>;
  if (state.done) return <p role="status" className="text-sm text-mint">{state.done}</p>;
  return null;
}

export function ReplyForm({ replyId, body, words }: { replyId: string; body: string; words: number }) {
  const [state, approve, approving] = useActionState<ReplyState, FormData>(approveReplyAction, {});
  const [dState, discard, discarding] = useActionState<ReplyState, FormData>(discardReplyAction, {});
  return (
    <div className="flex flex-col gap-2">
      <form action={approve} className="flex flex-col gap-2">
        <input type="hidden" name="replyId" value={replyId} />
        <label className="flex flex-col gap-1.5">
          <span className="text-sm text-soft">Reply ({words} words). Edit it before you approve if you like.</span>
          <textarea
            name="body"
            defaultValue={body}
            rows={Math.min(12, body.split("\n").length + 2)}
            className="rounded-[10px] border border-hairline bg-transparent px-3 py-2 text-ink focus:border-sky focus:outline-none"
          />
        </label>
        <div className="flex flex-wrap gap-2">
          <button type="submit" disabled={approving} className="rounded-[10px] border border-sky/60 px-3 py-1.5 text-sm text-sky hover:border-sky disabled:opacity-60">
            {approving ? "Approving" : "Approve and send"}
          </button>
          <button type="submit" formAction={discard} disabled={discarding} className={ghost}>
            {discarding ? "Discarding" : "Discard"}
          </button>
        </div>
      </form>
      <Status state={state.error || state.done ? state : dState} />
    </div>
  );
}

export function SmallAction({ action, fields, label, pending }: { action: "close" | "task"; fields: Record<string, string>; label: string; pending: string }) {
  const [state, run, busy] = useActionState<ReplyState, FormData>(action === "close" ? closeInboundAction : completeTaskAction, {});
  return (
    <form action={run} className="flex flex-col items-start gap-1">
      {Object.entries(fields).map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
      <button type="submit" disabled={busy} className={ghost}>
        {busy ? pending : label}
      </button>
      <Status state={state} />
    </form>
  );
}

export function ReclassifyForm({ inboundId, current, classes }: { inboundId: string; current: string | null; classes: readonly string[] }) {
  const [state, run, busy] = useActionState<ReplyState, FormData>(reclassifyAction, {});
  return (
    <form action={run} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="inboundId" value={inboundId} />
      <label className="sr-only" htmlFor={`cls-${inboundId}`}>Correct the class</label>
      <select id={`cls-${inboundId}`} name="replyClass" defaultValue={current ?? "other"} className="rounded-[10px] border border-hairline bg-transparent px-2 py-1.5 text-sm text-soft">
        {classes.map((c) => (
          <option key={c} value={c}>
            {c.replace(/_/g, " ")}
          </option>
        ))}
      </select>
      <button type="submit" disabled={busy} className={ghost}>
        {busy ? "Saving" : "Correct"}
      </button>
      <Status state={state} />
    </form>
  );
}

export function SettingsForm({ bookingUrl, stopWholeDomain, disabled }: { bookingUrl: string | null; stopWholeDomain: boolean; disabled: boolean }) {
  const [state, run, busy] = useActionState<ReplyState, FormData>(saveSettingsAction, {});
  return (
    <form action={run} className="flex flex-col gap-3">
      <label className="flex flex-col gap-1.5">
        <span className="text-sm text-soft">Booking link. The only link the Closer may put in a reply.</span>
        <input
          name="bookingUrl"
          type="url"
          placeholder="https://"
          defaultValue={bookingUrl ?? ""}
          disabled={disabled}
          className="rounded-[10px] border border-hairline bg-transparent px-3 py-2 text-ink focus:border-sky focus:outline-none disabled:opacity-60"
        />
      </label>
      <label className="flex items-center gap-2 text-sm text-soft">
        <input type="checkbox" name="stopWholeDomain" defaultChecked={stopWholeDomain} disabled={disabled} />
        When someone replies, stop emailing everyone else at their company
      </label>
      <div>
        <button type="submit" disabled={busy || disabled} className={ghost}>
          {busy ? "Saving" : "Save settings"}
        </button>
      </div>
      <Status state={state} />
    </form>
  );
}

export function AutoRepliesToggle({ campaignId, on, disabled }: { campaignId: string; on: boolean; disabled: boolean }) {
  const [state, run, busy] = useActionState<ReplyState, FormData>(autoRepliesAction, {});
  return (
    <form action={run} className="flex flex-col items-start gap-1.5">
      <input type="hidden" name="campaignId" value={campaignId} />
      <input type="hidden" name="on" value={on ? "false" : "true"} />
      <button type="submit" disabled={busy || disabled} className={ghost}>
        {busy ? "Saving" : on ? "Turn auto-replies off" : "Let the Closer reply on its own"}
      </button>
      <Status state={state} />
    </form>
  );
}

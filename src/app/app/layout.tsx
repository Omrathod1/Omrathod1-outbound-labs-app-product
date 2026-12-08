import Link from "next/link";
import { Suspense } from "react";
import { Wordmark } from "@/components/wordmark";
import { signOut } from "./actions";
import { UsageBadge } from "./usage-badge";

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex flex-1 flex-col">
      <header className="flex items-center justify-between border-b border-hairline px-4 py-4 sm:px-8">
        <Link href="/app" aria-label="Outbound Labs home">
          <Wordmark className="text-lg" />
        </Link>
        <div className="flex items-center gap-2">
          <Link href="/app/replies" className="rounded-[10px] px-3 py-1.5 text-sm text-soft hover:text-ink">
            Replies
          </Link>
          <Suspense fallback={null}>
            <UsageBadge />
          </Suspense>
          <form action={signOut}>
            <button type="submit" className="rounded-[10px] px-3 py-1.5 text-sm text-soft hover:text-ink">
              Sign out
            </button>
          </form>
        </div>
      </header>
      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-10 sm:px-8">{children}</main>
    </div>
  );
}

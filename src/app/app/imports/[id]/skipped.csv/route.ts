import { headers } from "next/headers";
import Papa from "papaparse";
import { z } from "zod";
import { getDb } from "@/db";
import { getAuth } from "@/lib/auth";
import { getImport } from "@/lib/imports/queries";

// Every row of an import that wasn't imported, with the reason.
export async function GET(_req: Request, ctx: RouteContext<"/app/imports/[id]/skipped.csv">) {
  const { id } = await ctx.params;
  const session = await getAuth().api.getSession({ headers: await headers() });
  const workspaceId = session?.session.activeOrganizationId;
  if (!workspaceId) return new Response("Sign in to download this file.", { status: 401 });
  if (!z.string().uuid().safeParse(id).success) return new Response("Not found", { status: 404 });

  const row = await getImport(getDb(), workspaceId, id);
  if (!row) return new Response("Not found", { status: 404 });

  const csv = Papa.unparse(
    row.imp.skipped.map((s) => ({ row: s.row, email: s.email ?? "", reason: s.reason })),
    { columns: ["row", "email", "reason"] },
  );
  const base = row.imp.fileName.replace(/\.csv$/i, "").replace(/[^\w.-]+/g, "-");
  return new Response(csv, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${base}-not-imported.csv"`,
    },
  });
}

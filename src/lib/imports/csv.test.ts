import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { lead, leadImport, user } from "@/db/schema";
import { createTestDb, seedWorkspace } from "../../../test/db";
import { MAX_ROWS, mapHeaders, parseLeadCsv } from "./csv";
import { importLeads } from "./import-leads";

describe("mapHeaders", () => {
  it("matches common header names", () => {
    expect(mapHeaders(["Work Email", "First Name", "last_name", "Company Name", "Job Title", "Notes"])).toEqual({
      email: "Work Email",
      firstName: "First Name",
      lastName: "last_name",
      company: "Company Name",
      title: "Job Title",
    });
  });
});

describe("parseLeadCsv", () => {
  it("accounts for every row", () => {
    const csv = [
      "Email,First Name,Company",
      "Dana@Kestrel.example,Dana,Kestrel",
      ",Nobody,Acme",
      "not-an-email,Sam,Northwind",
      "dana@kestrel.example,Dana again,Kestrel",
      '"lea@fjord.example","Lea","Fjord, Analytics"',
    ].join("\n");
    const r = parseLeadCsv(csv);
    if (!r.ok) throw new Error(r.error);
    expect(r.totalRows).toBe(5);
    expect(r.leads.map((l) => l.email)).toEqual(["dana@kestrel.example", "lea@fjord.example"]);
    expect(r.leads[1].company).toBe("Fjord, Analytics");
    expect(r.skipped).toEqual([
      { row: 2, email: null, reason: "No email address" },
      { row: 3, email: "not-an-email", reason: "Not a valid email address" },
      { row: 4, email: "dana@kestrel.example", reason: "Duplicate of an earlier row" },
    ]);
    expect(r.leads.length + r.skipped.length).toBe(r.totalRows);
  });

  it("handles a byte-order mark and semicolons", () => {
    const r = parseLeadCsv("﻿email;first name\na@b.example;Ana\n");
    expect(r.ok && r.leads).toEqual([{ email: "a@b.example", firstName: "Ana", lastName: undefined, company: undefined, title: undefined }]);
  });

  it("explains a missing email column", () => {
    const r = parseLeadCsv("name,company\nAna,Acme\n");
    expect(r).toEqual({ ok: false, error: 'We couldn\'t find an email column. Name one column "email". Columns found: name, company.' });
  });

  it("refuses more than 30,000 rows", () => {
    const csv = "email\n" + Array.from({ length: MAX_ROWS + 1 }, (_, i) => `p${i}@x.example`).join("\n");
    const r = parseLeadCsv(csv);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error).toContain("The limit is 30,000");
  });
});

describe("importLeads", () => {
  let t: Awaited<ReturnType<typeof createTestDb>>;
  let workspaceId: string;
  beforeEach(async () => {
    t = await createTestDb();
    workspaceId = await seedWorkspace(t.db);
    await t.db.insert(user).values({ id: "u1", name: "Dana", email: "dana@example.com" });
  });
  afterEach(async () => {
    await t.close();
  });

  it("imports 30,000 rows into a draft campaign and records skipped rows", async () => {
    const rows = Array.from({ length: MAX_ROWS - 1 }, (_, i) => `p${i}@x.example,P${i}`);
    const csv = ["email,first name", ...rows, "broken,Row"].join("\n");
    const r = await importLeads(t.db, { workspaceId, userId: "u1", campaignName: "Imported list", fileName: "list.csv", csv });
    if (!r.ok) throw new Error(r.error);
    const [imp] = await t.db.select().from(leadImport).where(eq(leadImport.id, r.importId));
    expect(imp).toMatchObject({ totalRows: 30_000, importedRows: 29_999 });
    expect(imp.skipped).toEqual([{ row: 30_000, email: "broken", reason: "Not a valid email address" }]);
    const leads = await t.db.select({ id: lead.id }).from(lead).where(eq(lead.campaignId, r.campaignId));
    expect(leads).toHaveLength(29_999);
  }, 60_000);

  it("imports nothing when no row is usable", async () => {
    const r = await importLeads(t.db, { workspaceId, userId: "u1", campaignName: "x", fileName: "x.csv", csv: "email\nnope\n" });
    expect(r).toEqual({ ok: false, error: "None of the 1 rows had a usable email address. Nothing was imported." });
  });
});

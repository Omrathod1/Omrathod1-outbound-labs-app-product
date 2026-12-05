import Papa from "papaparse";
import type { SkippedRow } from "@/db/schema";

export const MAX_ROWS = 30_000;
/** Netlify caps a request at 6 MB, so files stay under 5 MB. */
export const MAX_FILE_BYTES = 5 * 1024 * 1024;

export type LeadRow = {
  email: string;
  firstName?: string;
  lastName?: string;
  company?: string;
  title?: string;
};

type Field = keyof LeadRow;

// Header names people actually use, compared after lower-casing and
// dropping spaces, dashes and underscores.
const ALIASES: Record<Field, string[]> = {
  email: ["email", "emailaddress", "workemail", "businessemail", "mail"],
  firstName: ["firstname", "first", "givenname", "fname"],
  lastName: ["lastname", "last", "surname", "familyname", "lname"],
  company: ["company", "companyname", "organization", "organisation", "account", "accountname"],
  title: ["title", "jobtitle", "position", "role"],
};

const normalise = (h: string) => h.toLowerCase().replace(/[\s_\-.]/g, "");

export function mapHeaders(headers: string[]): Partial<Record<Field, string>> {
  const map: Partial<Record<Field, string>> = {};
  for (const h of headers) {
    const n = normalise(h);
    for (const [field, names] of Object.entries(ALIASES) as [Field, string[]][]) {
      if (!map[field] && names.includes(n)) map[field] = h;
    }
  }
  return map;
}

// Deliberately simple: one @, a dot in the domain, no spaces. Real
// deliverability checks happen in the Prospector's verification step.
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type ParseResult =
  | { ok: false; error: string }
  | { ok: true; columns: Partial<Record<Field, string>>; leads: LeadRow[]; skipped: SkippedRow[]; totalRows: number };

/** Parse a lead CSV. Every data row ends up in `leads` or in `skipped` with a reason. */
export function parseLeadCsv(text: string): ParseResult {
  const parsed = Papa.parse<Record<string, string>>(text.replace(/^﻿/, ""), {
    header: true,
    skipEmptyLines: "greedy",
    transformHeader: (h) => h.trim(),
  });
  const headers = parsed.meta.fields ?? [];
  const columns = mapHeaders(headers);
  if (!columns.email) {
    return {
      ok: false,
      error: `We couldn't find an email column. Name one column "email". Columns found: ${headers.join(", ") || "none"}.`,
    };
  }
  const rows = parsed.data;
  if (rows.length === 0) return { ok: false, error: "The file has a header row but no leads." };
  if (rows.length > MAX_ROWS) {
    return {
      ok: false,
      error: `The file has ${rows.length.toLocaleString("en-US")} rows. The limit is ${MAX_ROWS.toLocaleString("en-US")}. Split it and import each part.`,
    };
  }

  const leads: LeadRow[] = [];
  const skipped: SkippedRow[] = [];
  const seen = new Set<string>();
  const get = (r: Record<string, string>, f: Field) => {
    const col = columns[f];
    const v = col ? r[col]?.trim() : undefined;
    return v ? v : undefined;
  };

  rows.forEach((r, i) => {
    const row = i + 1;
    const raw = get(r, "email");
    if (!raw) return skipped.push({ row, email: null, reason: "No email address" });
    const email = raw.toLowerCase();
    if (!EMAIL.test(email)) return skipped.push({ row, email: raw, reason: "Not a valid email address" });
    if (seen.has(email)) return skipped.push({ row, email, reason: "Duplicate of an earlier row" });
    seen.add(email);
    leads.push({
      email,
      firstName: get(r, "firstName"),
      lastName: get(r, "lastName"),
      company: get(r, "company"),
      title: get(r, "title"),
    });
  });

  return { ok: true, columns, leads, skipped, totalRows: rows.length };
}

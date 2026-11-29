// The Researcher's website reader. It fetches pages people paste in, so it
// is careful: http(s) only, no private or local addresses (checked after DNS
// and on every redirect), short timeouts, size caps, same-site links only.
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

export type Page = { url: string; text: string };

const TIMEOUT_MS = 10_000;
const MAX_BYTES = 1_500_000;
const MAX_REDIRECTS = 3;
const MAX_EXTRA_PAGES = 4;
const MAX_TEXT_PER_PAGE = 15_000;

/** Pages worth reading after the homepage, best first. */
const USEFUL = ["pricing", "about", "product", "features", "solutions", "customers", "case-stud", "services", "how-it-works", "platform", "industries"];

export class FetchError extends Error {}

export function isPrivateAddress(ip: string): boolean {
  if (isIP(ip) === 4) {
    const [a, b] = ip.split(".").map(Number);
    return (
      a === 0 || a === 10 || a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0) ||
      (a === 198 && (b === 18 || b === 19)) ||
      a >= 224
    );
  }
  const v6 = ip.toLowerCase();
  if (v6.startsWith("::ffff:")) return isPrivateAddress(v6.slice(7));
  return v6 === "::" || v6 === "::1" || v6.startsWith("fc") || v6.startsWith("fd") || v6.startsWith("fe80") || v6.startsWith("ff");
}

/** Accepts "acme.com" or a full URL; returns a normalised https URL or throws. */
export function normaliseUrl(input: string): URL {
  const raw = input.trim();
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    throw new FetchError("That doesn't look like a web address. Try something like acme.com.");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new FetchError("Only http and https addresses work.");
  if (url.username || url.password) throw new FetchError("Remove the username and password from the address.");
  if (!url.hostname.includes(".")) throw new FetchError("That doesn't look like a public web address.");
  url.hash = "";
  return url;
}

export type Resolver = (host: string) => Promise<string[]>;
const dnsResolver: Resolver = async (host) => (await lookup(host, { all: true })).map((r) => r.address);

async function assertPublic(url: URL, resolve: Resolver) {
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const addresses = isIP(host) ? [host] : await resolve(host).catch(() => []);
  if (addresses.length === 0) throw new FetchError(`We couldn't find ${url.hostname}. Check the address.`);
  if (addresses.some(isPrivateAddress)) throw new FetchError("That address points to a private network, so we won't read it.");
}

export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style|noscript|svg|template)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr|\/section|\/article)[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/[ \t\f\v\r]+/g, " ")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .join("\n");
}

/** Same-site links that look like pricing, about, product and similar pages. */
export function pickUsefulLinks(html: string, base: URL, limit = MAX_EXTRA_PAGES): URL[] {
  const found = new Map<string, { url: URL; rank: number }>();
  for (const m of html.matchAll(/<a\s[^>]*href\s*=\s*["']([^"']+)["']/gi)) {
    let u: URL;
    try {
      u = new URL(m[1], base);
    } catch {
      continue;
    }
    if (u.hostname.replace(/^www\./, "") !== base.hostname.replace(/^www\./, "")) continue;
    if (!/^https?:$/.test(u.protocol)) continue;
    u.hash = "";
    u.search = "";
    const path = u.pathname.toLowerCase();
    if (path === "/" || /\.(pdf|png|jpe?g|gif|svg|zip|mp4)$/.test(path)) continue;
    const rank = USEFUL.findIndex((w) => path.includes(w));
    if (rank === -1) continue;
    const key = u.toString().replace(/\/$/, "");
    if (!found.has(key) || found.get(key)!.rank > rank) found.set(key, { url: u, rank });
  }
  return [...found.values()].sort((a, b) => a.rank - b.rank).slice(0, limit).map((v) => v.url);
}

async function fetchHtml(start: URL, resolve: Resolver): Promise<{ url: URL; html: string }> {
  let url = start;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    await assertPublic(url, resolve);
    const res = await fetch(url, {
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { "user-agent": "OutboundLabsResearcher/1.0", accept: "text/html,application/xhtml+xml" },
    }).catch((err: unknown) => {
      throw new FetchError(
        err instanceof Error && err.name === "TimeoutError"
          ? `${url.hostname} took too long to respond.`
          : `We couldn't reach ${url.hostname}.`,
      );
    });
    if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
      url = new URL(res.headers.get("location")!, url);
      continue;
    }
    if (!res.ok) throw new FetchError(`${url.hostname} answered with an error (${res.status}).`);
    const type = res.headers.get("content-type") ?? "";
    if (!type.includes("html")) throw new FetchError("That address isn't a web page.");
    const reader = res.body?.getReader();
    if (!reader) throw new FetchError("The page was empty.");
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BYTES) {
        await reader.cancel();
        break;
      }
      chunks.push(value);
    }
    return { url, html: new TextDecoder().decode(Buffer.concat(chunks)) };
  }
  throw new FetchError("The page redirected too many times.");
}

/** Read the homepage and up to 4 useful pages from the same site. */
export async function readSite(input: string, resolve: Resolver = dnsResolver): Promise<Page[]> {
  const home = await fetchHtml(normaliseUrl(input), resolve);
  const pages: Page[] = [{ url: home.url.toString(), text: htmlToText(home.html).slice(0, MAX_TEXT_PER_PAGE) }];
  const extra = await Promise.allSettled(pickUsefulLinks(home.html, home.url).map((u) => fetchHtml(u, resolve)));
  for (const r of extra) {
    if (r.status === "fulfilled") {
      pages.push({ url: r.value.url.toString(), text: htmlToText(r.value.html).slice(0, MAX_TEXT_PER_PAGE) });
    }
  }
  if (pages.every((p) => p.text.length < 200)) {
    throw new FetchError("The site has almost no readable text. It may load everything with JavaScript. Use the 3 questions instead.");
  }
  return pages;
}

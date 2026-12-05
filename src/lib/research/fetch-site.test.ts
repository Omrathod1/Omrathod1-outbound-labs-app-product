import { describe, expect, it } from "vitest";
import { FetchError, htmlToText, isPrivateAddress, normaliseUrl, pickUsefulLinks, readSite } from "./fetch-site";

describe("isPrivateAddress", () => {
  it.each(["127.0.0.1", "10.1.2.3", "172.20.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "fd00::1", "fe80::1", "::ffff:10.0.0.1"])(
    "blocks %s",
    (ip) => expect(isPrivateAddress(ip)).toBe(true),
  );
  it.each(["8.8.8.8", "104.16.1.1", "2606:4700::1111"])("allows %s", (ip) => expect(isPrivateAddress(ip)).toBe(false));
});

describe("normaliseUrl", () => {
  it("adds https", () => expect(normaliseUrl("acme.com").toString()).toBe("https://acme.com/"));
  it("rejects other schemes", () => expect(() => normaliseUrl("file:///etc/passwd")).toThrow(FetchError));
  it("rejects bare hostnames", () => expect(() => normaliseUrl("localhost")).toThrow(FetchError));
  it("rejects credentials", () => expect(() => normaliseUrl("https://a:b@acme.com")).toThrow(FetchError));
});

describe("readSite", () => {
  it("refuses a host that resolves to a private address", async () => {
    await expect(readSite("internal.example.com", async () => ["10.0.0.5"])).rejects.toThrow(/private network/);
  });
  it("refuses a literal metadata address", async () => {
    await expect(readSite("http://169.254.169.254/latest")).rejects.toThrow(/private network/);
  });
});

describe("htmlToText", () => {
  it("drops scripts and tags and keeps the words", () => {
    const html = "<html><head><style>a{}</style><script>evil()</script></head><body><h1>Kestrel</h1><p>Ops software &amp; more</p></body></html>";
    expect(htmlToText(html)).toBe("Kestrel\nOps software & more");
  });
});

describe("pickUsefulLinks", () => {
  it("keeps same-site pricing and about pages, best first", () => {
    const html = `
      <a href="/blog/post">Blog</a>
      <a href="/about-us">About</a>
      <a href="https://www.acme.com/pricing#plans">Pricing</a>
      <a href="https://other.com/pricing">Other</a>
      <a href="/brochure-pricing.pdf">PDF</a>
      <a href="/customers">Customers</a>`;
    const links = pickUsefulLinks(html, new URL("https://acme.com/"));
    expect(links.map((u) => u.pathname)).toEqual(["/pricing", "/about-us", "/customers"]);
  });
});

import { describe, expect, it } from "vitest";
import { MAX_LINK, pageOf, parseLink, siteOf } from "./pageLink";

// readPage.test.ts holds the links that lead inside, against a server that waits there.
describe("a link", () => {
  it("is kept without what follows people, and without a place on the page", () => {
    expect(parseLink(" \u00A0https://www.Example.com/pie?utm_source=a&id=7&UTM_Medium=b&fbclid=c&gclid=d&mc_cid=e&mc_eid=f&igshid=g&_ga=h&_hsenc=i&srsltid=j&__s=k#steps ")).toBe("https://www.example.com/pie?id=7");
    expect(parseLink("https://example.com/?utm_source=a")).toBe("https://example.com/");
    // These only look like it.
    expect(parseLink("https://example.com/utm_source?recipe=1&clidx=2&dutm_a=3")).toBe("https://example.com/utm_source?recipe=1&clidx=2&dutm_a=3");
  });

  it("may be left out", () => expect([undefined, null, "", "  "].map(parseLink)).toEqual([undefined, undefined, undefined, undefined]));

  it("is refused in words that do not repeat it", () => {
    for (const link of ["pie", "javascript:alert('secret')", "http://example.com/secret", "https://secret@example.com/", "https://:secret@example.com/", "https://example.com:8443/secret", "https://localhost/secret", "https://example.com./secret", "https://10.0.0.1/secret", "https://192.168.10.10/secret"]) {
      expect(() => parseLink(link)).toThrow("A link begins with https:// and the name of a site");
      expect(() => parseLink(link)).not.toThrow(/secret/);
    }
    for (const link of [7, {}, ["https://example.com/"]]) expect(() => parseLink(link)).toThrow("A link must be text");
  });

  it("is of a limited length, as it is kept", () => {
    const base = "https://example.com/";
    expect(parseLink(base + "a".repeat(MAX_LINK - base.length))).toHaveLength(MAX_LINK);
    expect(() => parseLink(base + "a".repeat(MAX_LINK - base.length + 1))).toThrow("A link is at most 2000 characters");
    // One letter can become six when it is written as a link.
    expect(() => parseLink(base + "é".repeat(1_000))).toThrow("A link is at most 2000 characters");
    expect(parseLink(`${base}?utm_source=${"a".repeat(MAX_LINK)}`)).toBe(base);
    expect(pageOf(base + "a".repeat(100_000))).toBeNull();
  });

  it("has a name that a host of the internet can have", () => {
    const [part, long] = ["a".repeat(63), "a".repeat(64)];
    expect(pageOf(`https://${part}.example/`)).not.toBeNull();
    expect(pageOf(`https://${long}.example/`)).toBeNull();
    expect(pageOf(`https://${`${part}.`.repeat(4)}example/`)).toBeNull();
    for (const host of ["my-kitchen.example", "a_b.example", "7.example", "xn--kche-0ra.xn--p1ai"]) expect(pageOf(`https://${host}/`)?.hostname).toBe(host);
  });

  it("of a redirect can be a part of one, and goes on from the page that sent it", () => {
    const from = new URL("https://example.com/a/b");
    expect(["c", "/c", "//pies.example.com/c", "http:/c", "//10.0.0.1/c"].map((link) => pageOf(link, from)?.href)).toEqual(["https://example.com/a/c", "https://example.com/c", "https://pies.example.com/c", undefined, undefined]);
  });

  it("says the site that it is of", () => expect(["https://www.example.com/pie", "https://pies.example.com/", "https://www2.example.com/"].map(siteOf)).toEqual(["example.com", "pies.example.com", "www2.example.com"]));
});

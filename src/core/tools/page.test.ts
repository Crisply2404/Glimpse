import { describe, expect, it } from "vitest";

import { extractPage } from "./html";
import { assertPublicUrl, createPageReader, isPrivateAddress } from "./page";

const publicDns = async () => ["93.184.216.34"];

describe("SSRF guard", () => {
  it("classifies private, loopback, link-local and mapped addresses", () => {
    for (const ip of ["127.0.0.1", "10.1.2.3", "172.20.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "fd00::1", "fe80::1", "::ffff:10.0.0.1"]) {
      expect(isPrivateAddress(ip), ip).toBe(true);
    }
    for (const ip of ["93.184.216.34", "8.8.8.8", "2606:4700::1111"]) expect(isPrivateAddress(ip), ip).toBe(false);
  });

  it("rejects non-http schemes, credentials, odd ports and internal names", async () => {
    await expect(assertPublicUrl("file:///etc/passwd", publicDns)).rejects.toThrow();
    await expect(assertPublicUrl("http://user:pw@example.com", publicDns)).rejects.toThrow();
    await expect(assertPublicUrl("http://example.com:6379", publicDns)).rejects.toThrow();
    await expect(assertPublicUrl("http://localhost/", publicDns)).rejects.toThrow();
    await expect(assertPublicUrl("http://169.254.169.254/latest/meta-data", publicDns)).rejects.toThrow();
  });

  it("rejects public-looking names that resolve to private addresses", async () => {
    await expect(assertPublicUrl("https://evil.example/", async () => ["10.0.0.5"])).rejects.toThrow("内网");
  });

  it("re-checks every redirect hop", async () => {
    const fetchImpl = (async (url: string) => {
      if (url.startsWith("https://example.com")) return new Response(null, { status: 302, headers: { location: "http://127.0.0.1:80/admin" } });
      return new Response("secret", { status: 200, headers: { "content-type": "text/html" } });
    }) as unknown as typeof fetch;
    const reader = createPageReader({ fetchImpl, resolve: publicDns });
    await expect(reader.read("https://example.com/go")).rejects.toThrow("内网");
  });
});

describe("page reading", () => {
  it("extracts title, description, image and body text without scripts or nav", () => {
    const html = `<html><head><title>Fallback</title><meta property="og:title" content="Puddle &amp; Friends">
      <meta name="description" content="A liquid physics game."><meta property="og:image" content="/img/cover.jpg"></head>
      <body><nav>Home | Store</nav><script>var x = 1;</script><main><h1>Puddle</h1><p>Tilt the world to guide the liquid.</p></main></body></html>`;
    const page = extractPage(html, "https://example.com/puddle");
    expect(page.title).toBe("Puddle & Friends");
    expect(page.description).toBe("A liquid physics game.");
    expect(page.imageUrl).toBe("https://example.com/img/cover.jpg");
    expect(page.text).toContain("Tilt the world");
    expect(page.text).not.toContain("var x");
    expect(page.text).not.toContain("Home | Store");
  });

  it("uses the Steam API instead of scraping store pages", async () => {
    const seen: string[] = [];
    const fetchImpl = (async (url: string) => {
      seen.push(url);
      return new Response(
        JSON.stringify({ "48000": { success: true, data: { name: "LIMBO", short_description: "A boy enters LIMBO.", release_date: { date: "2 Aug, 2011" }, platforms: { windows: true } } } }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }) as unknown as typeof fetch;
    const page = await createPageReader({ fetchImpl, resolve: publicDns }).read("https://store.steampowered.com/app/48000/LIMBO/");
    expect(seen[0]).toContain("/api/appdetails?appids=48000");
    expect(page.reader).toBe("steam");
    expect(page.text).toContain("Release date: 2 Aug, 2011");
  });
});

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { afterAll, describe, expect, it } from "vitest";
import { type PageServer, serve } from "./server.ts";

const directory = mkdtempSync(join(tmpdir(), "bench-server-"));
writeFileSync(join(directory, "a.js"), Buffer.alloc(20_000, 97));
writeFileSync(join(directory, "b.js"), Buffer.alloc(20_000, 98));
const page = (name: string) => `<!doctype html><title>${name}</title>`;
const servers: PageServer[] = [];
afterAll(() => {
  for (const server of servers) server.close();
  rmSync(directory, { recursive: true, force: true });
});

describe("page server", () => {
  it("sends precompressed bodies through the same link with their encoded lengths", async () => {
    const gzip = new Map([
      ["/app.html", gzipSync(page("app"))],
      ["/app.js", gzipSync(Buffer.alloc(20_000, 97))],
    ]);
    const server = await serve(directory, page, {
      gzip,
      throttle: { latencyMs: 1, bitsPerSecond: 800_000 },
    });
    servers.push(server);
    for (const [path, encoded] of gzip) {
      const response = await fetch(server.origin + path);
      expect(response.headers.get("content-encoding")).toBe("gzip");
      expect(response.headers.get("content-length")).toBe(String(encoded.length));
      const html = path.endsWith(".html");
      expect(response.headers.get("cache-control")).toBe(html ? "no-store" : "max-age=3600");
      expect(await response.text()).toBe(html ? page("app") : "a".repeat(20_000));
    }
  });

  it("delays every response by the throttle's latency and shares its bandwidth among bodies", async () => {
    // 50 ms, and 800 kbit/s: 100 KB a second, so 20 KB takes 200 ms.
    const server = await serve(directory, page, {
      throttle: { latencyMs: 50, bitsPerSecond: 800_000 },
    });
    servers.push(server);
    const timed = async (...paths: string[]) => {
      const start = performance.now();
      await Promise.all(paths.map(async (path) => (await fetch(server.origin + path)).text()));
      return performance.now() - start;
    };
    expect(await timed("/herceg.html")).toBeGreaterThanOrEqual(48);
    expect(await timed("/a.js")).toBeGreaterThanOrEqual(240);
    // Two at once share the link: both end after their 40 KB together.
    expect(await timed("/a.js", "/b.js")).toBeGreaterThanOrEqual(430);
  });
});

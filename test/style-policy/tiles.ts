// The test tile service (packages/herceg/test/fixtures/tile-server.ts) on a
// loopback origin of its own, as a street-map provider is to the pages:
// `/tiles/...` answers with CORS headers for the asking origin, and
// `/nocors/tiles/...` with none. `/copyright` is the credit's page. Every
// request is recorded, with the headers that say who asked; tiles may not
// be stored, so that no cache hides a tile asked for twice.

import { createServer, type Server } from "node:http";
import { tileResponse } from "../../packages/herceg/test/fixtures/tile-server.ts";

export interface TileRequest {
  /** The path asked for, with its query. */
  path: string;
  referer: string | undefined;
  origin: string | undefined;
}

export interface TileServer {
  origin: string;
  requests: TileRequest[];
  close(): Promise<void>;
}

export async function serveTiles(): Promise<TileServer> {
  const requests: TileRequest[] = [];
  const server: Server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    const origin = request.headers.origin;
    requests.push({ path: url.pathname + url.search, referer: request.headers.referer, origin });
    if (url.pathname === "/copyright") {
      response.writeHead(200, { "content-type": "text/plain" }).end("Test cartographers");
      return;
    }
    const cors = !url.pathname.startsWith("/nocors/");
    const answer = tileResponse(new URL(url.pathname.replace(/^\/nocors/, "") + url.search, url));
    if (!answer) {
      response.writeHead(404).end();
      return;
    }
    setTimeout(() => {
      response.writeHead(answer.status, {
        "content-type": answer.type,
        "cache-control": "no-store",
        ...(cors && {
          "access-control-allow-origin": origin ?? "*",
          ...(origin && { "access-control-allow-credentials": "true", vary: "Origin" }),
        }),
      });
      response.end(answer.body);
    }, answer.delay);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as { port: number };
  return {
    origin: `http://127.0.0.1:${port}`,
    requests,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

import { randomBytes, timingSafeEqual } from "node:crypto";
import { lookup } from "node:dns/promises";
import { createServer, request as httpRequest, type IncomingMessage, type Server } from "node:http";
import { connect, isIP, type Socket } from "node:net";
import { logError } from "@/lib/log";
import { isAllowedOrigin, isPrivateAddress, isPrivateName } from "@/lib/netpolicy";

/**
 * A small filtering proxy that the automation browser must use.
 *
 * Why a proxy: it sees every connection the browser makes, whatever made it: pages,
 * redirects (which browser-side request hooks do not see), frames, workers and
 * WebSockets. It also looks up the address itself and connects to that exact address,
 * so a name cannot answer "public" when checked and "private" when used.
 *
 * Rules (see src/lib/netpolicy.ts): the destination must be a public address, unless
 * its exact scheme, host and port is a website the person allowed.
 * HTTPS passes through untouched (a tunnel); the proxy never reads encrypted traffic.
 */
export interface Guard {
  /** What to hand to the browser. */
  proxy: { server: string; username: string; password: string; bypass: string };
  close(): Promise<void>;
}

type Resolve = typeof lookup;

const HOP = ["connection", "proxy-connection", "proxy-authorization", "keep-alive", "te", "trailer", "transfer-encoding", "upgrade"];

export async function startGuard(allowed: readonly string[], resolve: Resolve = lookup): Promise<Guard> {
  const username = "dohoro";
  const password = randomBytes(24).toString("hex");
  const expected = Buffer.from(`Basic ${Buffer.from(`${username}:${password}`).toString("base64")}`);
  const sockets = new Set<Socket>();

  const authorised = (header: string | undefined) => {
    const got = Buffer.from(header ?? "");
    return got.length === expected.length && timingSafeEqual(got, expected);
  };

  /** The address to connect to, or null if this destination is not allowed. */
  const target = async (scheme: "http:" | "https:" | "tunnel", host: string, port: number): Promise<{ address: string; family: number } | null> => {
    const bare = host.replace(/^\[|\]$/g, "");
    const hostPart = host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;
    // A tunnel does not say whether it carries https or a WebSocket, so either spelling of an allowed site counts.
    const schemes = scheme === "tunnel" ? ["http:", "https:"] : [scheme];
    const isAllowed = schemes.some((sc) => isAllowedOrigin(new URL(`${sc}//${hostPart}:${port}`), allowed));
    if (isIP(bare)) {
      if (!isAllowed && isPrivateAddress(bare)) return null;
      return { address: bare, family: isIP(bare) };
    }
    if (!isAllowed && isPrivateName(bare)) return null;
    let answers: { address: string; family: number }[];
    try {
      answers = await resolve(bare, { all: true, verbatim: true });
    } catch {
      return null;
    }
    if (!answers.length) return null;
    // One private answer is enough to refuse: the browser might otherwise be handed that one.
    if (!isAllowed && answers.some((a) => isPrivateAddress(a.address))) return null;
    // IPv4 first: a name like localhost may list ::1 first while a server listens only on 127.0.0.1.
    return [...answers].sort((x, y) => x.family - y.family)[0]!;
  };

  const blocked = new Set<string>();
  const note = (what: string) => {
    if (blocked.size < 50 && !blocked.has(what)) {
      blocked.add(what);
      logError("Blocked a page request", what);
    }
  };

  const server: Server = createServer(async (req: IncomingMessage, res) => {
    req.on("error", () => res.destroy());
    res.on("error", () => {});
    try {
      if (!authorised(req.headers["proxy-authorization"])) {
        res.writeHead(407, { "proxy-authenticate": 'Basic realm="dohoro"' }).end();
        return;
      }
      let url: URL;
      try {
        url = new URL(req.url ?? "");
      } catch {
        res.writeHead(400).end();
        return;
      }
      if (url.protocol !== "http:") {
        res.writeHead(403).end();
        return;
      }
      const to = await target("http:", url.hostname, Number(url.port || 80));
      if (!to) {
        note(`${url.hostname}`);
        res.writeHead(403, { "content-type": "text/plain" }).end("Blocked by Dohoro: that address is private or not allowed.");
        return;
      }
      const headers = Object.fromEntries(Object.entries(req.headers).filter(([k]) => !HOP.includes(k)));
      const up = httpRequest({ agent: false, host: to.address, family: to.family, port: Number(url.port || 80), method: req.method, path: url.pathname + url.search, headers: { ...headers, host: url.host } }, (r) => {
        const out = Object.fromEntries(Object.entries(r.headers).filter(([k]) => !HOP.includes(k)));
        res.writeHead(r.statusCode ?? 502, out);
        r.pipe(res);
      });
      up.on("error", () => {
        if (!res.headersSent) res.writeHead(502);
        res.end();
      });
      res.on("close", () => up.destroy());
      req.pipe(up);
    } catch {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    }
  });

  // HTTPS and WebSockets arrive as CONNECT tunnels.
  server.on("connect", async (req, client: Socket, head) => {
    // A reset at any moment (browser closing, page navigating away) must never become an uncaught error.
    client.on("error", () => client.destroy());
    const fail = (code: number) => {
      client.end(`HTTP/1.1 ${code} Blocked\r\nconnection: close\r\n\r\n`);
    };
    try {
      if (!authorised(req.headers["proxy-authorization"])) return client.end('HTTP/1.1 407 Proxy Authentication Required\r\nproxy-authenticate: Basic realm="dohoro"\r\nconnection: close\r\n\r\n');
      const m = /^(\[[^\]]+\]|[^:]+):(\d{1,5})$/.exec(req.url ?? "");
      if (!m) return fail(400);
      const port = Number(m[2]);
      const to = await target("tunnel", m[1]!, port);
      if (!to || port < 1 || port > 65535) {
        note(`${m[1]}`);
        return fail(403);
      }
      const up = connect({ host: to.address, family: to.family, port }, () => {
        client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
        if (head.length) up.write(head);
        up.pipe(client);
        client.pipe(up);
      });
      sockets.add(up);
      up.on("close", () => {
        sockets.delete(up);
        client.destroy();
      });
      client.on("close", () => up.destroy());
      const drop = () => {
        up.destroy();
        client.destroy();
      };
      up.on("error", drop);
      up.setTimeout(0);
    } catch {
      client.destroy();
    }
  });
  server.on("connection", (s) => {
    s.on("error", () => s.destroy());
    sockets.add(s);
    s.on("close", () => sockets.delete(s));
  });
  server.on("clientError", (_e, s) => s.destroy());

  await new Promise<void>((ok, bad) => {
    server.once("error", bad);
    server.listen(0, "127.0.0.1", ok);
  });
  const port = (server.address() as { port: number }).port;
  return {
    proxy: { server: `http://127.0.0.1:${port}`, username, password, bypass: "<-loopback>" },
    close: () =>
      new Promise<void>((ok) => {
        for (const s of sockets) s.destroy();
        server.close(() => ok());
      }),
  };
}

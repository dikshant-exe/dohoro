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

/**
 * Companies often allow web access only through their own proxy. If the standard
 * HTTP_PROXY / HTTPS_PROXY / ALL_PROXY / NO_PROXY variables are set, Dohoro's filter sends
 * allowed public traffic on through that proxy. Only plain http:// proxy addresses are
 * supported. Windows or macOS system proxy settings and PAC files are NOT read.
 * Local and private destinations are never sent to it (they stay direct, or are refused).
 */
export interface Upstream {
  host: string;
  port: number;
  auth?: string;
}

function pickEnv(env: Record<string, string | undefined>, names: string[]): string | undefined {
  for (const n of names) {
    const v = env[n] ?? env[n.toLowerCase()];
    if (v) return v;
  }
  return undefined;
}

export function upstreamFor(host: string, port: number, tunnel: boolean, env: Record<string, string | undefined> = process.env): Upstream | null {
  const raw = tunnel ? pickEnv(env, ["HTTPS_PROXY", "HTTP_PROXY", "ALL_PROXY"]) : pickEnv(env, ["HTTP_PROXY", "ALL_PROXY"]);
  if (!raw) return null;
  const bare = host.replace(/^\[|\]$/g, "").toLowerCase().replace(/\.$/, "");
  for (const rule of (pickEnv(env, ["NO_PROXY"]) ?? "").split(",").map((r) => r.trim().toLowerCase()).filter(Boolean)) {
    if (rule === "*") return null;
    const m = /^\.?([^:]+)(?::(\d+))?$/.exec(rule);
    if (!m) continue;
    if (m[2] && Number(m[2]) !== port) continue;
    if (bare === m[1] || bare.endsWith(`.${m[1]}`)) return null;
  }
  try {
    const u = new URL(raw.includes("://") ? raw : `http://${raw}`);
    if (u.protocol !== "http:" || !u.hostname) return null;
    const auth = u.username ? "Basic " + Buffer.from(`${decodeURIComponent(u.username)}:${decodeURIComponent(u.password)}`).toString("base64") : undefined;
    return { host: u.hostname.replace(/^\[|\]$/g, ""), port: Number(u.port || 80), auth };
  } catch {
    return null;
  }
}

/** Addresses that mean "this computer" or "cloud metadata". An allowed website name must never lead here. */
const LOOPBACKISH = /^(127\.|0\.|169\.254\.|::1$|::$|fe80:|::ffff:127\.|::ffff:7f)/i;

const HOP = ["connection", "proxy-connection", "proxy-authorization", "keep-alive", "te", "trailer", "transfer-encoding", "upgrade"];

export async function startGuard(allowed: readonly string[], resolve: Resolve = lookup, env: Record<string, string | undefined> = process.env): Promise<Guard> {
  const username = "dohoro";
  const password = randomBytes(24).toString("hex");
  const expected = Buffer.from(`Basic ${Buffer.from(`${username}:${password}`).toString("base64")}`);
  const sockets = new Set<Socket>();

  const authorised = (header: string | undefined) => {
    const got = Buffer.from(header ?? "");
    return got.length === expected.length && timingSafeEqual(got, expected);
  };

  /** The address to connect to, or null if this destination is not allowed. */
  const target = async (scheme: "http:" | "https:" | "tunnel", host: string, port: number): Promise<{ address: string; family: number; via?: Upstream } | null> => {
    const bare = host.replace(/^\[|\]$/g, "");
    const hostPart = host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;
    // A tunnel does not say whether it carries https or a WebSocket, so either spelling of an allowed site counts.
    const schemes = scheme === "tunnel" ? ["http:", "https:"] : [scheme];
    const isAllowed = schemes.some((sc) => isAllowedOrigin(new URL(`${sc}//${hostPart}:${port}`), allowed));
    if (isIP(bare)) {
      if (!isAllowed && isPrivateAddress(bare)) return null;
      const via = isAllowed || isPrivateAddress(bare) ? null : upstreamFor(bare, port, scheme === "tunnel" || scheme === "https:", env);
      return { address: bare, family: isIP(bare), via: via ?? undefined };
    }
    if (!isAllowed && isPrivateName(bare)) return null;
    let answers: { address: string; family: number }[];
    const via = isAllowed ? null : upstreamFor(bare, port, scheme === "tunnel" || scheme === "https:", env);
    try {
      answers = await resolve(bare, { all: true, verbatim: true });
    } catch {
      // Behind a company proxy only the proxy may be able to look names up. It then decides; we cannot check the address.
      return via ? { address: bare, family: 0, via } : null;
    }
    if (!answers.length) return via ? { address: bare, family: 0, via } : null;
    // A website name you allowed may point at an intranet, never at this computer or a metadata address.
    if (isAllowed && answers.some((a) => LOOPBACKISH.test(a.address)) && !isPrivateName(bare)) return null;
    // One private answer is enough to refuse: the browser might otherwise be handed that one.
    if (!isAllowed && answers.some((a) => isPrivateAddress(a.address))) return null;
    // IPv4 first: a name like localhost may list ::1 first while a server listens only on 127.0.0.1.
    const first = [...answers].sort((x, y) => x.family - y.family)[0]!;
    // Through a company proxy the name is passed on (it connects, not us); our check above still applied.
    return via ? { address: bare, family: 0, via } : first;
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
      const hdrs: Record<string, unknown> = { ...headers, host: url.host };
      if (to.via?.auth) hdrs["proxy-authorization"] = to.via.auth;
      const opts = to.via
        ? { agent: false, host: to.via.host, port: to.via.port, method: req.method, path: url.href, headers: hdrs }
        : { agent: false, host: to.address, family: to.family, port: Number(url.port || 80), method: req.method, path: url.pathname + url.search, headers: hdrs };
      const up = httpRequest(opts as never, (r) => {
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
      if (port < 1 || port > 65535) return fail(400);
      const to = await target("tunnel", m[1]!, port);
      if (!to) {
        note(`${m[1]}`);
        return fail(403);
      }
      const finish = () => {
        client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
        if (head.length) up.write(head);
        up.pipe(client);
        client.pipe(up);
      };
      const up = to.via
        ? connect({ host: to.via.host, port: to.via.port }, () => {
            up.write(`CONNECT ${m[1]}:${port} HTTP/1.1\r\nHost: ${m[1]}:${port}\r\n${to.via!.auth ? `Proxy-Authorization: ${to.via!.auth}\r\n` : ""}\r\n`);
            let buf = Buffer.alloc(0);
            const onData = (d: Buffer) => {
              buf = Buffer.concat([buf, d]);
              const end = buf.indexOf("\r\n\r\n");
              if (end < 0) return buf.length > 16384 ? (up.destroy(), client.end("HTTP/1.1 502 Bad Gateway\r\n\r\n")) : undefined;
              up.off("data", onData);
              if (!/^HTTP\/1\.[01] 200/.test(buf.toString("latin1", 0, end))) return void (up.destroy(), client.end("HTTP/1.1 502 Bad Gateway\r\nconnection: close\r\n\r\n"));
              const rest = buf.subarray(end + 4);
              finish();
              if (rest.length) client.write(rest);
            };
            up.on("data", onData);
          })
        : connect({ host: to.address, family: to.family, port }, finish);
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

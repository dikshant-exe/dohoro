import { NextResponse, type NextRequest } from "next/server";
import { createHash, timingSafeEqual } from "node:crypto";

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** The extension may only pair and send events; both check the pairing code. */
const EXTENSION_PATHS = [/^\/api\/recordings\/pair$/, /^\/api\/recordings\/[^/]+\/events$/];

const RUNNER_PATHS = /^\/(portal(\/|$)|_next\/|api\/health$|favicon|icon)/;
const OPEN_PATHS = /^\/api\/health$/;

/** Slow down guessing and runaway loops on the few endpoints that are worth abusing. */
const LIMITS: { path: RegExp; max: number }[] = [
  { path: /^\/api\/recordings\/pair$/, max: 20 }, // guessing a pairing code
  { path: /^\/api\/(send|deliver|erase|ai)$/, max: 30 },
  { path: /^\/api\/inbox\/[^/]+\/(send|deliver)$/, max: 30 },
  { path: /^\/api\/email$/, max: 120 },
  { path: /^\/api\/mcp$/, max: 600 },
];
const hits = new Map<string, number[]>();

function tooMany(pathname: string, now = Date.now()) {
  const rule = LIMITS.find((l) => l.path.test(pathname));
  if (!rule) return false;
  const recent = (hits.get(pathname) ?? []).filter((t) => now - t < 60_000);
  recent.push(now);
  hits.set(pathname, recent);
  return recent.length > rule.max;
}

const refuse = (status: number, error: string) => NextResponse.json({ error }, { status });

/**
 * One gate for every request:
 *  - the Host must be loopback (stops LAN access and DNS rebinding);
 *  - a browser write must come from this app's own origin;
 *  - a non-browser write (curl, MCP clients, scripts) needs DONEONCE_TOKEN.
 */
function gate(req: NextRequest) {
  const host = req.headers.get("host") ?? "";
  if (!LOOPBACK.has(host.replace(/:\d+$/, ""))) return refuse(403, "Dohoro only answers on localhost.");

  const { pathname } = req.nextUrl;
  // The automation browser may use the sample portal and nothing else of ours.
  if (req.headers.has("x-doneonce-runner") && !RUNNER_PATHS.test(pathname)) {
    return refuse(403, "A workflow cannot control Dohoro itself.");
  }
  // The desktop app: nothing is readable or writable without its own token, so
  // other accounts and programs on this computer cannot use your data.
  const token = process.env.DONEONCE_TOKEN;
  const sent = req.headers.get("authorization") ?? "";
  const wanted = `Bearer ${token ?? ""}`;
  // Compare fixed-length digests, so any header text (including odd characters) is safe to compare.
  const digest = (v: string) => createHash("sha256").update(v).digest();
  const authorised = Boolean(token) && timingSafeEqual(digest(sent), digest(wanted));
  const origin = req.headers.get("origin");
  if (req.method === "POST" && tooMany(pathname)) {
    return NextResponse.json({ error: "Too many requests. Wait a minute and try again." }, { status: 429, headers: { "Retry-After": "60" } });
  }
  if (origin?.startsWith("chrome-extension://") && EXTENSION_PATHS.some((p) => p.test(pathname))) {
    return NextResponse.next();
  }
  // An agent key may call the MCP endpoint and nothing else. The route itself checks the key.
  if (pathname === "/api/mcp" && (req.method === "POST" || (req.method === "GET" && req.headers.get("accept")?.includes("text/event-stream"))) && !origin && req.headers.get("authorization")?.startsWith("Bearer dhk_")) {
    return NextResponse.next();
  }
  if (process.env.DONEONCE_STRICT && !authorised && !OPEN_PATHS.test(pathname)) {
    return refuse(401, "Open Dohoro from its app window, or send its access token.");
  }
  if (origin && origin !== `http://${host}`) return refuse(403, "Cross-origin requests are not accepted.");
  if (["GET", "HEAD", "OPTIONS"].includes(req.method) || origin) return NextResponse.next();

  if (authorised) return NextResponse.next();
  return refuse(401, "Send 'Authorization: Bearer <DONEONCE_TOKEN>' for requests made outside the app.");
}

/**
 * Scripts may run only if they carry this request's one-time number, so injected markup cannot
 * run code. Nothing is loaded from the internet and no other site may frame the app.
 */
export function contentSecurityPolicy(nonce: string, dev = process.env.NODE_ENV === "development") {
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "connect-src 'self'",
  ].join("; ");
}

export function proxy(req: NextRequest) {
  const response = gate(req);
  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const policy = contentSecurityPolicy(nonce);
  // A refusal, or a request that is not a page, only needs the header.
  if (!response.headers.has("x-middleware-next") || req.nextUrl.pathname.startsWith("/api/")) {
    response.headers.set("Content-Security-Policy", policy);
    return response;
  }
  // A page: hand the number to Next.js so it puts it on its own scripts.
  const headers = new Headers(req.headers);
  headers.set("x-nonce", nonce);
  headers.set("content-security-policy", policy);
  const next = NextResponse.next({ request: { headers } });
  next.headers.set("Content-Security-Policy", policy);
  return next;
}

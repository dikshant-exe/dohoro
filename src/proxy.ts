import { NextResponse, type NextRequest } from "next/server";
import { createHash, timingSafeEqual } from "node:crypto";
import { accessToken, runnerValue, sessionCookie, sessionValue } from "@/lib/access";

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

function over(key: string, max: number, now = Date.now()) {
  const recent = (hits.get(key) ?? []).filter((t) => now - t < 60_000);
  recent.push(now);
  hits.set(key, recent);
  return recent.length > max;
}

function tooMany(pathname: string) {
  const rule = LIMITS.find((l) => l.path.test(pathname));
  return rule ? over(pathname, rule.max) : false;
}

// Compare fixed-length digests, so any header text (including odd characters) is safe to compare.
const digest = (v: string) => createHash("sha256").update(v).digest();
const same = (a: string, b: string) => timingSafeEqual(digest(a), digest(b));

/** Shown to a browser that has not signed in. No script, so nothing here needs a nonce. */
function signInPage() {
  return new NextResponse(
    `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Sign in to Dohoro</title>
<body style="font:16px/1.5 system-ui,sans-serif;max-width:32rem;margin:12vh auto;padding:0 1.25rem">
<main><h1>Sign in to Dohoro</h1>
<p>Open the link shown in the window where you started Dohoro, or paste your access key. It is in the file <code>access-token</code> inside your Dohoro data folder.</p>
<form method="get"><label>Access key<br><input name="key" type="password" autocomplete="off" required style="width:100%;padding:.5rem;font:inherit"></label><p><button style="padding:.5rem 1rem;font:inherit">Sign in</button></p></form></main>`,
    { status: 401, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer" } },
  );
}

const refuse = (status: number, error: string) => NextResponse.json({ error }, { status });

/**
 * One gate for every request:
 *  - the Host must be loopback (stops LAN access and DNS rebinding);
 *  - a browser write must come from this app's own origin;
 *  - everything but the health check needs the access token or a signed-in session.
 *    An Origin header proves nothing by itself: any program can send one.
 */
function gate(req: NextRequest) {
  const host = req.headers.get("host") ?? "";
  if (!LOOPBACK.has(host.replace(/:\d+$/, ""))) return refuse(403, "Dohoro only answers on localhost.");

  const { pathname } = req.nextUrl;
  const fromRunner = req.headers.has("x-doneonce-runner");
  // The automation browser may use the sample portal and nothing else of ours.
  if (fromRunner && !RUNNER_PATHS.test(pathname)) {
    return refuse(403, "A workflow cannot control Dohoro itself.");
  }
  const origin = req.headers.get("origin");
  // Counted only for requests that get somewhere, so a stranger cannot use up your limit.
  const pass = () =>
    req.method === "POST" && tooMany(pathname)
      ? NextResponse.json({ error: "Too many requests. Wait a minute and try again." }, { status: 429, headers: { "Retry-After": "60" } })
      : NextResponse.next();
  if (origin?.startsWith("chrome-extension://") && EXTENSION_PATHS.some((p) => p.test(pathname))) {
    return pass();
  }
  // An agent key may call the MCP endpoint and nothing else. The route itself checks the key.
  if (pathname === "/api/mcp" && (req.method === "POST" || (req.method === "GET" && req.headers.get("accept")?.includes("text/event-stream"))) && !origin && req.headers.get("authorization")?.startsWith("Bearer dhk_")) {
    return pass();
  }
  const foreign = Boolean(origin) && origin !== `http://${host}`;
  const elsewhere = () => refuse(403, "Cross-origin requests are not accepted.");
  if (OPEN_PATHS.test(pathname)) return foreign ? elsewhere() : NextResponse.next();

  const port = /:(\d+)$/.exec(host)?.[1] ?? "";
  // The sign-in link. The key is taken out of the address at once.
  const key = req.nextUrl.searchParams.get("key");
  if (key !== null && req.method === "GET" && !pathname.startsWith("/api/")) {
    if (!same(key, accessToken())) {
      return over("sign-in", 20) ? refuse(429, "Too many wrong keys. Wait a minute and try again.") : signInPage();
    }
    const clean = new URL(req.url);
    clean.searchParams.delete("key");
    const response = new NextResponse(null, { status: 303, headers: { location: `http://${host}${clean.pathname}${clean.search}`, "cache-control": "no-store", "referrer-policy": "no-referrer" } });
    response.cookies.set(sessionCookie(port), sessionValue(), { httpOnly: true, sameSite: "strict", path: "/", maxAge: 60 * 60 * 24 * 90 });
    return response;
  }

  const authorised =
    same(req.headers.get("authorization") ?? "", `Bearer ${accessToken()}`) ||
    same(req.cookies.get(sessionCookie(port))?.value ?? "", sessionValue()) ||
    (fromRunner && same(req.headers.get("x-doneonce-runner")!, runnerValue()));
  if (authorised) return foreign ? elsewhere() : pass();

  // A web page from elsewhere is told so, rather than invited to sign in.
  if (foreign && !req.headers.has("authorization")) return elsewhere();
  const wantsPage = ["GET", "HEAD"].includes(req.method) && !pathname.startsWith("/api/") && req.headers.get("accept")?.includes("text/html");
  return wantsPage ? signInPage() : refuse(401, "Sign in to Dohoro, or send 'Authorization: Bearer <access token>'.");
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

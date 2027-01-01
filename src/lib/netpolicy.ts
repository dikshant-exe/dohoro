import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

/**
 * Network policy for the automation browser.
 *
 * A page the browser opens is not trusted. Without a policy, a page (or a workflow that
 * somebody else wrote) could make the browser, which runs on your computer, request
 * things only your computer can reach: Dohoro's own service, a router, a printer, a
 * company intranet or a cloud metadata address. So by default every request a page
 * makes (links, images, scripts, fetches, redirects, WebSockets) may only go to public
 * addresses. The one exception is a website you reviewed and allowed in the workflow
 * (or typed yourself when teaching), and only that exact host and port.
 */

/** IPv4 as four numbers, or null. Browsers and the URL parser already turn 2130706433, 0x7f.1 and 017700000001 into dotted form. */
function v4(ip: string): number[] | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip);
  if (!m) return null;
  const n = m.slice(1).map(Number);
  return n.every((x) => x <= 255) ? n : null;
}

export function isPrivateV4(n: number[]): boolean {
  const [a, b, c] = n as [number, number, number, number];
  return (
    a === 0 || // "this network", and 0.0.0.0 which many systems treat as this computer
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) || // carrier-grade NAT
    (a === 169 && b === 254) || // link-local, including cloud metadata 169.254.169.254
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 0 && c === 0) ||
    (a === 192 && b === 0 && c === 2) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) ||
    (a === 198 && b === 51 && c === 100) ||
    (a === 203 && b === 0 && c === 113) ||
    a >= 224 // multicast, reserved, broadcast
  );
}

/** Expand an IPv6 text address to eight 16-bit groups, or null. */
function v6groups(text: string): number[] | null {
  let s = text.toLowerCase().replace(/^\[|\]$/g, "").split("%")[0]!;
  // An IPv4 tail (::ffff:1.2.3.4) becomes two groups.
  const tail = /(\d+\.\d+\.\d+\.\d+)$/.exec(s);
  if (tail) {
    const q = v4(tail[1]!);
    if (!q) return null;
    s = s.slice(0, -tail[1]!.length) + ((q[0]! << 8) | q[1]!).toString(16) + ":" + ((q[2]! << 8) | q[3]!).toString(16);
  }
  const halves = s.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const rest = halves[1] !== undefined && halves[1] ? halves[1].split(":") : [];
  const fill = halves.length === 2 ? 8 - head.length - rest.length : 0;
  if (fill < 0 || (halves.length === 1 && head.length !== 8)) return null;
  const all = [...head, ...Array(fill).fill("0"), ...rest];
  const nums = all.map((g) => (/^[0-9a-f]{1,4}$/.test(g) ? parseInt(g, 16) : NaN));
  return nums.length === 8 && nums.every((x) => !Number.isNaN(x)) ? nums : null;
}

export function isPrivateV6(text: string): boolean {
  const g = v6groups(text);
  if (!g) return true; // cannot read it: do not trust it
  const [a, b, c, d, e, f, x, y] = g as [number, number, number, number, number, number, number, number];
  if (g.every((v) => v === 0)) return true; // ::
  if (a === 0 && b === 0 && c === 0 && d === 0 && e === 0 && f === 0 && x === 0 && y === 1) return true; // ::1
  // IPv4-mapped (::ffff:a.b.c.d), IPv4-compatible (::a.b.c.d) and NAT64 (64:ff9b::a.b.c.d) carry an IPv4 address.
  const embedded = [x >> 8, x & 255, y >> 8, y & 255];
  if (a === 0 && b === 0 && c === 0 && d === 0 && e === 0 && f === 0xffff) return isPrivateV4(embedded);
  if (a === 0 && b === 0 && c === 0 && d === 0 && e === 0 && f === 0) return isPrivateV4(embedded);
  if (a === 0x64 && b === 0xff9b) return isPrivateV4(embedded);
  if ((a & 0xfe00) === 0xfc00) return true; // unique local fc00::/7
  if ((a & 0xffc0) === 0xfe80) return true; // link-local fe80::/10
  if ((a & 0xffc0) === 0xfec0) return true; // old site-local
  if ((a & 0xff00) === 0xff00) return true; // multicast
  if (a === 0x2002) return isPrivateV4([b >> 8, b & 255, c >> 8, c & 255]); // 6to4 embeds an IPv4 address
  if (a === 0x2001 && b === 0) return true; // Teredo tunnelling
  if (a === 0x2001 && b === 0xdb8) return true; // documentation
  return false;
}

export function isPrivateAddress(ip: string): boolean {
  const kind = isIP(ip.replace(/^\[|\]$/g, ""));
  if (kind === 4) return isPrivateV4(v4(ip)!);
  if (kind === 6) return isPrivateV6(ip);
  return true;
}

/** Names that mean "this computer" or "a private network" whatever the DNS says. */
export function isPrivateName(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/\.$/, "");
  return h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal") || h.endsWith(".lan") || h.endsWith(".home.arpa") || h.endsWith(".corp") || h.endsWith(".intranet") || (!h.includes(".") && !h.startsWith("["));
}

const cache = new Map<string, { at: number; priv: boolean }>();

/** Does this host point at a private or local address? Names are resolved; one private answer is enough to refuse. */
export async function hostIsPrivate(hostname: string, resolve: typeof lookup = lookup): Promise<boolean> {
  const bare = hostname.replace(/^\[|\]$/g, "");
  if (isIP(bare)) return isPrivateAddress(bare);
  // The URL parser has already rewritten odd IPv4 spellings; anything still numeric-looking is refused.
  if (/^[0-9.x]+$/i.test(bare)) return true;
  if (isPrivateName(bare)) return true;
  const hit = cache.get(bare);
  if (hit && Date.now() - hit.at < 30_000) return hit.priv;
  let priv = false;
  try {
    const answers = await resolve(bare, { all: true, verbatim: true });
    priv = answers.some((a) => isPrivateAddress(a.address));
  } catch {
    priv = false; // it does not resolve, so the browser will fail on its own
  }
  if (cache.size > 500) cache.clear();
  cache.set(bare, { at: Date.now(), priv });
  return priv;
}

/** Is this URL one of the sites the person allowed (exact scheme, host and port)? */
export function isAllowedOrigin(url: URL, allowed: readonly string[]): boolean {
  return allowed.some((o) => {
    try {
      return new URL(o).origin === url.origin;
    } catch {
      return false;
    }
  });
}

export type Verdict = { allow: true } | { allow: false; reason: string };

/** The decision for one request URL. */
export async function checkRequest(rawUrl: string, allowed: readonly string[], resolve?: typeof lookup): Promise<Verdict> {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return { allow: false, reason: "invalid address" };
  }
  if (["data:", "blob:", "about:"].includes(url.protocol)) return { allow: true };
  if (!["http:", "https:", "ws:", "wss:"].includes(url.protocol)) return { allow: false, reason: `${url.protocol} addresses are not allowed` };
  const asHttp = new URL(url.href.replace(/^ws/, "http"));
  if (isAllowedOrigin(asHttp, allowed)) return { allow: true };
  if (url.username || url.password) return { allow: false, reason: "addresses with a built-in password are not allowed" };
  if (await hostIsPrivate(url.hostname, resolve)) return { allow: false, reason: "private or local address" };
  return { allow: true };
}

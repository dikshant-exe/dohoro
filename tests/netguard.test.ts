import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { createServer } from "node:http";
import { connect, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { startGuard, upstreamFor, type Guard } from "../src/lib/netguard";

process.env.DONEONCE_DATA = mkdtempSync(join(tmpdir(), "netguard-"));

let seen: string[] = [];
const inner = createServer((req, res) => { seen.push(req.headers.host ?? ""); res.end("inner"); });
let innerPort = 0;
let guard: Guard, open: Guard;
const dns = (async (h: string) => {
  if (h === "rebind.test") return [{ address: "127.0.0.1", family: 4 }];
  if (h === "mixed.test") return [{ address: "93.184.216.34", family: 4 }, { address: "10.0.0.1", family: 4 }];
  if (h === "app.localhost") return [{ address: "127.0.0.1", family: 4 }];
  throw new Error("ENOTFOUND");
}) as never;

before(async () => {
  await new Promise<void>((r) => inner.listen(0, "127.0.0.1", r));
  innerPort = (inner.address() as AddressInfo).port;
  guard = await startGuard([], dns);
  open = await startGuard([`http://127.0.0.1:${innerPort}`, `http://app.localhost:${innerPort}`], dns);
});
after(async () => { await guard.close(); await open.close(); inner.closeAllConnections(); inner.close(); });

const auth = (g: Guard) => "Basic " + Buffer.from(`${g.proxy.username}:${g.proxy.password}`).toString("base64");
const port = (g: Guard) => Number(new URL(g.proxy.server).port);

/** Send raw text to the proxy and return the first status line. */
function raw(g: Guard, text: string): Promise<string> {
  return new Promise((ok) => {
    const s = connect(port(g), "127.0.0.1", () => s.write(text));
    let buf = "";
    s.on("data", (d) => { buf += d; if (buf.includes("\r\n")) { s.destroy(); ok(buf.split("\r\n")[0]!); } });
    s.on("close", () => ok(buf.split("\r\n")[0] ?? ""));
    s.on("error", () => ok("error"));
    setTimeout(() => { s.destroy(); ok("timeout"); }, 4000);
  });
}
const get = (g: Guard, url: string, withAuth = true) => raw(g, `GET ${url} HTTP/1.1\r\nHost: ${new URL(url).host}\r\n${withAuth ? `Proxy-Authorization: ${auth(g)}\r\n` : ""}Connection: close\r\n\r\n`);
const tunnel = (g: Guard, hostport: string, withAuth = true) => raw(g, `CONNECT ${hostport} HTTP/1.1\r\nHost: ${hostport}\r\n${withAuth ? `Proxy-Authorization: ${auth(g)}\r\n` : ""}\r\n`);

describe("the filtering proxy: localhost", () => {
  it("reaches a site on localhost that listens only on IPv4, whichever address the system lists first", async () => {
    const g = await startGuard([`http://localhost:${innerPort}`]);
    try {
      assert.match(await get(g, `http://localhost:${innerPort}/`), /200/);
      assert.match(await tunnel(g, `localhost:${innerPort}`), /200/);
    } finally {
      await g.close();
      seen = [];
    }
  });
});

describe("the filtering proxy", () => {
  it("needs its password, so other programs on this computer cannot use it", async () => {
    assert.match(await get(guard, `http://127.0.0.1:${innerPort}/`, false), /407/);
    assert.match(await tunnel(guard, "example.com:443", false), /407/);
    assert.deepEqual(seen, []);
  });
  it("refuses private destinations by address, by name and by a name that points at one", async () => {
    for (const url of [`http://127.0.0.1:${innerPort}/`, `http://localhost:${innerPort}/`, `http://2130706433:${innerPort}/`, `http://rebind.test:${innerPort}/`, `http://mixed.test:${innerPort}/`, `http://app.localhost:${innerPort}/`]) {
      assert.match(await get(guard, url), /403/, url);
    }
    for (const hp of ["127.0.0.1:" + innerPort, "[::1]:" + innerPort, "rebind.test:443", "mixed.test:443", "10.0.0.1:22", "169.254.169.254:80", "localhost:" + innerPort]) {
      assert.match(await tunnel(guard, hp), /403/, hp);
    }
    assert.deepEqual(seen, [], "nothing reached the inner service");
  });
  it("lets an allowed site through, only that exact host and port", async () => {
    assert.match(await get(open, `http://127.0.0.1:${innerPort}/`), /200/);
    assert.ok(seen.length === 1);
    assert.match(await get(open, `http://app.localhost:${innerPort}/`), /200/, "an allowed local name is used even though it is private");
    assert.match(await get(open, `http://127.0.0.1:${innerPort + 1}/`), /403|502/, "another port is not allowed");
    assert.match(await tunnel(open, `127.0.0.1:${innerPort}`), /200/);
    assert.match(await tunnel(open, `127.0.0.1:22`), /403/);
  });
  it("refuses a name that does not resolve and bad requests", async () => {
    assert.match(await get(guard, "http://nothing.test/"), /403/);
    assert.match(await tunnel(guard, "not-a-host-port"), /400/);
    assert.match(await raw(guard, `GET /relative HTTP/1.1\r\nProxy-Authorization: ${auth(guard)}\r\nHost: x\r\n\r\n`), /400/);
  });
});

describe("company web proxy (HTTP_PROXY, HTTPS_PROXY, NO_PROXY)", () => {
  const log: string[] = [];
  const upstream = createServer((req, res) => { log.push(`GET ${req.url} auth=${req.headers["proxy-authorization"] ? "yes" : "no"}`); res.end("via-upstream"); });
  upstream.on("connect", (req, sock) => { log.push(`CONNECT ${req.url}`); sock.end("HTTP/1.1 200 OK\r\n\r\n"); });
  let upPort = 0;
  const publicDns = (async (h: string) => {
    if (h === "corp-only.test") throw new Error("ENOTFOUND"); // only the company proxy can look this up
    if (h === "rebind.test") return [{ address: "127.0.0.1", family: 4 }];
    return [{ address: "93.184.216.34", family: 4 }];
  }) as never;
  before(async () => { await new Promise<void>((r) => upstream.listen(0, "127.0.0.1", r)); upPort = (upstream.address() as AddressInfo).port; });
  after(() => { upstream.closeAllConnections(); upstream.close(); });
  const env = () => ({ HTTP_PROXY: `http://user:pw@127.0.0.1:${upPort}`, HTTPS_PROXY: `http://127.0.0.1:${upPort}`, NO_PROXY: "skip.test,.internal-direct.test" });

  it("reads the standard variables, honours NO_PROXY, ignores unsupported proxy kinds", () => {
    const e = env();
    assert.equal(upstreamFor("example.com", 80, false, e)?.port, upPort);
    assert.equal(upstreamFor("example.com", 443, true, e)?.auth, undefined);
    assert.ok(upstreamFor("example.com", 80, false, e)?.auth, "credentials in the address become a header");
    assert.equal(upstreamFor("skip.test", 80, false, e), null);
    assert.equal(upstreamFor("a.internal-direct.test", 80, false, e), null);
    assert.equal(upstreamFor("example.com", 80, false, { ...e, NO_PROXY: "*" }), null);
    assert.equal(upstreamFor("example.com", 80, false, { HTTP_PROXY: "socks5://127.0.0.1:1080" }), null);
    assert.equal(upstreamFor("example.com", 80, false, {}), null);
  });
  it("sends allowed public traffic through the company proxy, plain and tunnelled", async () => {
    const g = await startGuard([], publicDns, env());
    try {
      assert.match(await get(g, "http://example.test/page"), /200/);
      assert.match(await tunnel(g, "example.test:443"), /200/);
      assert.ok(log.some((l) => l.startsWith("GET http://example.test/page") && l.endsWith("auth=yes")), log.join("|"));
      assert.ok(log.includes("CONNECT example.test:443"));
      // A name only the company proxy can look up is passed on, not refused.
      assert.match(await get(g, "http://corp-only.test/"), /200/);
    } finally { await g.close(); }
  });
  it("never sends private or local destinations to it, and still refuses them", async () => {
    log.length = 0; seen = [];
    const g = await startGuard([`http://127.0.0.1:${innerPort}`], publicDns, env());
    try {
      assert.match(await get(g, "http://rebind.test/"), /403/);
      assert.match(await tunnel(g, "rebind.test:443"), /403/);
      assert.match(await get(g, "http://10.0.0.1/"), /403/);
      assert.match(await get(g, "http://localhost/"), /403/);
      assert.match(await get(g, `http://127.0.0.1:${innerPort}/`), /200/, "an allowed local site stays direct");
      assert.deepEqual(log, [], "the company proxy saw none of it");
    } finally { await g.close(); }
  });
  it("an allowed website name that points at this computer is refused (DNS rebinding)", async () => {
    const g = await startGuard(["http://rebind.test", "https://rebind.test"], publicDns, {});
    try {
      assert.match(await get(g, "http://rebind.test/"), /403/);
      assert.match(await tunnel(g, "rebind.test:443"), /403/);
    } finally { await g.close(); }
  });
  it("rejects tunnel ports outside 1 to 65535", async () => {
    assert.match(await tunnel(guard, "example.com:0"), /400/);
    assert.match(await tunnel(guard, "example.com:99999"), /400/);
  });
});

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { checkRequest, hostIsPrivate, isPrivateAddress } from "../src/lib/netpolicy";

const fake = (map: Record<string, string[]>) => (async (h: string) => {
  if (!map[h]) throw Object.assign(new Error("ENOTFOUND"), { code: "ENOTFOUND" });
  return map[h]!.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));
}) as never;

describe("network policy: addresses", () => {
  const priv = ["127.0.0.1", "127.1.2.3", "0.0.0.0", "10.0.0.5", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "100.64.0.1", "224.0.0.1", "255.255.255.255",
    "::1", "::", "fe80::1", "fc00::1", "fd12:3456::1", "::ffff:127.0.0.1", "::ffff:7f00:1", "::ffff:192.168.0.1", "64:ff9b::a00:1", "2002:7f00:1::1", "2001:0:1::1", "ff02::1", "[::1]", "not an address"];
  for (const ip of priv) it(`refuses ${ip}`, () => assert.equal(isPrivateAddress(ip), true));
  const pub = ["93.184.216.34", "8.8.8.8", "1.1.1.1", "172.32.0.1", "11.0.0.1", "2606:4700:4700::1111", "::ffff:8.8.8.8", "2001:4860:4860::8888"];
  for (const ip of pub) it(`allows ${ip}`, () => assert.equal(isPrivateAddress(ip), false));
});

describe("network policy: requests", () => {
  const dns = fake({ "example.com": ["93.184.216.34"], "evil.test": ["93.184.216.34", "10.0.0.9"], "rebind.test": ["127.0.0.1"], "v6.test": ["::1"] });
  const blocked = [
    "http://127.0.0.1:3000/api/inbox", "http://localhost/", "http://LOCALHOST:3000/", "http://foo.localhost/", "http://[::1]:3000/",
    "http://2130706433/", "http://0x7f.0.0.1/", "http://017700000001/", "http://127.1/", "http://0/", "http://0.0.0.0:3000/",
    "http://169.254.169.254/latest/meta-data/", "http://10.1.1.1/", "http://192.168.0.1/admin", "http://[::ffff:127.0.0.1]/", "http://[fe80::1]/",
    "http://router.local/", "http://intranet/", "http://printer.lan/", "http://evil.test/", "http://rebind.test/", "http://v6.test/",
    "ws://127.0.0.1:3000/x", "ftp://example.com/x", "file:///etc/passwd", "http://user:pw@example.com/",
  ];
  for (const url of blocked) it(`blocks ${url}`, async () => assert.equal((await checkRequest(url, [], dns)).allow, false));

  it("allows public sites, including their own sub-requests", async () => {
    for (const url of ["https://example.com/a?b=c", "wss://example.com/socket", "data:text/plain,hi", "blob:https://example.com/1"]) assert.equal((await checkRequest(url, [], dns)).allow, true, url);
  });
  it("lets a site you allowed be reached even when it is private, but only that exact origin", async () => {
    const allowed = ["http://192.168.1.20:8080", "http://127.0.0.1:3000"];
    assert.equal((await checkRequest("http://192.168.1.20:8080/app", allowed, dns)).allow, true);
    assert.equal((await checkRequest("http://192.168.1.20:9090/app", allowed, dns)).allow, false, "another port");
    assert.equal((await checkRequest("http://192.168.1.21:8080/app", allowed, dns)).allow, false, "another host");
    assert.equal((await checkRequest("https://192.168.1.20:8080/app", allowed, dns)).allow, false, "another scheme");
    assert.equal((await checkRequest("http://127.0.0.1:3000/portal", allowed, dns)).allow, true);
    assert.equal((await checkRequest("http://127.0.0.1:3001/", allowed, dns)).allow, false);
  });
  it("a name that does not resolve is left to the browser to fail", async () => assert.equal(await hostIsPrivate("nothing.example.org", dns), false));
});

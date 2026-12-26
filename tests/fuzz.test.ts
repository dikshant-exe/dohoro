/** Garbage sent to every route: it is refused politely, never with a crash, and the app keeps working. */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, it } from "node:test";

const BASE = "http://127.0.0.1:3100";
const auth = { authorization: "Bearer test-token" };

const routes = (dir = "src/app/api"): { path: string; methods: string[] }[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = join(dir, e.name);
    if (e.isDirectory()) return routes(full);
    if (e.name !== "route.ts") return [];
    const methods = [...readFileSync(full, "utf8").matchAll(/export (?:async )?function (GET|POST|PUT|PATCH|DELETE)/g)].map((m) => m[1]!);
    const path = "/api/" + relative("src/app/api", dir).split(sep).join("/");
    return [{ path, methods }];
  });

const BODIES: [string, string][] = [
  ["application/json", ""],
  ["application/json", "{"],
  ["application/json", "null"],
  ["application/json", "[]"],
  ["application/json", '"text"'],
  ["application/json", "{}"],
  ["application/json", '{"action":{},"id":[],"workflowId":{"a":1},"csv":5,"inputs":"x","input":[1],"mapping":null,"name":7,"payload":"p","ids":"x","itemIds":[null],"url":[],"events":"x","code":{}}'],
  ["application/json", '{"action":"resume","mode":"batch","workflowId":"\' OR 1=1 --","csv":"a\\n1","mapping":{"__proto__":{"x":1}},"smtp":{"host":1},"ai":"x","step":-1,"index":1e999}'],
  ["application/json", '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":null}'],
  ["application/json", '{"jsonrpc":"2.0","id":{},"method":"tools/call","params":{"name":"prepare_run","arguments":{"workflowId":["x"],"inputs":null,"csv":{"a":1}}}}'],
  ["text/plain", "hello"],
  ["multipart/form-data; boundary=x", "--x\r\nbroken"],
  ["application/json", "[".repeat(100_000)],
];

describe("hostile input on every route", { timeout: 200_000 }, () => {
  it("never answers with a server error, and keeps working", async () => {
    const all = routes();
    assert.ok(all.length > 20, "found the routes");
    const crashes: string[] = [];
    let asked = 0;
    for (const { path, methods } of all) {
      // Erasing is covered on its own. A backup upload is binary, so it gets the same garbage as the rest.
      for (const id of ["nope", "..%2F..%2Fetc%2Fpasswd", "%00"]) {
        const url = BASE + path.replace(/\[[^\]]+\]/g, id);
        for (const method of methods) {
          const bodies = method === "GET" || method === "DELETE" ? [undefined] : BODIES;
          for (const body of bodies) {
            const res = await fetch(url + (method === "DELETE" || method === "GET" ? "?name=..%2F..%2Fx&id=%00&workflowId=%27" : ""), {
              method,
              headers: body ? { ...auth, "content-type": body[0] } : auth,
              body: body?.[1],
            });
            const text = await res.text();
            asked++;
            if (res.status >= 500) crashes.push(`${res.status} ${method} ${path} [${id}] ${body?.[1].slice(0, 80) ?? ""} -> ${text.slice(0, 160)}`);
          }
        }
        if (!path.includes("[")) break;
      }
    }
    assert.ok(asked > 200, `only ${asked} requests`);
    assert.deepEqual([...new Set(crashes)], []);
    assert.equal((await fetch(`${BASE}/api/workflows`, { headers: auth })).status, 200);
  });
});

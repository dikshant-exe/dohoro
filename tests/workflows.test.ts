/** The branch checks can never publish a release, and only main can. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

const ci = readFileSync(".github/workflows/ci.yml", "utf8");
const release = readFileSync(".github/workflows/release.yml", "utf8");

describe("release safety", () => {
  it("the branch and pull request checks cannot publish or write anything", () => {
    assert.ok(!/contents:\s*write/.test(ci), "no write permission");
    assert.ok(!/gh release (create|upload|edit)/.test(ci), "no release commands");
    assert.ok(!/action-gh-release|softprops/.test(ci), "no release action");
    assert.ok(/pull_request:/.test(ci));
    assert.ok(!/branches:\s*\[main\]/.test(ci.split("push:")[1]?.split("workflow_dispatch")[0] ?? ""), "does not run as the release");
  });

  it("only the main branch can publish, even by a manual run", () => {
    const publish = release.slice(release.indexOf("  publish:"));
    assert.match(publish, /if:\s*github\.ref == 'refs\/heads\/main'/);
    assert.match(release, /on:\s*\n\s*push:\s*\n\s*branches:\s*\[main\]/, "pushes to main only");
    // Writing to releases is allowed in the publish job and nowhere else.
    const before = release.slice(0, release.indexOf("  publish:"));
    assert.ok(!/contents:\s*write/.test(before), "no write permission before the publish job");
  });

  it("both workflows use the same, current versions of the shared actions", () => {
    for (const action of ["checkout", "setup-node", "upload-artifact", "download-artifact"]) {
      const used = (text: string) => [...text.matchAll(new RegExp(`actions/${action}@(v\\d+)`, "g"))].map((m) => m[1]);
      const all = new Set([...used(ci), ...used(release)]);
      assert.ok(all.size <= 1, `${action} versions differ: ${[...all]}`);
    }
  });
});

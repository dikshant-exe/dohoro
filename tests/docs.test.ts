import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import { describe, it } from "node:test";

const files = ["README.md", ...readdirSync("docs").filter((f) => f.endsWith(".md")).map((f) => join("docs", f))];

describe("documentation links", () => {
  it("every relative link points at a file that exists, and none climb out of the repository", () => {
    const bad: string[] = [];
    for (const f of files) {
      for (const m of readFileSync(f, "utf8").matchAll(/\]\(([^)\s#]+)(#[^)]*)?\)/g)) {
        const target = m[1]!;
        if (/^(https?:|mailto:)/.test(target)) continue;
        const path = normalize(join(dirname(f), target));
        if (path.startsWith("..") || !existsSync(path)) bad.push(`${f} -> ${target}`);
      }
    }
    assert.deepEqual(bad, []);
  });
  it("the download links name the repository's releases page", () => {
    const readme = readFileSync("README.md", "utf8");
    assert.match(readme, /\(https:\/\/github\.com\/dikshant-exe\/dohoro\/releases\/latest\)/);
  });
});

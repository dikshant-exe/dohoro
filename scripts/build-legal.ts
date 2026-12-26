/** Writes the website's legal pages, LICENSE and the third-party notices. Run after changing src/lib/legal.ts or dependencies. */
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { LEGAL_VERSION, OWNER, PRIVACY, TERMS, type Section } from "../src/lib/legal";

const SITE = "https://dikshant-exe.github.io/dohoro/";
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function page(file: string, title: string, sections: Section[]) {
  writeFileSync(
    `docs/${file}`,
    `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} – Dohoro</title>
<meta name="description" content="Dohoro ${title.toLowerCase()}.">
<link rel="canonical" href="${SITE}${file}">
<style>
  body { margin:0; background:#fafafa; color:#18181b; font:16px/1.6 system-ui, -apple-system, "Segoe UI", sans-serif; }
  main { max-width:700px; margin:0 auto; padding:24px 20px 48px; }
  a { color:#1d4ed8; }
  h2 { font-size:1.15rem; margin-top:32px; }
</style>
</head>
<body>
<main>
<p><a href="./">Dohoro</a></p>
<h1>${title}</h1>
<p>Version ${LEGAL_VERSION}.</p>
${sections.map((s) => `<h2>${esc(s.title)}</h2>\n${s.text.map((t) => `<p>${esc(t)}</p>`).join("\n")}`).join("\n")}
</main>
</body>
</html>
`,
  );
}

page("terms.html", "Terms of use", TERMS);
page("privacy.html", "Privacy", PRIVACY);

const wrap = (s: string) => s.replace(/(.{1,78})(\s+|$)/g, "$1\n").trimEnd();
writeFileSync(
  "LICENSE",
  `Dohoro\nCopyright (c) 2026 ${OWNER}. All rights reserved.\n\n${TERMS.map((s) => `${s.title.toUpperCase()}\n\n${s.text.map(wrap).join("\n\n")}`).join("\n\n")}\n`,
);

// Every package that ships with the app, with its own licence text.
const found = new Map<string, string>();
function visit(name: string, from: string) {
  if (name === "sharp" || name.startsWith("@img/")) return; // not shipped, see next.config.ts
  let dir = from;
  while (!existsSync(join(dir, "node_modules", name, "package.json"))) {
    if (dirname(dir) === dir) return; // an optional package for another system
    dir = dirname(dir);
  }
  const path = join(dir, "node_modules", name);
  const pkg = JSON.parse(readFileSync(join(path, "package.json"), "utf8"));
  const key = `${pkg.name} ${pkg.version}`;
  if (found.has(key)) return;
  const texts = readdirSync(path)
    .filter((f) => /^(licen[cs]e|notice|copying|third.?party)/i.test(f) && !/\.(js|ts|json)$/i.test(f))
    .sort()
    .map((f) => readFileSync(join(path, f), "utf8").trim());
  const author = typeof pkg.author === "string" ? pkg.author : (pkg.author?.name ?? "");
  found.set(key, `${key}\nLicence: ${pkg.license ?? "see package"}${author ? `\nAuthor: ${author}` : ""}\n${texts.length ? `\n${texts.join("\n\n")}` : ""}`);
  for (const dep of Object.keys({ ...pkg.dependencies, ...pkg.optionalDependencies })) visit(dep, path);
}
const root = JSON.parse(readFileSync("package.json", "utf8"));
for (const dep of [...Object.keys(root.dependencies), "tailwindcss"]) visit(dep, process.cwd());
writeFileSync(
  "public/third-party-notices.txt",
  `Dohoro includes the open-source software below, each under its own licence.\nThe desktop app is built with Electron; its notices are in the app's install folder.\n\n${[...found.keys()].sort().map((k) => found.get(k)).join(`\n\n${"-".repeat(70)}\n\n`)}\n`,
);
console.log(`Notices for ${found.size} packages.`);

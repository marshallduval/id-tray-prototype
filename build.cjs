// Build the standalone download and the explicitly allowlisted Pages artifact.
const fs = require("node:fs");
const path = require("node:path");

const root = __dirname;
const src = path.join(root, "prototype", "src");
const dist = path.join(root, "dist");
const site = path.join(dist, "site");
const read = file => fs.readFileSync(path.join(src, file), "utf8");
const safeScript = text => text.replace(/<\/script/gi, "<\\/script");

let html = read("index.html");
const replacements = [
  [/<link rel="stylesheet" href="styles\.css">/, `<style>\n${read("styles.css")}\n</style>`],
  [/<script id="zx-js" src="js\/zx\.js"><\/script>/, `<script id="zx-js">\n${safeScript(read("js/zx.js"))}\n</script>`],
  [/<script src="js\/core\.js"><\/script>/, `<script>\n${safeScript(read("js/core.js"))}\n</script>`],
  [/<script src="js\/app\.js"><\/script>/, `<script>\n${safeScript(read("js/app.js"))}\n</script>`],
  [/\{\{ZX_WASM\}\}/, read("assets/decoder.wasm.base64")],
  [/\{\{CA_SDK\}\}/, safeScript(read("ca-sdk.js.txt"))],
  [/\{\{DESIGN_ERAS\}\}/, read("data/design_eras.json").trim()],
  [/\{\{DDB_COVERAGE\}\}/, read("data/ddb_coverage.json").trim()],
  [/\{\{CA_DID\}\}/, read("data/ca-did.json").trim()],
  [/\{\{ISSUERS\}\}/, read("data/issuers.json").trim()],
  [/\{\{AAMVA_VERSIONS\}\}/, read("data/aamva_versions.json").trim()],
  [/\{\{ISSUER_SIGNATURES\}\}/, read("data/issuer_signatures.json").trim()]
];
for (const [pattern, replacement] of replacements) {
  if (!pattern.test(html)) throw new Error(`Build placeholder not found: ${pattern}`);
  html = html.replace(pattern, () => replacement);
}
if (/\{\{(?:ZX_WASM|CA_SDK|DESIGN_ERAS|DDB_COVERAGE|CA_DID|ISSUERS|AAMVA_VERSIONS|ISSUER_SIGNATURES)\}\}/.test(html)) {
  throw new Error("Unresolved build placeholder");
}

// Keep generated output confined to this project's disposable dist directory.
fs.rmSync(dist, { recursive: true, force: true });
fs.mkdirSync(path.join(site, "demo"), { recursive: true });
fs.writeFileSync(path.join(dist, "barcode-check.html"), html);
fs.copyFileSync(path.join(root, "site", "public", "index.html"), path.join(site, "index.html"));
fs.writeFileSync(path.join(site, "demo", "barcode-check.html"), html);
fs.copyFileSync(path.join(root, "prototype", "THIRD_PARTY_NOTICES.md"), path.join(site, "demo", "THIRD_PARTY_NOTICES.md"));

const expected = ["demo/THIRD_PARTY_NOTICES.md", "demo/barcode-check.html", "index.html"];
const actual = [];
function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else actual.push(path.relative(site, full).split(path.sep).join("/"));
  }
}
walk(site);
actual.sort();
if (JSON.stringify(actual) !== JSON.stringify(expected)) {
  throw new Error(`Pages artifact allowlist mismatch: ${actual.join(", ")}`);
}
console.log(`Built standalone HTML (${Buffer.byteLength(html)} bytes) and Pages artifact (${actual.join(", ")})`);

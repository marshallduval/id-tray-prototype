// Build the standalone single-file HTML (dist/barcode-check.html) and allowlisted Pages artifact (dist/site/).
// Uses esbuild to roll the modular ES modules under prototype/src/js/ into one classic IIFE script for file:// portability.
// Works identically from either the research repo root or the mirrored public-prototype repo root.

const fs = require("node:fs");
const path = require("node:path");

function resolveEsbuild(root) {
  const candidates = [
    path.join(root, "node_modules", "esbuild"),
    path.join(root, "prototype", "node_modules", "esbuild")
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return require(c);
  }
  return require("esbuild");
}

function build(root = path.resolve(__dirname, "..", "..")) {
  const esbuild = resolveEsbuild(root);
  const src = path.join(root, "prototype", "src");
  const dist = path.join(root, "dist");
  const site = path.join(dist, "site");
  const read = file => fs.readFileSync(path.join(src, file), "utf8");
  const safeScript = text => text.replace(/<\/script/gi, "<\\/script");
  const safeJson = text => text.trim().replace(/</g, "\\u003c");

  const bundledJs = esbuild.buildSync({
    entryPoints: [path.join(src, "js", "ui", "main.js")],
    bundle: true,
    format: "iife",
    platform: "browser",
    target: "es2022",
    write: false
  });
  const appCode = bundledJs.outputFiles[0].text;
  const wasmB64 = fs.readFileSync(path.join(src, "assets", "decoder.wasm")).toString("base64");

  const payloads = [
    `<script id="zx-wasm" type="application/octet-stream">${wasmB64}</script>`,
    `<script id="ca-sdk" type="text/plain">${safeScript(read("vendor/ca-sdk.js"))}</script>`,
    `<script id="design-eras" type="application/json">${safeJson(read("data/design_eras.json"))}</script>`,
    `<script id="ddb-coverage" type="application/json">${safeJson(read("data/ddb_coverage.json"))}</script>`,
    `<script id="ca-did" type="application/json">${safeJson(read("data/ca-did.json"))}</script>`,
    `<script id="issuers" type="application/json">${safeJson(read("data/issuers.json"))}</script>`,
    `<script id="aamva-versions" type="application/json">${safeJson(read("data/aamva_versions.json"))}</script>`,
    `<script id="issuer-signatures" type="application/json">${safeJson(read("data/issuer_signatures.json"))}</script>`
  ].join("\n");

  let html = read("index.html");
  const replacements = [
    // Single-file build needs no 'self' fetches or external script/style loads.
    [
      /content="default-src 'none'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; connect-src 'self' https:\/\/credentials\.dmv\.ca\.gov https:\/\/api\.credentials\.dmv\.ca\.gov; base-uri 'none'; form-action 'none'"/,
      `content="default-src 'none'; script-src 'unsafe-inline' 'wasm-unsafe-eval'; style-src 'unsafe-inline'; connect-src https://credentials.dmv.ca.gov https://api.credentials.dmv.ca.gov; base-uri 'none'; form-action 'none'"`
    ],
    [/<link rel="stylesheet" href="styles\.css">/, `<style>\n${read("styles.css")}\n</style>`],
    [/<!-- BUNDLE_PAYLOADS -->/, payloads],
    [/<script id="zx-js" src="vendor\/zx\.js"><\/script>/, `<script id="zx-js">\n${safeScript(read("vendor/zx.js"))}\n</script>`],
    [/<script id="app-main" type="module" src="js\/ui\/main\.js"><\/script>/, `<script>\n${safeScript(appCode)}\n</script>`]
  ];
  for (const [pattern, replacement] of replacements) {
    if (!pattern.test(html)) throw new Error(`Build placeholder not found: ${pattern}`);
    html = html.replace(pattern, () => replacement);
  }

  // Keep generated output confined to this project's disposable dist directory.
  fs.rmSync(dist, { recursive: true, force: true });
  fs.mkdirSync(path.join(site, "demo"), { recursive: true });
  fs.writeFileSync(path.join(dist, "barcode-check.html"), html);
  fs.copyFileSync(path.join(root, "site", "public", "index.html"), path.join(site, "about.html"));
  // The hosted copy links back to the app (one entry path); the downloadable dist/barcode-check.html stays unchanged.
const hostedNote = '<p class="note">Offline copy of the scan check. The full <a href="../">ID design data</a> site has the issuer and era data this check links to.</p>';
fs.writeFileSync(path.join(site, "demo", "barcode-check.html"), html.replace("</span></h1>", "</span></h1>" + hostedNote));
  fs.copyFileSync(path.join(root, "prototype", "THIRD_PARTY_NOTICES.md"), path.join(site, "demo", "THIRD_PARTY_NOTICES.md"));

  const expected = ["about.html", "demo/THIRD_PARTY_NOTICES.md", "demo/barcode-check.html"];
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
}

module.exports = { build };

if (require.main === module) {
  build();
}

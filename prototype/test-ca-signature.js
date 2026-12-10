// Runs the California DMV SDK bundle and verify/ca-vc.js against the SDK's own UAT test barcodes (fake persons).
// No network: global fetch is replaced by a stub that throws; caSigCheck answers only the did.json URL from the supplied text.
// Usage: node test-ca-signature.js   (Node 18+)
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { pathToFileURL } = require("url");
const { loadIssuers, loadAamvaVersions, loadIssuerSignatures } = require("./tools/embed-data.cjs");

const sdk = fs.readFileSync(path.join(__dirname, "src", "vendor", "ca-sdk.js"), "utf8");
const prodDid = fs.readFileSync(path.join(__dirname, "src", "data", "ca-did.json"), "utf8");
const V = require("./test-fixtures/ca-uat-vectors.js");
const uatDid = fs.readFileSync(path.join(__dirname, "test-fixtures", "did-uat.json"), "utf8");

const root = path.join(__dirname, "..");
const tables = {
  iins: loadIssuers(root),
  editions: loadAamvaVersions(root),
  issuerSigs: loadIssuerSignatures(root)
};

let failures = 0;
function expect(name, cond, extra) {
  if (!cond) { failures++; console.log("FAIL:", name, extra || ""); }
  else console.log("ok  :", name);
}

const fetched = [];
globalThis.fetch = () => { fetched.push("raw"); throw new Error("network is off in this test"); };
globalThis.self = globalThis; // the SDK bundle expects a browser global
new Function(sdk)();
const verify = globalThis.cadmvVerify;
const UAT = { mode: "uat", didUrl: "https://uat-credentials.dmv.ca.gov/.well-known/did.json", date: "2026-11-25" };
const has = (rows, level, what) => rows.some(r => r.level === level && r.what === what);

(async () => {
  const core = await import(pathToFileURL(path.join(__dirname, "src", "js", "core", "index.js")).href);
  const ca = await import(pathToFileURL(path.join(__dirname, "src", "js", "verify", "ca-vc.js")).href);

  // Embedded files
  expect("embedded snapshot hash matches CA_PROD.sha256", crypto.createHash("sha256").update(prodDid.trim()).digest("hex").toUpperCase() === ca.CA_PROD.sha256);
  expect("embedded snapshot is the production DID", JSON.parse(prodDid).id === "did:web:credentials.dmv.ca.gov");
  expect("UAT fixture hash", crypto.createHash("sha256").update(fs.readFileSync(path.join(__dirname, "test-fixtures", "did-uat.json"))).digest("hex").toUpperCase() === "A2B269CF10581CFA2FF6ABC0D1F7CAA37FB1F042E65C01C6A1DD0265B0E4C74A");
  expect("SDK global loaded", typeof verify === "function");

  // Run first: the SDK's did:web resolver caches a key for the life of the process, so a later run would still find it.
  // Unknown key -> could not check
  let rows = await ca.caSigCheck(V.valid, UAT, uatDid.split("#vm-vcb-1").join("#vm-vcb-9"), verify);
  expect("key not in snapshot: could not check (CANT)", has(rows, "CANT", "California signature: could not check"), JSON.stringify(rows));

  // Valid -> valid; status never asked, "revocation not checked" shown (offline mode)
  rows = await ca.caSigCheck(V.valid, UAT, uatDid, verify);
  expect("valid UAT card: California signature: valid (OK)", has(rows, "OK", "California signature: valid"), JSON.stringify(rows));
  expect("valid: shows key snapshot date", /Key snapshot dated 2026-11-25\./.test(rows[0].detail));
  expect("valid offline: revocation info row present", rows.some(r => r.what === "Revocation" && r.level === "INFO" && /not checked/.test(r.detail)));
  expect("valid: no revoked wording", !JSON.stringify(rows).toLowerCase().includes("revoked"));

  // caRows mapping for the live revocation path (no network; fabricated SDK answers).
  const liveOk = ca.caRows({ valid: true }, null, { date: "2026-11-25", revocationChecked: true });
  expect("live unrevoked: OK row naming status list verified", liveOk.some(r => r.what === "Revocation" && r.level === "OK" && /status list verified/.test(r.detail)), JSON.stringify(liveOk));
  const liveBad = ca.caRows({ valid: false, error: { message: "Status error" } }, null, { date: "2026-11-25", revocationChecked: true });
  expect("live revoked/unreachable: LOOK row, both causes named", liveBad.some(r => r.what === "Revocation" && r.level === "LOOK" && /revocation bit is set/.test(r.detail) && /status service did not answer/.test(r.detail)), JSON.stringify(liveBad));
  const offlineRow = ca.caRows({ valid: true }, null, { date: "2026-11-25" });
  expect("offline: INFO row without live wording", offlineRow.some(r => r.what === "Revocation" && r.level === "INFO" && /offline/.test(r.detail)));

  // Text as it comes back from a textarea (CR turned into LF): restored before verifying
  const lf = V.valid.replace(/\r/g, "\n");
  expect("caRestore undoes CR->LF", ca.caRestore(lf) === V.valid);
  rows = await ca.caSigCheck(lf, UAT, uatDid, verify);
  expect("valid card pasted with LF instead of CR: valid", has(rows, "OK", "California signature: valid"), JSON.stringify(rows));

  // Tampered -> invalid (LOOK); SDK's own "revoked" example fails the signature too
  rows = await ca.caSigCheck(V.valid.replace("DACTOMTEST", "DACTOMTESX"), UAT, uatDid, verify);
  expect("altered first name: invalid (LOOK)", has(rows, "LOOK", "California signature: invalid"), JSON.stringify(rows));
  rows = await ca.caSigCheck(V.sigInvalid, UAT, uatDid, verify);
  expect("SDK appendix-B card: invalid (LOOK)", has(rows, "LOOK", "California signature: invalid"), JSON.stringify(rows));

  // Production snapshot cannot verify a UAT-signed card: not "valid", not "invalid"
  rows = await ca.caSigCheck(V.valid, ca.CA_PROD, prodDid, verify);
  expect("UAT card against production snapshot: could not check", has(rows, "CANT", "California signature: could not check"), JSON.stringify(rows));
  // Garbage / library missing
  rows = await ca.caSigCheck("not a barcode", UAT, uatDid, verify);
  expect("garbage text: could not check", has(rows, "CANT", "California signature: could not check"), JSON.stringify(rows));
  rows = await ca.caSigCheck(V.valid, UAT, uatDid, undefined);
  expect("library missing: could not check", has(rows, "CANT", "California signature: could not check"));

  // The guard rejects any other URL and restores fetch afterwards
  const before = globalThis.fetch;
  let blocked = null;
  const probe = async () => { try { await globalThis.fetch("https://example.com/x"); } catch (e) { blocked = e.message; } return { valid: false, error: new Error("probe") }; };
  rows = await ca.caSigCheck(V.valid, UAT, uatDid, probe);
  expect("guard rejects other URLs", /Blocked/.test(blocked || ""), blocked);
  expect("fetch restored after the call", globalThis.fetch === before);
  expect("raw network stub was never reached", fetched.length === 0);

  // Page flow: merge replaces the CORE placeholder and drives the verdict
  const today = new Date(Date.UTC(2026, 10, 25));
  const res = core.check(V.valid, today, undefined, tables);
  expect("CA card with ZCE is picked up", ca.caApplies(res, tables.iins));
  expect("CORE placeholder present before merge", res.checks.some(c => c.what === "California signed barcode (ZCE)"));
  ca.caMerge(res, await ca.caSigCheck(V.valid, UAT, uatDid, verify));
  expect("placeholder removed after merge", !res.checks.some(c => c.what === "California signed barcode (ZCE)"));
  expect("merged: signature row present", has(res.checks, "OK", "California signature: valid"));
  expect("not a CA card: no signature check", !ca.caApplies(core.check(core.SAMPLES.good, today, undefined, tables), tables.iins));
  // Gate: a ZCE that is not a VC Barcode never triggers the SDK
  const fakeZce = V.valid.replace(/ZCE[^\r\n]*/, "ZCEhello");
  expect("ZCE without a VC Barcode: SDK not triggered", !ca.caApplies(core.check(fakeZce, today, undefined, tables), tables.iins));
  expect("ZCE without a VC Barcode: flagged malformed", core.check(fakeZce, today, undefined, tables).checks.some(c => c.level === "LOOK" && c.what === "California signed barcode malformed"));
  // Check that the SDK is not loaded eagerly in src/index.html
  const indexHtml = fs.readFileSync(path.join(__dirname, "src", "index.html"), "utf8");
  expect("SDK is not loaded at page load in src/index.html", !/ca-sdk\.js/.test(indexHtml));

  console.log(failures ? failures + " failure(s)" : "all passed");
  process.exit(failures ? 1 : 0);
})();

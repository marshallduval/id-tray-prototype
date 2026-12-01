// Runs the SDK bundle and the SIGCHECK block embedded in barcode-check.html against the SDK's own UAT test barcodes (fake persons).
// No network: global fetch is replaced by a stub that throws; the page's guard answers only the did.json URL from the supplied text.
// Usage: node test-ca-signature.js   (Node 18+)
const fs = require("fs");
const path = require("path");
const app = fs.readFileSync(path.join(__dirname, "src", "js", "app.js"), "utf8");
const coreFile = fs.readFileSync(path.join(__dirname, "src", "js", "core.js"), "utf8");
const between = (s, a, b) => s.slice(s.indexOf(a), s.indexOf(b, s.indexOf(a)));
const sdk = fs.readFileSync(path.join(__dirname, "src", "ca-sdk.js.txt"), "utf8");
const prodDid = fs.readFileSync(path.join(__dirname, "src", "data", "ca-did.json"), "utf8");
const sig = between(app, "// SIGCHECK-START", "// SIGCHECK-END");
const core = between(coreFile, "// CORE-START", "// CORE-END");
const V = require("./test-fixtures/ca-uat-vectors.js");
const uatDid = fs.readFileSync(path.join(__dirname, "test-fixtures", "did-uat.json"), "utf8");
const crypto = require("crypto");

const { loadIssuers, loadAamvaVersions, loadIssuerSignatures } = require("./tools/embed-data.cjs");
const root = path.join(__dirname, "..");
const injectData = "; IINS = " + JSON.stringify(loadIssuers(root)) + "; EDITIONS = " + JSON.stringify(loadAamvaVersions(root)) +
  "; ISSUER_SIGS = " + JSON.stringify(loadIssuerSignatures(root)) + ";";

let failures = 0;
function expect(name, cond, extra) { if (!cond) { failures++; console.log("FAIL:", name, extra || ""); } else console.log("ok  :", name); }

const fetched = [];
globalThis.fetch = () => { fetched.push("raw"); throw new Error("network is off in this test"); };
globalThis.self = globalThis; // the bundle expects a browser global
new Function(sdk)();
const A = new Function(core + injectData + sig + "; return { caRestore, caApplies, caSigCheck, caMerge, caRows, CA_PROD, check, verdict, SAMPLES };")();
const verify = globalThis.cadmvVerify;
const UAT = { mode: "uat", didUrl: "https://uat-credentials.dmv.ca.gov/.well-known/did.json", date: "2026-11-25" };
const first = rows => rows[0];
const has = (rows, level, what) => rows.some(r => r.level === level && r.what === what);

(async () => {
  // Embedded files
  expect("embedded snapshot hash matches CA_PROD.sha256", crypto.createHash("sha256").update(prodDid.trim()).digest("hex").toUpperCase() === A.CA_PROD.sha256);
  expect("embedded snapshot is the production DID", JSON.parse(prodDid).id === "did:web:credentials.dmv.ca.gov");
  expect("UAT fixture hash", crypto.createHash("sha256").update(fs.readFileSync(path.join(__dirname, "test-fixtures", "did-uat.json"))).digest("hex").toUpperCase() === "A2B269CF10581CFA2FF6ABC0D1F7CAA37FB1F042E65C01C6A1DD0265B0E4C74A");
  expect("SDK global loaded", typeof verify === "function");

  // Run first: the SDK's did:web resolver caches a key for the life of the process, so a later run would still find it.
  // Unknown key -> could not check
  let rows = await A.caSigCheck(V.valid, UAT, uatDid.split("#vm-vcb-1").join("#vm-vcb-9"), verify);
  expect("key not in snapshot: could not check (CANT)", has(rows, "CANT", "California signature: could not check"), JSON.stringify(rows));

  // Valid -> valid; status never asked, "revocation not checked" shown (offline mode)
  rows = await A.caSigCheck(V.valid, UAT, uatDid, verify);
  expect("valid UAT card: California signature: valid (OK)", has(rows, "OK", "California signature: valid"), JSON.stringify(rows));
  expect("valid: shows key snapshot date", /Key snapshot dated 2026-11-25\./.test(rows[0].detail));
  expect("valid offline: revocation info row present", rows.some(r => r.what === "Revocation" && r.level === "INFO" && /not checked/.test(r.detail)));
  expect("valid: no revoked wording", !JSON.stringify(rows).toLowerCase().includes("revoked"));

  // caRows mapping for the live revocation path (no network; fabricated SDK answers).
  // SDK shape (verified live 2026-11-30): verifyStatus:true gives r.valid true only when
  // signature AND status bitstring verify; revoked and unreachable both give r.valid false.
  const liveOk = A.caRows({ valid: true }, null, { date: "2026-11-25", revocationChecked: true });
  expect("live unrevoked: OK row naming status list verified", liveOk.some(r => r.what === "Revocation" && r.level === "OK" && /status list verified/.test(r.detail)), JSON.stringify(liveOk));
  const liveBad = A.caRows({ valid: false, error: { message: "Status error" } }, null, { date: "2026-11-25", revocationChecked: true });
  expect("live revoked/unreachable: LOOK row, both causes named", liveBad.some(r => r.what === "Revocation" && r.level === "LOOK" && /revocation bit is set/.test(r.detail) && /status service did not answer/.test(r.detail)), JSON.stringify(liveBad));
  const offlineRow = A.caRows({ valid: true }, null, { date: "2026-11-25" });
  expect("offline: INFO row without live wording", offlineRow.some(r => r.what === "Revocation" && r.level === "INFO" && /offline/.test(r.detail)));

  // Text as it comes back from a textarea (CR turned into LF): restored before verifying
  const lf = V.valid.replace(/\r/g, "\n");
  expect("caRestore undoes CR->LF", A.caRestore(lf) === V.valid);
  rows = await A.caSigCheck(lf, UAT, uatDid, verify);
  expect("valid card pasted with LF instead of CR: valid", has(rows, "OK", "California signature: valid"), JSON.stringify(rows));

  // Tampered -> invalid (LOOK); SDK's own "revoked" example fails the signature too
  rows = await A.caSigCheck(V.valid.replace("DACTOMTEST", "DACTOMTESX"), UAT, uatDid, verify);
  expect("altered first name: invalid (LOOK)", has(rows, "LOOK", "California signature: invalid"), JSON.stringify(rows));
  rows = await A.caSigCheck(V.sigInvalid, UAT, uatDid, verify);
  expect("SDK appendix-B card: invalid (LOOK)", has(rows, "LOOK", "California signature: invalid"), JSON.stringify(rows));

  // Production snapshot cannot verify a UAT-signed card: not "valid", not "invalid"
  rows = await A.caSigCheck(V.valid, A.CA_PROD, prodDid, verify);
  expect("UAT card against production snapshot: could not check", has(rows, "CANT", "California signature: could not check"), JSON.stringify(rows));
  // Garbage / library missing
  rows = await A.caSigCheck("not a barcode", UAT, uatDid, verify);
  expect("garbage text: could not check", has(rows, "CANT", "California signature: could not check"), JSON.stringify(rows));
  rows = await A.caSigCheck(V.valid, UAT, uatDid, undefined);
  expect("library missing: could not check", has(rows, "CANT", "California signature: could not check"));

  // The guard rejects any other URL and restores fetch afterwards
  const before = globalThis.fetch;
  let blocked = null;
  const probe = async () => { try { await globalThis.fetch("https://example.com/x"); } catch (e) { blocked = e.message; } return { valid: false, error: new Error("probe") }; };
  rows = await A.caSigCheck(V.valid, UAT, uatDid, probe);
  expect("guard rejects other URLs", /Blocked/.test(blocked || ""), blocked);
  expect("fetch restored after the call", globalThis.fetch === before);
  expect("raw network stub was never reached", fetched.length === 0);

  // Page flow: merge replaces the CORE placeholder and drives the verdict
  const today = new Date(Date.UTC(2026, 10, 25));
  const caSample = V.valid.replace("ANSI 636014", "ANSI 636014"); // issuer 636014 = California
  const res = A.check(caSample, today);
  expect("CA card with ZCE is picked up", A.caApplies(res));
  expect("CORE placeholder present before merge", res.checks.some(c => c.what === "California signed barcode (ZCE)"));
  A.caMerge(res, await A.caSigCheck(V.valid, UAT, uatDid, verify));
  expect("placeholder removed after merge", !res.checks.some(c => c.what === "California signed barcode (ZCE)"));
  expect("merged: signature row present", has(res.checks, "OK", "California signature: valid"));
  expect("not a CA card: no signature check", !A.caApplies(A.check(A.SAMPLES.good, today)));
  // Gate: a ZCE that is not a VC Barcode never triggers the SDK
  const fakeZce = V.valid.replace(/ZCE[^\r\n]*/, "ZCEhello");
  expect("ZCE without a VC Barcode: SDK not triggered", !A.caApplies(A.check(fakeZce, today)));
  expect("ZCE without a VC Barcode: flagged malformed", A.check(fakeZce, today).checks.some(c => c.level === "LOOK" && c.what === "California signed barcode malformed"));
  // Check that the SDK script tag is not auto-executed (type=text/plain keeps it inert until loaded explicitly).
  const indexHtml = fs.readFileSync(path.join(__dirname, "src", "index.html"), "utf8");
  expect("SDK block is not run at page load (type=text/plain)", /<script id="ca-sdk" type="text\/plain">/.test(indexHtml));

  console.log(failures ? failures + " failure(s)" : "all passed");
  process.exit(failures ? 1 : 0);
})();

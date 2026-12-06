// Converts research data CSVs into JSON for both hosted and bundled builds.
// Usage: node tools/embed-data.cjs   (run from prototype/).
// Reads from: <root>/data/*.csv  Writes to: src/data/*.json
const fs = require("fs"), path = require("path");
function parseCsv(text) {
  const rows = []; let row = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"') q = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; row.push(cell); rows.push(row); row = []; cell = ""; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const head = rows.shift();
  return rows.filter(r => r.length > 1).map(r => Object.fromEntries(head.map((h, i) => [h, r[i] || ""])));
}

// --- design_eras ---
const DESIGN_KEEP = ["issuer_abbr","card_type","design_name","first_issue","last_issue","ddb_card_revision","aamva_version_expected",
  "jurisdiction_version_expected","real_id_marking","key_front_features","max_validity_years","grade","source_id"];
function loadDesignEras(root) {
  const csv = fs.readFileSync(path.join(root, "data", "design_eras.csv"), "utf8");
  return parseCsv(csv).map(r => Object.fromEntries(DESIGN_KEEP.map(k => [k, r[k]])));
}

// --- published DDB calibration examples ---
const DDB_KEEP = ["issuer_abbr","ddb_example","aamva_version","evidence_kind","source_id"];
function loadDdbCoverage(root) {
  const csv = fs.readFileSync(path.join(root, "data", "ddb_coverage.csv"), "utf8");
  return parseCsv(csv)
    .filter(r => /^official calibration sheet sample/i.test(r.evidence_kind || ""))
    .map(r => Object.fromEntries(DDB_KEEP.map(k => [k, r[k]])));
}

// --- issuers ---
// Exported as an object keyed by IIN for fast lookup in core.js: { "636014": ["California","CA","USA"], ... }
// Excludes rows with no IIN (blank rows) and Mexico entries (not accepted in WA per core.js comment).
const MEXICO_IINS = new Set(["636056","636057"]);
function loadIssuers(root) {
  const csv = fs.readFileSync(path.join(root, "data", "issuers.csv"), "utf8");
  const rows = parseCsv(csv);
  const obj = {};
  for (const r of rows) {
    if (!r.iin || MEXICO_IINS.has(r.iin)) continue;
    obj[r.iin] = [r.issuer, r.abbr, r.country];
  }
  return obj;
}

// --- aamva_versions ---
// Exported as an object keyed by zero-padded 2-digit version: { "10": ["2020-10","CDS 2020"], ... }
// edition_published is "" for version 00; kept as null to match current EDITIONS table behaviour.
function loadAamvaVersions(root) {
  const csv = fs.readFileSync(path.join(root, "data", "aamva_versions.csv"), "utf8");
  const rows = parseCsv(csv);
  const obj = {};
  for (const r of rows) {
    const ver = String(r.aamva_version).padStart(2, "0");
    obj[ver] = [r.edition_published || null, r.edition_name];
  }
  return obj;
}

// --- issuer_signatures ---
// Exported as an array of objects; core.js uses this to drive issuer-specific signature checks.
// Private columns (key_snapshot_sha256, notes) are stripped.
const SIG_KEEP = ["issuer_abbr","scheme","barcode_element","required_from_issue_date","key_source","key_snapshot_date","source_id"];
function loadIssuerSignatures(root) {
  const csv = fs.readFileSync(path.join(root, "data", "issuer_signatures.csv"), "utf8");
  return parseCsv(csv).map(r => Object.fromEntries(SIG_KEEP.map(k => [k, r[k]])));
}

module.exports = { parseCsv, loadDesignEras, loadDdbCoverage, loadIssuers, loadAamvaVersions, loadIssuerSignatures };

if (require.main === module) {
  const root = path.join(__dirname, "..", "..");
  const dataOut = path.join(__dirname, "..", "src", "data");

  const eras = loadDesignEras(root);
  const erasJson = JSON.stringify(eras).replace(/</g, "\\u003c");
  fs.writeFileSync(path.join(dataOut, "design_eras.json"), erasJson + "\n");
  console.log("wrote", eras.length, "design rows -> design_eras.json");

  const ddb = loadDdbCoverage(root);
  const ddbJson = JSON.stringify(ddb).replace(/</g, "\\u003c");
  fs.writeFileSync(path.join(dataOut, "ddb_coverage.json"), ddbJson + "\n");
  console.log("wrote", ddb.length, "public calibration examples -> ddb_coverage.json");

  const issuers = loadIssuers(root);
  const issuersJson = JSON.stringify(issuers).replace(/</g, "\\u003c");
  fs.writeFileSync(path.join(dataOut, "issuers.json"), issuersJson + "\n");
  console.log("wrote", Object.keys(issuers).length, "issuers -> issuers.json");

  const versions = loadAamvaVersions(root);
  const versionsJson = JSON.stringify(versions).replace(/</g, "\\u003c");
  fs.writeFileSync(path.join(dataOut, "aamva_versions.json"), versionsJson + "\n");
  console.log("wrote", Object.keys(versions).length, "aamva versions -> aamva_versions.json");

  const sigs = loadIssuerSignatures(root);
  const sigsJson = JSON.stringify(sigs).replace(/</g, "\\u003c");
  fs.writeFileSync(path.join(dataOut, "issuer_signatures.json"), sigsJson + "\n");
  console.log("wrote", sigs.length, "signature rows -> issuer_signatures.json");
}

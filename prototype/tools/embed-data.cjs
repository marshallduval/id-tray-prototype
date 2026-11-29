// Copies data/design_eras.csv into src/data/design_eras.json for both hosted and bundled builds.
// Usage: node tools/embed-data.cjs   (run from prototype/).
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
const KEEP = ["issuer_abbr","card_type","design_name","first_issue","last_issue","ddb_card_revision","aamva_version_expected",
  "jurisdiction_version_expected","real_id_marking","key_front_features","max_validity_years","grade","source_id"];
function load(root) {
  const csv = fs.readFileSync(path.join(root, "data", "design_eras.csv"), "utf8");
  return parseCsv(csv).map(r => Object.fromEntries(KEEP.map(k => [k, r[k]])));
}
module.exports = { parseCsv, load };
if (require.main === module) {
  const root = path.join(__dirname, "..", "..");
  const file = path.join(__dirname, "..", "src", "data", "design_eras.json");
  const json = JSON.stringify(load(root)).replace(/</g, "\\u003c");
  fs.writeFileSync(file, json + "\n");
  console.log("wrote", JSON.parse(json).length, "design rows");
}

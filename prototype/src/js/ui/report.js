// PII-free JSON / JSONL report generation and browser download helpers.

import { parseDate, verdict, evidenceLevel } from "../core/index.js";

export function makeTimestamp(d = new Date(), utc = false) {
  const p2 = n => (n < 10 ? "0" : "") + n;
  const yr = utc ? d.getUTCFullYear() : d.getFullYear();
  const mo = utc ? d.getUTCMonth() + 1 : d.getMonth() + 1;
  const da = utc ? d.getUTCDate() : d.getDate();
  const hr = utc ? d.getUTCHours() : d.getHours();
  const mi = utc ? d.getUTCMinutes() : d.getMinutes();
  const se = utc ? d.getUTCSeconds() : d.getSeconds();
  return `${yr}${p2(mo)}${p2(da)}-${p2(hr)}${p2(mi)}${p2(se)}`;
}

export function buildReport(res, tables = {}) {
  const iins = tables.iins || {};
  const p = res.parsed;
  const H = p && p.header;
  const E = p ? p.el : {};
  const country = (H && iins[H.iin]) ? iins[H.iin][2] : (E.DCG || null);
  const dateCountry = country || "USA";
  const iss_d = H ? parseDate(E.DBD, dateCountry) : null;
  const exp = H ? parseDate(E.DBA, dateCountry) : null;
  const rev = H ? parseDate(E.DDB, dateCountry) : null;
  const issuerAbbr = (H && iins[H.iin]) ? iins[H.iin][1] : "UNKNOWN";
  const v = verdict(res);
  const ev = evidenceLevel(res, iins);

  let caField = "not_checked";
  res.checks.forEach(c => {
    if (c.what === "California signature: valid") caField = "valid";
    else if (c.what === "California signature: invalid") caField = "invalid";
    else if (c.what === "California signature: could not check") caField = "not_checked";
    else if (c.what === "California signed barcode missing") caField = "not_checked";
  });
  if (issuerAbbr !== "CA") caField = "not_applicable";

  const flags = res.checks.filter(c => c.level === "LOOK" || c.level === "CANT").map(c => c.what);
  return {
    tool_version: "prototype",
    generated_at: new Date().toISOString(),
    issuer: issuerAbbr,
    aamva_version: H ? (+H.version || null) : null,
    issue_year: iss_d ? iss_d.getUTCFullYear() : null,
    issue_month: iss_d ? iss_d.getUTCMonth() + 1 : null,
    expiry_year: exp ? exp.getUTCFullYear() : null,
    ddb_year: rev ? rev.getUTCFullYear() : null,
    ddb_month: rev ? rev.getUTCMonth() + 1 : null,
    verdict: v === "PASS" ? "NO DATA ISSUES" : v === "LOOK CLOSER" ? "LOOK CLOSER" : "COULD NOT CHECK",
    flags,
    evidence_level: ev.level,
    ca_signature: caField,
    notes: ""
  };
}

export function downloadFile(filename, text, mime) {
  const blob = new Blob([text], { type: mime || "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, 1000);
}

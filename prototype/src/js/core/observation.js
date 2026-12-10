// Anonymous structure-only observation export for data/observations.csv.
// NEVER includes names, address, date of birth, ID number, document discriminator,
// inventory number, physical description, signature value, or raw barcode text.
// Dates are truncated to the month. See data/README.md "privacy rule".

import { pad, iso, parseDate } from "./aamva-parser.js";
import { verdict } from "./evidence.js";
import { caIsVc } from "./rules.js";

export const OBS_COLUMNS = [
  "obs_id", "date_observed", "observer", "iin", "subfile_types", "aamva_version", "jurisdiction_version", "element_ids",
  "ddb_card_revision", "dda_compliance", "issue_month", "expiry_years", "has_zce_vc", "has_sig", "decoded_from", "verdict", "notes"
];

export function observation(result, today, decodedFrom, tables = {}) {
  const p = result.parsed;
  const H = p && p.header;
  const E = p && p.el;
  if (!H) return null;
  const iins = tables.iins || {};
  const country = E.DCG || (iins[H.iin] ? iins[H.iin][2] : (result.facts && result.facts.dateCountry) || null);
  const iss = parseDate(E.DBD, country);
  const exp = parseDate(E.DBA, country);
  const rev = parseDate(E.DDB, country);
  const month = d => (d ? d.getUTCFullYear() + "-" + pad(d.getUTCMonth() + 1) : "");
  const t = today || new Date();
  const v = verdict(result);
  const row = {
    obs_id: "",
    date_observed: t.getUTCFullYear() + "-" + pad(t.getUTCMonth() + 1),
    observer: "",
    iin: /^\d{6}$/.test(H.iin) ? H.iin : "",
    subfile_types: p.subfiles.map(s => (/^[A-Z]{2}$/.test(s.type) ? s.type : "?")).join(";"),
    aamva_version: H.version,
    jurisdiction_version: H.jurVersion,
    element_ids: p.order.filter(id => /^[A-Z]{3}$/.test(id)).slice().sort().join(";"),
    ddb_card_revision: rev ? iso(rev) : "",
    dda_compliance: /^[MFN]$/.test(E.DDA || "") ? E.DDA : "",
    issue_month: month(iss),
    expiry_years: iss && exp && exp > iss ? String(Math.round((exp - iss) / (365.25 * 864e5))) : "",
    has_zce_vc: caIsVc(E.ZCE) ? "yes" : ("ZCE" in E ? "malformed" : "no"),
    has_sig: "SIG" in E ? "yes" : "no",
    decoded_from: /^(camera|photo|paste|test)$/.test(decodedFrom || "") ? decodedFrom : "paste",
    verdict: v === "PASS" ? "pass" : v === "LOOK CLOSER" ? "look_closer" : "could_not_check",
    notes: p.repaired ? "separators repaired" : ""
  };
  return OBS_COLUMNS.map(c => {
    const val = String(row[c]);
    return /[",\n]/.test(val) ? '"' + val.replace(/"/g, '""') + '"' : val;
  }).join(",");
}

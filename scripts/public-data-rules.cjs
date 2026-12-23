#!/usr/bin/env node
// Public-data rules from project/SITE_REQUIREMENTS_2026-12.md, applied to data/*.csv. Rules: data/README.md "Public data rules".
// Library: evaluate(dataDir) -> offenders [{rule, file, line, id, msg}]. CLI: report only by default.
//   node scripts/public-data-report.cjs            JSON to stdout, progress to stderr (see that file)
// Node 18+, standard library only. Reads files; never writes or uses the network.
"use strict";
const fs = require("fs");
const path = require("path");

const MAX_QUOTE_WORDS = 25;
const STATUSES = ["official-text", "unconfirmed", "nothing-found", "lead"];
const GRADES = ["Published", "Single", "Conflicting"];
const ISO_DATE = /^\d{4}(-\d{2}(-\d{2})?)?$/;
const ISO_DATE_TIME = /^\d{4}-\d{2}-\d{2}(T[\d:.]+(Z|[+-]\d{2}:?\d{2})?)?$/;
const STATUS_CODE = /^(\d{3}|not-applicable)$/;
const FINDINGS = ["search_f_findings", "issuer_barcode_security_findings"];
// A 4xx/5xx fetch can only back official text through an archive copy named in notes (SITE_REQUIREMENTS 4).
const ARCHIVE_NOTE = /wayback|archive/i;
// Capture public-eligibility facts live in data/capture_public.csv (project/CAPTURE_PUBLIC_MIGRATION_2026-12.md). No sidecar row = not public.
const captureKey = o => `${o.iin || "none"}-${o.source_id}-${(o.capture_sha256 || "").slice(0, 8)}`;

function parseCsv(text) {
  const rows = []; let row = [], cell = "", q = false, line = 1, start = 1;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "\n") line++;
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"') q = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); rows.push({ cells: row, line: start }); row = []; cell = ""; start = line;
    } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push({ cells: row, line: start }); }
  const head = (rows.shift() || { cells: [] }).cells;
  const body = rows.filter(r => !(r.cells.length === 1 && r.cells[0] === ""))
    .map(r => ({ line: r.line, obj: Object.fromEntries(head.map((h, i) => [h, r.cells[i] ?? ""])) }));
  return { head, rows: body };
}
function loadTable(dataDir, name) {
  const f = path.join(dataDir, name + ".csv");
  return fs.existsSync(f) ? parseCsv(fs.readFileSync(f, "utf8").replace(/^\uFEFF/, "")) : null;
}
const words = s => String(s || "").trim().split(/\s+/).filter(Boolean).length;
// AAMVA standard text is never reproduced, so its quote column is not published (build-demo-data.cjs isAamva).
const isAamva = r => /^aamva$/i.test((r.publisher || "").trim()) || /^S-AAMVA/.test((r.source_id || "").trim());

// Eligible for public display (rule 2 of the migration plan): complete sidecar row that matches the capture, reproducible = true.
function captureEligible(o, s) {
  return !!s && /^https:\/\//.test(o.url) && /^[0-9a-f]{64}$/.test(o.capture_sha256) && s.capture_sha256 === o.capture_sha256 && ISO_DATE.test(o.capture_date)
    && /^\d{3}$/.test(s.http_status) && s.reproducible_on_request === "true" && !!s.licence_note;
}

function evaluate(dataDir) {
  const out = [];
  const add = (rule, file, r, msg) => out.push({ rule, file: `data/${file}.csv`, line: r.line, id: r.obj.row_id || r.obj.source_id || r.obj.design_name || r.obj.iin || "", msg });
  const t = n => loadTable(dataDir, n);

  const eras = t("design_eras");
  for (const r of eras ? eras.rows : []) {
    const o = r.obj;
    for (const c of ["first_issue", "last_issue"]) if (o[c] && !ISO_DATE.test(o[c])) add("PD2-date-shape", "design_eras", r, `${o.issuer_abbr} ${c} "${o[c].slice(0, 40)}" is not YYYY, YYYY-MM or YYYY-MM-DD; move qualifiers to notes`);
    if (o.date_seen && !ISO_DATE.test(o.date_seen)) add("PD2-date-shape", "design_eras", r, `${o.issuer_abbr} date_seen "${o.date_seen}" is not an ISO date`);
    if (!o.source_id) add("PD3-locator", "design_eras", r, `${o.issuer_abbr} ${o.design_name}: no source_id`);
    if (!o.date_seen) add("PD3-locator", "design_eras", r, `${o.issuer_abbr} ${o.design_name}: no date_seen`);
    if (o.grade && !GRADES.includes(o.grade)) add("PD4-vocabulary", "design_eras", r, `grade "${o.grade}" is not ${GRADES.join(", ")}`);
    if (o.grade === "Published" && /\b(announced|effective)\b/i.test(o.notes)) add("PD5-announced", "design_eras", r, `${o.issuer_abbr} ${o.design_name}: notes say announced/effective, so grade must be Single`);
  }

  const src = t("sources");
  for (const r of src ? src.rows : []) {
    if (!r.obj.url) add("PD3-locator", "sources", r, "source has no url");
    if (!r.obj.date_seen) add("PD3-locator", "sources", r, "source has no date_seen");
    else if (!ISO_DATE.test(r.obj.date_seen)) add("PD2-date-shape", "sources", r, `date_seen "${r.obj.date_seen}" is not an ISO date`);
  }

  for (const name of FINDINGS) {
    const tab = t(name);
    for (const r of tab ? tab.rows : []) {
      const o = r.obj;
      if (!STATUSES.includes(o.status)) add("PD4-vocabulary", name, r, `status "${o.status}" is not one of ${STATUSES.join(", ")}`);
      if (!isAamva(o) && words(o.quote) > MAX_QUOTE_WORDS) add("PD1-quote-length", name, r, `quote has ${words(o.quote)} words; the limit is ${MAX_QUOTE_WORDS}`);
      // No single source exists for nothing-found and AGGREGATE: rows (data/README.md PD3).
      const noSourceOk = o.status === "nothing-found" || /^AGGREGATE:/.test(o.notes || "");
      if (!o.source_id && !noSourceOk) add("PD3-locator", name, r, "finding has no source_id");
      if (o.status === "official-text" && !o.page && !o.url) add("PD3-locator", name, r, "official-text needs a page or url");
      if (o.fetched && !ISO_DATE_TIME.test(o.fetched)) add("PD2-date-shape", name, r, `fetched "${o.fetched}" is not an ISO date`);
      for (const c of ["http_status", "robots_status"]) if (o[c] && !STATUS_CODE.test(o[c])) add("PD4-vocabulary", name, r, `${c} "${o[c]}" is not a three-digit code or not-applicable`);
      if (o.status === "official-text" && /^[45]\d\d$/.test(o.http_status) && !ARCHIVE_NOTE.test(o.notes)) add("PD6-blocked-label", name, r, `official-text with http_status ${o.http_status} and no archive copy in notes`);
    }
  }

  const caps = t("captures"), side = t("capture_public");
  const sideBy = new Map((side ? side.rows : []).map(s => [s.obj.capture_id, s.obj]));
  if (caps) for (const r of caps.rows) {
    const o = r.obj, why = [];
    if (!/^https:\/\//.test(o.url)) why.push("url is not public https");
    if (!/^[0-9a-f]{64}$/.test(o.capture_sha256)) why.push("sha256 is not 64 lowercase hex");
    if (!ISO_DATE.test(o.capture_date)) why.push("capture_date is not an ISO date");
    const s = sideBy.get(captureKey(o));
    if (!s) why.push("no capture_public.csv row");
    else {
      if (s.capture_sha256 !== o.capture_sha256) why.push("capture_public sha256 differs");
      if (!/^\d{3}$/.test(s.http_status)) why.push("http_status not recorded");
      if (!s.licence_note) why.push("licence_note not recorded");
      if (!/^(true|false)$/.test(s.reproducible_on_request)) why.push("reproducible_on_request not recorded");
    }
    if (why.length) add("PD7-capture-not-public", "captures", r, `${o.iin || "-"} ${o.source_id}: ${why.join("; ")}`);
  }

  const obs = t("observations");
  for (const r of obs ? obs.rows : []) add("PD8-observation-row", "observations", r, "observations.csv has a data row; it is mirrored to the public site, so it must be empty or made-up test data");
  return out;
}

// Blocking rules fail check-repo and `--enforce`. PD1 and PD4 have known offenders (project/PUBLIC_DATA_GAPS_2026-12.md);
// build-demo-data.cjs leaves those values out instead, so they warn here. PD7 rows are not shown as capture-only (build default).
const BLOCKING = new Set(["PD8-observation-row"]);

module.exports = { captureKey, captureEligible, evaluate, parseCsv, words, isAamva, MAX_QUOTE_WORDS, BLOCKING, ISO_DATE };

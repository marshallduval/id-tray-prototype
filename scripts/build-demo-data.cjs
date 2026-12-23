#!/usr/bin/env node
// Builds the demo (single-page app) from data/*.csv: JSON files, schema.md, build-info.json, and the static shell.
// Usage: node scripts/build-demo-data.cjs [--out demo/dist] [--issuers UT,AK,VA]   (default: all issuers)
// Spec: project/DEMO_REDESIGN_2026-12.md sections 4, 6 and 18. Phase 2 builds every issuer, era, Annex feature and source.
// The build fails (exit 1) on a finding with no known status, or a source_id that is not in sources.csv.
// Node 18+, standard library only. Generated files are not committed (demo/dist is ignored).
"use strict";
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const { execFileSync } = require("child_process");
const { parseCsv } = require("../prototype/tools/embed-data.cjs");
const { captureKey, captureEligible } = require("./public-data-rules.cjs");

const SCHEMA_VERSION = 1;
const PHASE1_ISSUERS = ["UT", "AK", "VA"];
const STATUSES = ["official-text", "unconfirmed", "nothing-found", "lead"];
const CSVS = ["issuers", "issuing_bodies", "design_eras", "sources", "search_f_findings", "issuer_barcode_security_findings", "issuer_signatures",
  "aamva_cds_security_features", "aamva_cds_pdf417_elements", "annex_coverage_matrix", "design_era_annex_map", "design_era_annex_ambiguities", "captures",
  "aamva_versions", "parser_quirks", "pdf417_element_guide", "pdf417_value_codes", "threat_categories", "security_feature_guide"];
// Prototype files copied into demo/dist/scan/ for #/scan (section 18.7 item 1). Paths are relative to prototype/src/.
const SCAN_FILES = ["js/core/aamva-parser.js", "js/core/eras.js", "js/core/samples.js", "js/core/rules.js", "js/core/evidence.js", "js/core/observation.js", "js/decode/engine-native.js", "js/decode/engine-zxing.js",
  "js/decode/image-rotate.js", "js/media/camera.js", "js/media/photo.js", "vendor/zx.js", "assets/decoder.wasm"];
const ANNOTATIONS = "project/provenance-review/annotations.jsonld";
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;
// Local paths never shown (section 16.4, 18.11 item 5): capture folders, local receipts, local source copies, absolute paths.
const LOCAL_PATH = /captures[\\/]|receipts[\\/]local|(?:^|[\s("'])sources[\\/]|[A-Za-z]:\\|\/(?:home|Users|projects|root|tmp)\//i;
const noUrls = t => String(t).replace(/https?:\/\/[^\s"'<>,]+/g, "");
// No AAMVA quotes in public output (18.11 item 1).
const isAamva = row => /^aamva$/i.test(String(row.publisher || "").trim()) || /^S-AAMVA/.test(String(row.source_id || "").trim());
// Finding topics shown under "Security features" (18.11 item 2).
const SECURITY_TOPICS = ["security-feature", "inspection-level", "signature", "digital-signature"];

// One field list, two outputs: the emitted JSON is checked against it and schema.md is printed from it.
const FIELDS = {
  "index.json": [
    ["schema_version", "integer", "build", false, "Schema version of every file."],
    ["built_from", "string", "git", false, "Short commit the data was built from, or 'unknown'."],
    ["built_at", "string", "build", false, "UTC time of the build, ISO 8601."],
    ["issuers", "array", "issuers.csv", false, "One entry per issuer row (all issuers, built or not)."],
    ["issuers[].abbr", "string", "issuers.csv abbr", false, "Issuer code, for example UT."],
    ["issuers[].name", "string", "issuers.csv issuer", false, ""],
    ["issuers[].country", "string", "issuers.csv country", false, ""],
    ["issuers[].iin", "string", "issuers.csv iin", false, "Issuer identification number."],
    ["issuers[].era_count", "integer", "design_eras.csv", false, "Rows for this issuer."],
    ["issuers[].counts", "object", "both findings files", false, "Findings per status. Never summed or scored."],
    ["issuers[].page", "boolean", "build", false, "True when an issuer view is built for this issuer."],
    ["issuers[].security_count", "integer", "security grouping", false, "Annex B security features with at least one citation."]
  ],
  "feature/<requirement-id>.json": [
    ["schema_version", "integer", "build", false, ""],
    ["built_from", "string", "git", false, ""],
    ["kind", "string", "build", false, "B (aamva_cds_security_features.csv) or D (aamva_cds_pdf417_elements.csv)."],
    ["feature", "object", "Annex B or D CSV", false, "The row as held in the CSV. The standard's text is not copied."],
    ["source", "object", "sources.csv", true, ""],
    ["matrix_applies", "boolean", "build", false, "The coverage matrix covers Annex B only."],
    ["covered", "array", "annex_coverage_matrix.csv", false, "Covered cells: abbr, name, source_ids, evidence_rows."],
    ["not_covered", "array", "annex_coverage_matrix.csv", false, "Issuer codes with a not_covered cell. Not proof of absence."],
    ["not_in_matrix", "array", "issuers.csv", false, "Issuer codes with no matrix cell for this row."],
    ["era_matches", "array", "design_era_annex_map.csv", false, "Era text matches: abbr, slug, design_name, field, matched_text, confidence."],
    ["findings", "array", "findings files", false, "Findings whose annex_ref equals this id: row_id, issuer, status, claim."],
    ["guide", "object", "security_feature_guide.csv", true, "what_it_is, tool, how_to_check, attack_signs (our words). Null for Annex D rows."],
    ["threats", "array", "threat_categories.csv", false, "Threat categories this row counters (Annex B threat columns): id, name, plain_meaning."]
  ],
  "guide.json": [
    ["schema_version", "integer", "build", false, ""],
    ["built_from", "string", "git", false, ""],
    ["elements", "object", "pdf417_element_guide.csv", false, "Element id to plain_name, what_it_is, how_to_read, card_face, real_id_role, mismatch_threats, editions, requirement_id, page_pdf, reviewed."],
    ["codes", "object", "pdf417_value_codes.csv", false, "Element id to code to meaning."],
    ["threats", "array", "threat_categories.csv", false, "Threat categories with counters (features whose threat column is marked) and signs (features whose attack signs name the category)."],
    ["features", "array", "aamva_cds_security_features.csv, security_feature_guide.csv", false, "Every Annex B row with level, category, inspection levels, threats and guide."],
    ["mandatory", "array", "aamva_cds_security_features.csv", false, "Requirement ids of the mandatory Annex B rows."]
  ],
  "source/<source-id>.json": [
    ["schema_version", "integer", "build", false, ""],
    ["built_from", "string", "git", false, ""],
    ["source", "object", "sources.csv", false, "All columns: source_id, title, publisher, url, type, date_seen, notes."],
    ["captures", "array", "captures.csv", false, "url, capture_date, sha256, reader_count. capture_location is never emitted."],
    ["cited_by", "object", "all tables", false, "findings, eras, coverage, era_matches, bodies."]
  ],
  "scan-index.json": [
    ["schema_version", "integer", "build", false, ""],
    ["built_from", "string", "git", false, ""],
    ["iins", "object", "issuers.csv", false, "IIN to abbr, name and country."],
    ["eras", "array", "design_eras.csv", false, "issuer_abbr, card_type, first_issue, last_issue, design_name, slug (the fields matchEra reads, plus the view address), real_id, front, source, note_sources (sources named in the era notes)."],
    ["versions", "object", "aamva_versions.csv", false, "AAMVA version number to edition_name and edition_published."],
    ["security", "object", "security grouping", false, "Issuer abbr to cited security features: requirement_id and sources (source_id, title, publisher, date_seen, url). Loaded before a decode so the result needs no request."]
  ],
  "review.json": [
    ["schema_version", "integer", "build", false, ""],
    ["built_from", "string", "git", false, ""],
    ["needs_review", "array", "findings files", false, "Findings with status unconfirmed or nothing-found, with an issuer field."],
    ["capture_only", "array", "build", false, "Capture-only assertions that pass section 16.1. Empty while no capture_public.csv row has reproducible_on_request = true."],
    ["capture_only_note", "string", "build", false, "Why the capture-only list holds what it holds."]
  ],
  "issuer/<abbr>.json": [
    ["schema_version", "integer", "build", false, ""],
    ["built_from", "string", "git", false, ""],
    ["issuer", "object", "issuers.csv", false, "abbr, name, country, iin."],
    ["body", "object", "issuing_bodies.csv", true, "Issuing body: name, parent_department, url, official_source_url, confidence, retrieval, date_seen. Null when no row."],
    ["eras", "array", "design_eras.csv", false, "Oldest first. slug, card_type, design_name, first_issue, last_issue, grade."],
    ["findings", "array", "search_f_findings.csv, issuer_barcode_security_findings.csv", false, "Provenance block per finding (see finding fields below)."],
    ["sources", "array", "sources.csv", false, "Sources cited by findings and eras: source_id, title, publisher, url, type, date_seen."],
    ["signatures", "array", "issuer_signatures.csv", false, "Jurisdiction signature rows for this issuer. Often empty."],
    ["quirks", "array", "parser_quirks.csv", false, "Barcode parser quirks: card_type, year_or_era, quirk_type, description, aamva_version_seen, evidence_url, evidence_kind, date_seen, grade."],
    ["coverage", "object", "annex_coverage_matrix.csv", false, "in_matrix, covered (requirement_id, feature, level, source_ids), not_covered_count."],
    ["security", "array", "matrix, era map, findings", false, "Security features by Annex B row: requirement_id, feature, level, category, citations (kind coverage, era-text, or official-text finding, with the full source row)."],
    ["security_other", "array", "findings", false, "Row ids of official-text security findings that name no Annex B row."],
    ["expected", "array", "aamva_cds_security_features.csv", false, "Mandatory Annex B features with no citation for this issuer: expected on a card built to CDS 2026 (section 19.1 item 6), with the guide."],
    ["counts", "object", "findings", false, "Findings per status."]
  ],
  "issuer/<abbr>/<era>.json": [
    ["schema_version", "integer", "build", false, ""],
    ["built_from", "string", "git", false, ""],
    ["issuer", "object", "issuers.csv", false, "abbr, name."],
    ["era", "object", "design_eras.csv", false, "slug, card_type, design_name, first_issue, last_issue, grade, max_validity_years, source_id, date_seen."],
    ["features", "array", "design_eras.csv", false, "Front feature lines. Each: label, value, source_id, grade, status, quote. status is unconfirmed and quote is null because the row carries no quote (section 4)."],
    ["not_recorded", "array", "design_eras.csv", false, "Labels of era fields that are blank."],
    ["notes", "string", "design_eras.csv notes", true, "Research note with any sentence that names a local capture path removed."],
    ["source", "object", "sources.csv", true, "The era source row, or null."],
    ["issuer_counts", "object", "findings", false, "Issuer-level findings per status (not tied to an era in the data)."],
    ["issuer_not_known", "array", "findings", false, "Issuer-level findings with status unconfirmed or nothing-found."],
    ["annex_matches", "array", "design_era_annex_map.csv", false, "Text matches: field, matched_text, requirement_id, feature, confidence. A text match is not evidence status."],
    ["ambiguities", "array", "design_era_annex_ambiguities.csv", false, "Era text the classifier could not map: field, text, reason, candidates."],
    ["real_id", "object", "design_eras.csv", false, "status (compliant, not_compliant, enhanced, both, unknown), kinds, marks per kind, basis (section 19.1 item 1)."],
    ["expected", "array", "aamva_cds_security_features.csv", false, "Mandatory features with no citation for this issuer, with the guide."],
    ["issuer_security", "array", "security grouping", false, "The issuer's security features with citations (same shape as issuer security), not tied to an era in the data."],
    ["security_findings", "array", "findings", false, "The issuer's security findings in full (finding objects), referenced by issuer_security citations."]
  ],
  "build-info.json": [
    ["schema_version", "integer", "build", false, ""],
    ["built_from", "string", "git", false, ""],
    ["built_at", "string", "build", false, ""],
    ["row_counts", "object", "data/*.csv", false, "Data rows per CSV, header excluded."],
    ["issuers_built", "array", "build", false, "Issuer abbreviations that have pages."],
    ["era_count", "integer", "design_eras.csv", false, "All eras, built or not."],
    ["issuer_count", "integer", "issuers.csv", false, "All issuers, built or not."],
    ["view_counts", "object", "build", false, "Views written: issuers, eras, features, sources."],
    ["covered_cells", "integer", "annex_coverage_matrix.csv", false, "Cells with status covered."],
    ["annotations", "object", ANNOTATIONS, false, "total, matched_to_card_claims."]
  ]
};
const FINDING_FIELDS = [
  ["row_id", "string", "row_id", false, "Finding id, for example UT-F09."],
  ["file", "string", "build", false, "search_f or barcode_security."],
  ["topic", "string", "topic", true, ""],
  ["annex_ref", "string|null", "annex_ref", true, "Raw value."],
  ["annex_display", "string", "annex_ref", false, "'unmapped' when blank or ending in '?'; the tentative value is kept in annex_tentative."],
  ["annex_tentative", "string|null", "annex_ref", true, "Raw value when it ends in '?'."],
  ["claim", "string", "claim", false, ""],
  ["status", "string", "status", false, "official-text, unconfirmed, nothing-found or lead."],
  ["status_forced", "boolean", "build", false, "True when the CSV status was official-text but no quote is on file, so the build set unconfirmed."],
  ["quote", "string|null", "quote", true, "Null shows 'no quote on file'."],
  ["page", "string|null", "page", true, ""],
  ["url", "string|null", "url", true, "Only http and https URLs are kept."],
  ["publisher", "string|null", "publisher", true, ""],
  ["doc_type", "string|null", "doc_type", true, ""],
  ["source_type", "string|null", "source_type", true, ""],
  ["http_status", "string|null", "http_status", true, "Exact code as recorded."],
  ["robots_status", "string|null", "robots_status", true, "Exact code as recorded."],
  ["fetched", "string|null", "fetched", true, "Access date."],
  ["sha256", "string|null", "sha256", true, ""],
  ["reader_count", "integer", "reader_count", false, "0 when blank."],
  ["source_id", "string|null", "source_id", true, "Null for a finding with no source."],
  ["annex_link", "string|null", "annex_ref", true, "Requirement id when annex_ref equals one exactly; otherwise null (no mapping is guessed)."],
  ["annotation", "string|null", ANNOTATIONS, true, "Annotation id when one names this row; null shows 'no annotation on file'."],
  ["quote_withheld", "boolean", "build", false, "True for AAMVA sources: the quote is on file but not reproduced (section 18.11). Status is kept."],
  ["notes", "string|null", "notes", true, "Local capture paths removed."]
];

const fail = msg => { const e = new Error(msg); e.demoBuild = true; return e; };
const clean = v => { const s = String(v == null ? "" : v).trim(); return s === "" ? null : s; };
const slugPart = s => String(s).toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "");

// Drops any sentence that names a local capture path (project/DEMO_REDESIGN_2026-12.md 16.4 and 18.3 item 9).
function redactLocal(text) {
  const s = clean(text);
  if (!s) return null;
  const kept = s.split(/(?<=[.;!?])\s+/).filter(x => !LOCAL_PATH.test(noUrls(x)));
  return kept.length ? kept.join(" ") : null;
}
const safeUrl = u => { const s = clean(u); return s && /^https?:\/\//i.test(s) ? s : null; };

function readCsv(dataDir, name) {
  const file = path.join(dataDir, name + ".csv");
  if (!fs.existsSync(file)) throw fail(`missing ${name}.csv in ${dataDir}`);
  return parseCsv(fs.readFileSync(file, "utf8"));
}

function annexDisplay(raw) {
  const r = clean(raw);
  if (!r) return { display: "unmapped", tentative: null };
  if (/\?$/.test(r)) return { display: "unmapped", tentative: r };
  return { display: r, tentative: null };
}

// Public-data rules: what the build left out. Printed to stderr by the CLI; read by tests.
const MAX_QUOTE_WORDS = 25;
const EXCLUDED = [];
function codeOrNull(v, list, label) {
  const c = clean(v);
  if (c && !/^(\d{3}|not-applicable)$/.test(c)) { list.push(`${label} "${c}" is not a three-digit code or not-applicable; not shown`); return null; }
  return c;
}
function normaliseFinding(row, file, sources, reqIds, annotated) {
  const id = row.row_id || "(no row_id)";
  const raw = String(row.status || "").trim();
  if (!STATUSES.includes(raw)) throw fail(`${file}.csv ${id}: status "${raw}" is not one of ${STATUSES.join(", ")}`);
  const sid = clean(row.source_id);
  if (sid && !sources.has(sid)) throw fail(`${file}.csv ${id}: source_id "${sid}" is not in sources.csv`);
  const withheld = isAamva(row);
  let quote = withheld ? null : clean(row.quote);
  // Public-data rules (data/README.md): a quote over 25 words is not published; the finding falls back to unconfirmed.
  if (quote && quote.split(/\s+/).length > MAX_QUOTE_WORDS) { EXCLUDED.push(`${file}.csv ${id}: quote of ${quote.split(/\s+/).length} words withheld (limit ${MAX_QUOTE_WORDS})`); quote = null; }
  let status = raw, forced = false;
  if (raw === "official-text" && !quote && !withheld) { status = "unconfirmed"; forced = true; }
  if (raw === "official-text" && !sid) throw fail(`${file}.csv ${id}: status official-text needs a source_id`);
  if (raw === "official-text" && sources.get(sid).type === "lead") throw fail(`${file}.csv ${id}: official-text rests on a lead source (${sid}); leads are never evidence`);
  const ax = annexDisplay(row.annex_ref);
  const rc = parseInt(row.reader_count, 10);
  return {
    row_id: id, file: file === "search_f_findings" ? "search_f" : "barcode_security", topic: clean(row.topic),
    annex_ref: clean(row.annex_ref), annex_display: ax.display, annex_tentative: ax.tentative,
    claim: String(row.claim || "").trim(), status, status_forced: forced, quote, page: clean(row.page), url: safeUrl(row.url),
    publisher: clean(row.publisher), doc_type: clean(row.doc_type), source_type: clean(row.source_type),
    http_status: codeOrNull(row.http_status, EXCLUDED, `${file}.csv ${id}: http_status`), robots_status: codeOrNull(row.robots_status, EXCLUDED, `${file}.csv ${id}: robots_status`), fetched: clean(row.fetched),
    sha256: clean(row.sha256), reader_count: Number.isFinite(rc) ? rc : 0, source_id: sid, notes: redactLocal(row.notes),
    annex_link: reqIds.has(clean(row.annex_ref)) ? clean(row.annex_ref) : null, annotation: annotated.get(id) || null, quote_withheld: withheld
  };
}

const emptyCounts = () => ({ "official-text": 0, unconfirmed: 0, "nothing-found": 0, lead: 0 });
const countBy = list => { const c = emptyCounts(); list.forEach(f => { c[f.status]++; }); return c; };
const issuerTokens = v => String(v || "").split(/\s+/).filter(Boolean);

// REAL ID status of a design era (section 19.1 item 1). Derived from real_id_marking and card_type by a fixed rule; never guessed.
const RID_NC = /federal limits apply|not for federal|not for real ?id|non-?compliant|not real ?id/i;
const RID_EN = /\bflag\b|enhanced/i;
const RID_C = /\bstar\b|real ?id|compliant/i;
// Split on ";" outside parentheses, so "Federal limits Apply (text; standard card)" stays one part.
function splitTop(text) {
  const out = []; let depth = 0, cur = "";
  for (const ch of String(text || "")) {
    if (ch === "(") depth++; else if (ch === ")") depth = Math.max(0, depth - 1);
    if (ch === ";" && depth === 0) { out.push(cur); cur = ""; } else cur += ch;
  }
  out.push(cur);
  return out.map(x => x.trim()).filter(Boolean);
}
function realIdOf(e) {
  const marks = { not_compliant: [], compliant: [], enhanced: [] };
  // A part such as "REAL ID star or Not for Federal Identification" names both kinds of card: split it on " or " as well.
  for (const part of splitTop(e.real_id_marking).flatMap(x => x.split(/\s+or\s+(?![^(]*\))/i))) {
    if (RID_NC.test(part)) marks.not_compliant.push(part);
    else if (RID_EN.test(part)) marks.enhanced.push(part);
    else if (RID_C.test(part)) marks.compliant.push(part);
  }
  const kinds = Object.keys(marks).filter(k => marks[k].length);
  const enhancedType = /^enhanced_/.test(e.card_type || "");
  if (enhancedType && !kinds.includes("enhanced")) kinds.push("enhanced");
  const status = !kinds.length ? "unknown" : kinds.includes("not_compliant") && kinds.length > 1 ? "both" : kinds.includes("enhanced") ? "enhanced" : kinds[0];
  const basis = !kinds.length ? "No REAL ID marking recorded for this era."
    : `From the REAL ID marking on file${String(e.real_id_marking || "").trim() ? ` ("${String(e.real_id_marking).trim()}")` : ""}${enhancedType ? " and the card type (enhanced)" : ""}.`;
  return { status, kinds, marks, basis };
}
const THREAT_COLS = { threat_a1: "A.1", threat_a2: "A.2", threat_b1: "B.1", threat_b2: "B.2", threat_c3: "C.3" };

function eraSlug(e) { return `${e.first_issue ? slugPart(e.first_issue) : "undated"}-${slugPart(e.card_type)}`; }

const ERA_LINES = [
  ["key_front_features", "Front feature", true],
  ["real_id_marking", "REAL ID marking", false],
  ["orientation_under21", "Under-21 orientation", false],
  ["signature", "Signature", false],
  ["material", "Material", false]
];
const ERA_FIELD_LABELS = { material: "Material", signature: "Signature", aamva_version_expected: "AAMVA version expected", jurisdiction_version_expected: "Jurisdiction version expected", ddb_card_revision: "DDB card revision", last_issue: "Last issue date", orientation_under21: "Under-21 orientation", real_id_marking: "REAL ID marking" };

function checkKeys(file, obj, spec) {
  const want = spec.filter(f => !f[0].includes("[]") && !f[0].includes(".")).map(f => f[0]).sort().join(",");
  const got = Object.keys(obj).sort().join(",");
  if (want !== got) throw fail(`${file}: emitted keys (${got}) differ from the field list (${want}); update FIELDS`);
}

function schemaMarkdown() {
  const table = rows => ["| Field | Type | Source | Null | Note |", "|---|---|---|---|---|"].concat(rows.map(f => `| \`${f[0]}\` | ${f[1]} | ${f[2]} | ${f[3] ? "yes" : "no"} | ${f[4]} |`)).join("\n");
  let md = "# Demo data schema (generated)\n\nGenerated by `scripts/build-demo-data.cjs` from the same field list the build checks. Do not edit.\n\n";
  md += `Schema version ${SCHEMA_VERSION}. Every value comes from \`data/*.csv\`. Nothing is typed by hand.\n\n`;
  md += "Routes such as `#/issuer/ut` and era slugs such as `2021-06-driver_licence` are addresses of generated views, derived from CSV keys. They may change with the data. They are not persistent identifiers.\n\n";
  md += "Status values: " + STATUSES.map(s => `\`${s}\``).join(", ") + ". A finding with no quote is shown as `unconfirmed`.\n\n";
  for (const [file, spec] of Object.entries(FIELDS)) md += `## ${file}\n\n${table(spec)}\n\n`;
  md += `## Finding object (in \`issuer/<abbr>.json\` findings and \`issuer_not_known\`)\n\n${table(FINDING_FIELDS)}\n`;
  return md;
}

function pngSquare(size) {
  // Plain PNG: dark square with a light card outline and a stripe. No dependencies.
  const bg = [0x1d, 0x35, 0x57], fg = [0xf1, 0xfa, 0xee];
  const m = Math.round(size * 0.22), x0 = m, x1 = size - m, y0 = Math.round(size * 0.32), y1 = Math.round(size * 0.68), t = Math.max(3, Math.round(size / 48));
  const raw = Buffer.alloc((size * 3 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 3 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const inside = x >= x0 && x < x1 && y >= y0 && y < y1;
      const edge = inside && (x < x0 + t || x >= x1 - t || y < y0 + t || y >= y1 - t);
      const stripe = inside && y >= y0 + Math.round((y1 - y0) * 0.55) && y < y0 + Math.round((y1 - y0) * 0.55) + t;
      const c = edge || stripe ? fg : bg;
      const o = y * (size * 3 + 1) + 1 + x * 3; raw[o] = c[0]; raw[o + 1] = c[1]; raw[o + 2] = c[2];
    }
  }
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = buf => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

function gitShort(root) {
  try { return execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim() || "unknown"; }
  catch { return "unknown"; }
}

// opts: { dataDir, outDir, srcDir, issuers, builtFrom, builtAt, log }
function build(opts = {}) {
  const root = opts.root || path.join(__dirname, "..");
  const dataDir = opts.dataDir || path.join(root, "data");
  const outDir = opts.outDir || path.join(root, "demo", "dist");
  const srcDir = opts.srcDir || path.join(root, "demo", "src");
  const wantedOpt = opts.issuers ? opts.issuers.map(s => s.toUpperCase()) : null;
  const builtFrom = opts.builtFrom || gitShort(root);
  const builtAt = opts.builtAt || new Date().toISOString();
  const log = opts.log || (() => {});

  const t = {}; CSVS.forEach(n => { t[n] = readCsv(dataDir, n); });
  // Optional sidecar (project/CAPTURE_PUBLIC_MIGRATION_2026-12.md). No row, or an incomplete row, means not public.
  const capSide = new Map((fs.existsSync(path.join(dataDir, "capture_public.csv")) ? readCsv(dataDir, "capture_public") : []).map(s => [s.capture_id, s]));
  const capEligible = t.captures.filter(c => captureEligible(c, capSide.get(captureKey(c))));
  const sources = new Map(t.sources.map(s => [s.source_id, s]));
  for (const id of sources.keys()) if (!ID_RE.test(id)) throw fail(`sources.csv: source_id "${id}" has characters not allowed in a view address`);
  const featB = t.aamva_cds_security_features.map(r => ({ kind: "B", r })), featD = t.aamva_cds_pdf417_elements.map(r => ({ kind: "D", r }));
  const features = new Map([...featB, ...featD].map(x => [x.r.requirement_id, x]));
  for (const id of features.keys()) if (!ID_RE.test(id)) throw fail(`requirement_id "${id}" has characters not allowed in a view address`);
  const reqIds = new Set(features.keys());
  // Guide layer (section 19): element, value-code, threat and feature explanations.
  const split = v => String(v || "").split("|").map(x => x.trim()).filter(Boolean);
  const threats = new Map(t.threat_categories.map(r => [r.threat_id, { id: r.threat_id, group: r.group, parent: clean(r.parent_id), name: r.name, plain_meaning: r.plain_meaning, what_you_might_see: r.what_you_might_see, in_annex_b_scope: r.in_annex_b_scope }]));
  const featGuide = new Map(t.security_feature_guide.map(r => [r.requirement_id, { what_it_is: r.what_it_is, tool: r.tool, how_to_check: r.how_to_check, attack_signs: r.attack_signs }]));
  const threatsOfFeature = id => { const x = features.get(id); return x && x.kind === "B" ? Object.entries(THREAT_COLS).filter(([c]) => clean(x.r[c])).map(([, tid]) => tid) : []; };
  const threatRefs = id => threatsOfFeature(id).map(tid => ({ id: tid, name: threats.get(tid).name }));
  for (const g of featGuide.keys()) if (!features.has(g)) throw fail(`security_feature_guide.csv: unknown requirement ${g}`);
  const elements = {};
  for (const r of t.pdf417_element_guide) elements[r.element_id] = { id: r.element_id, plain_name: r.plain_name, what_it_is: r.what_it_is, how_to_read: r.how_to_read, card_face: r.card_face, real_id_role: clean(r.real_id_role), mismatch_threats: split(r.mismatch_threats), editions: r.editions, requirement_id: r.requirement_id, page_pdf: r.page_pdf, reviewed: Boolean(clean(r.second_reader)) };
  const codes = {};
  for (const r of t.pdf417_value_codes) (codes[r.element_id] = codes[r.element_id] || {})[r.code] = r.meaning;
  for (const id of Object.values(elements).flatMap(e => e.mismatch_threats)) if (!threats.has(id)) throw fail(`pdf417_element_guide.csv: unknown threat ${id}`);
  const guideFeature = id => { const x = features.get(id); const r = x.r; return { requirement_id: id, feature: clean(r.feature), level: clean(r.level), category: clean(r.feature_category), family_min_optional: clean(r.min_optional_in_family), inspection: [clean(r.inspection_level_1) && "Level 1", clean(r.inspection_level_2) && "Level 2"].filter(Boolean), threats: threatRefs(id), guide: featGuide.get(id) || null }; };
  const bRows = [...features.values()].filter(x => x.kind === "B").map(x => x.r.requirement_id);
  const mandatory = bRows.filter(id => clean(features.get(id).r.level) === "mandatory");
  const annoPath = opts.annotationsPath || path.join(root, ANNOTATIONS);
  const annoList = fs.existsSync(annoPath) ? [].concat(JSON.parse(fs.readFileSync(annoPath, "utf8"))["@graph"] || []) : [];
  const allRowIds = new Set([...t.search_f_findings, ...t.issuer_barcode_security_findings].map(r => r.row_id));
  const annotated = new Map();
  for (const a of annoList) { const v = a && a.body && a.body.value; if (allRowIds.has(v) && !annotated.has(v)) annotated.set(v, String(a.id)); }
  const needSource = (where, id) => { if (id && !sources.has(id)) throw fail(`${where}: source_id "${id}" is not in sources.csv`); return id; };
  t.design_eras.forEach(e => needSource(`design_eras.csv ${e.issuer_abbr} ${e.design_name}`, clean(e.source_id)));
  const splitIds = v => String(v || "").split("|").map(x => x.trim()).filter(Boolean);
  t.annex_coverage_matrix.forEach(c => { splitIds(c.source_ids).forEach(id => needSource(`annex_coverage_matrix.csv ${c.issuer_abbr} ${c.requirement_id}`, id)); if (!reqIds.has(c.requirement_id)) throw fail(`annex_coverage_matrix.csv: unknown requirement ${c.requirement_id}`); });
  t.design_era_annex_map.forEach(m => { if (!reqIds.has(m.requirement_id)) throw fail(`design_era_annex_map.csv: unknown requirement ${m.requirement_id}`); });
  const findingsAll = [
    ...t.search_f_findings.map(r => ({ r, file: "search_f_findings" })),
    ...t.issuer_barcode_security_findings.map(r => ({ r, file: "issuer_barcode_security_findings" }))
  ].map(({ r, file }) => ({ issuer: r.issuer, f: normaliseFinding(r, file, sources, reqIds, annotated) }));

  const issuers = t.issuers;
  const abbrs = new Set(issuers.map(i => i.abbr));
  const wanted = wantedOpt || issuers.map(i => i.abbr);
  wanted.forEach(a => { if (!abbrs.has(a)) throw fail(`issuer ${a} is not in issuers.csv`); });

  const findingsFor = abbr => findingsAll.filter(x => issuerTokens(x.issuer).includes(abbr)).map(x => x.f);
  const erasFor = abbr => t.design_eras.filter(e => e.issuer_abbr === abbr);
  const eraKey = (a, n, f) => `${a}\u0000${n}\u0000${f}`;
  const slugOf = new Map(t.design_eras.map(e => [eraKey(e.issuer_abbr, e.design_name, e.first_issue), eraSlug(e)]));
  const featName = id => { const x = features.get(id); return x ? clean(x.kind === "B" ? x.r.feature : x.r.element_name) : null; };
  const matrixFor = abbr => t.annex_coverage_matrix.filter(c => c.issuer_abbr === abbr);
  const srcRow = id => { const s = id && sources.get(id); return s ? { source_id: s.source_id, title: s.title, publisher: clean(s.publisher), url: safeUrl(s.url), type: clean(s.type), date_seen: clean(s.date_seen) } : null; };
  const reqSort = (a, b) => a.localeCompare(b, "en", { numeric: true });
  // Security features for one issuer, grouped by Annex B row, each with full citations (18.11 item 2).
  // Era text matches and findings come first; a coverage-matrix source is added only if not already cited for that row.
  function securityFor(abbr, findings) {
    const byReq = new Map();
    const entry = id => { if (!byReq.has(id)) { const r = features.get(id).r; byReq.set(id, { requirement_id: id, feature: clean(r.feature), level: clean(r.level), category: clean(r.feature_category), guide: featGuide.get(id) || null, threats: threatRefs(id), citations: [] }); } return byReq.get(id); };
    const isB = id => features.has(id) && features.get(id).kind === "B";
    for (const m of t.design_era_annex_map.filter(m => m.issuer_abbr === abbr && isB(m.requirement_id))) {
      entry(m.requirement_id).citations.push({ kind: "era-text", source: srcRow(m.source_id), era: { slug: slugOf.get(eraKey(m.issuer_abbr, m.design_name, m.first_issue)), design_name: m.design_name }, field: m.field, matched_text: clean(m.matched_text), confidence: clean(m.confidence) });
    }
    // Only findings with official text are citations; unconfirmed and nothing-found stay under "Not known".
    for (const f of findings.filter(f => f.annex_link && isB(f.annex_link) && f.status === "official-text")) {
      entry(f.annex_link).citations.push({ kind: "finding", source: srcRow(f.source_id), row_id: f.row_id, status: f.status, claim: f.claim, page: f.page });
    }
    for (const c of matrixFor(abbr).filter(c => c.status === "covered")) {
      const e = entry(c.requirement_id);
      for (const id of splitIds(c.source_ids)) if (!e.citations.some(x => x.source && x.source.source_id === id)) e.citations.push({ kind: "coverage", source: srcRow(id) });
    }
    const security = [...byReq.values()].filter(e => e.citations.length).sort((a, b) => reqSort(a.requirement_id, b.requirement_id));
    const other = findings.filter(f => SECURITY_TOPICS.includes(f.topic) && f.status === "official-text" && !(f.annex_link && isB(f.annex_link))).map(f => f.row_id);
    const cited = new Set(security.map(e => e.requirement_id));
    const expected = mandatory.filter(id => !cited.has(id)).map(guideFeature);
    return { security, other, expected };
  }

  // Era slugs must be unique within an issuer, for every issuer (not only the built ones).
  for (const a of abbrs) {
    const seen = new Set();
    for (const e of erasFor(a)) { const s = eraSlug(e); if (seen.has(s)) throw fail(`era slug collision for ${a}: ${s}`); seen.add(s); }
  }

  const files = new Map();
  const put = (rel, obj, spec) => { if (spec) checkKeys(rel, obj, spec); files.set(rel, JSON.stringify(obj).replace(/</g, "\\u003c") + "\n"); };

  const indexRows = issuers.map(i => ({
    abbr: i.abbr, name: i.issuer, country: i.country, iin: i.iin, era_count: erasFor(i.abbr).length,
    counts: countBy(findingsFor(i.abbr)), page: wanted.includes(i.abbr), security_count: securityFor(i.abbr, findingsFor(i.abbr)).security.length
  }));
  put("data/index.json", { schema_version: SCHEMA_VERSION, built_from: builtFrom, built_at: builtAt, issuers: indexRows }, FIELDS["index.json"]);

  let eraTotal = 0;
  for (const abbr of wanted) {
    const iss = issuers.find(i => i.abbr === abbr);
    const bodyRow = t.issuing_bodies.find(b => b.iin === iss.iin);
    const eras = erasFor(abbr).map(e => ({ e, slug: eraSlug(e) }))
      .sort((a, b) => (a.e.first_issue || "9999").localeCompare(b.e.first_issue || "9999") || a.slug.localeCompare(b.slug));
    const findings = findingsFor(abbr);
    const sec = securityFor(abbr, findings);
    const cells = matrixFor(abbr);
    const covered = cells.filter(c => c.status === "covered").map(c => ({ requirement_id: c.requirement_id, feature: featName(c.requirement_id), level: clean(c.level), source_ids: splitIds(c.source_ids) }));
    const cited = new Set(findings.map(f => f.source_id).concat(eras.map(x => clean(x.e.source_id)), covered.flatMap(c => c.source_ids), bodyRow ? [clean(bodyRow.source_id)] : []).filter(Boolean));
    const issuerObj = {
      schema_version: SCHEMA_VERSION, built_from: builtFrom,
      issuer: { abbr, name: iss.issuer, country: iss.country, iin: iss.iin },
      body: bodyRow ? { name: clean(bodyRow.issuing_body_name), parent_department: clean(bodyRow.parent_department), url: safeUrl(bodyRow.issuing_body_url), official_source_url: safeUrl(bodyRow.official_source_url), confidence: clean(bodyRow.confidence), retrieval: clean(bodyRow.retrieval), date_seen: clean(bodyRow.date_seen) } : null,
      eras: eras.map(({ e, slug }) => ({ slug, card_type: e.card_type, design_name: clean(e.design_name), first_issue: clean(e.first_issue), last_issue: clean(e.last_issue), grade: clean(e.grade) })),
      findings, sources: [...cited].sort().map(srcRow).filter(Boolean),
      signatures: t.issuer_signatures.filter(s => s.issuer_abbr === abbr || s.issuer === abbr || s.abbr === abbr).map(s => ({ ...s })),
      quirks: t.parser_quirks.filter(q => q.issuer_abbr === abbr).map(q => ({ card_type: clean(q.card_type), year_or_era: clean(q.year_or_era), quirk_type: clean(q.quirk_type), description: redactLocal(q.description), aamva_version_seen: clean(q.aamva_version_seen), evidence_url: safeUrl(q.evidence_url), evidence_kind: clean(q.evidence_kind), date_seen: clean(q.date_seen), grade: clean(q.grade) })),
      security: sec.security, security_other: sec.other, expected: sec.expected,
      coverage: { in_matrix: cells.length > 0, covered, not_covered_count: cells.filter(c => c.status === "not_covered").length },
      counts: countBy(findings)
    };
    put(`data/issuer/${abbr.toLowerCase()}.json`, issuerObj, FIELDS["issuer/<abbr>.json"]);

    const notKnown = findings.filter(f => f.status === "unconfirmed" || f.status === "nothing-found");
    for (const { e, slug } of eras) {
      eraTotal++;
      const features = [];
      for (const [col, label, split] of ERA_LINES) {
        const v = clean(e[col]); if (!v) continue;
        (split ? v.split(/\s*;\s*/).filter(Boolean) : [v]).forEach(value => features.push({ label, value, source_id: clean(e.source_id), grade: clean(e.grade), status: "unconfirmed", quote: null }));
      }
      const notRecorded = Object.keys(ERA_FIELD_LABELS).filter(c => !clean(e[c])).map(c => ERA_FIELD_LABELS[c]);
      put(`data/issuer/${abbr.toLowerCase()}/${slug}.json`, {
        schema_version: SCHEMA_VERSION, built_from: builtFrom, issuer: { abbr, name: iss.issuer },
        era: { slug, card_type: e.card_type, design_name: clean(e.design_name), first_issue: clean(e.first_issue), last_issue: clean(e.last_issue), grade: clean(e.grade), max_validity_years: clean(e.max_validity_years), source_id: clean(e.source_id), date_seen: clean(e.date_seen) },
        features, not_recorded: notRecorded, notes: redactLocal(e.notes), source: srcRow(clean(e.source_id)),
        issuer_counts: countBy(findings), issuer_not_known: notKnown,
        annex_matches: t.design_era_annex_map.filter(m => m.issuer_abbr === abbr && m.design_name === e.design_name && m.first_issue === e.first_issue)
          .map(m => ({ field: m.field, matched_text: clean(m.matched_text), requirement_id: m.requirement_id, feature: featName(m.requirement_id), confidence: clean(m.confidence), source: srcRow(m.source_id) })),
        ambiguities: t.design_era_annex_ambiguities.filter(m => m.issuer_abbr === abbr && m.design_name === e.design_name && m.first_issue === e.first_issue)
          .map(m => ({ field: m.field, text: clean(m.text), reason: clean(m.reason), candidates: clean(m.candidates) })),
        real_id: realIdOf(e), expected: sec.expected,
        issuer_security: sec.security, security_findings: findings.filter(f => SECURITY_TOPICS.includes(f.topic))
      }, FIELDS["issuer/<abbr>/<era>.json"]);
    }
  }

  // Feature views: one per Annex B and D row.
  const eraRef = (a, n, f) => ({ abbr: a, slug: slugOf.get(eraKey(a, n, f)) });
  for (const [id, { kind, r }] of features) {
    const cells = t.annex_coverage_matrix.filter(c => c.requirement_id === id);
    const inMatrix = new Set(cells.map(c => c.issuer_abbr));
    const name = abbr => (issuers.find(i => i.abbr === abbr) || {}).issuer || abbr;
    const row = {}; Object.keys(r).forEach(k => { if (k !== "notes") row[k] = clean(r[k]); }); row.notes = redactLocal(r.notes);
    put(`data/feature/${id}.json`, {
      schema_version: SCHEMA_VERSION, built_from: builtFrom, kind, feature: row, source: srcRow(clean(r.source_id)), matrix_applies: kind === "B",
      covered: cells.filter(c => c.status === "covered").map(c => ({ abbr: c.issuer_abbr, name: name(c.issuer_abbr), source_ids: splitIds(c.source_ids), sources: splitIds(c.source_ids).map(srcRow).filter(Boolean), evidence_rows: parseInt(c.evidence_rows, 10) || 0 })),
      not_covered: cells.filter(c => c.status === "not_covered").map(c => c.issuer_abbr),
      not_in_matrix: kind === "B" ? issuers.map(i => i.abbr).filter(a => !inMatrix.has(a)) : [],
      era_matches: t.design_era_annex_map.filter(m => m.requirement_id === id).map(m => ({ ...eraRef(m.issuer_abbr, m.design_name, m.first_issue), design_name: m.design_name, field: m.field, matched_text: clean(m.matched_text), confidence: clean(m.confidence), source: srcRow(m.source_id) })),
      findings: findingsAll.filter(x => x.f.annex_link === id).map(x => ({ row_id: x.f.row_id, issuer: x.issuer, status: x.f.status, claim: x.f.claim })),
      guide: featGuide.get(id) || null,
      threats: threatsOfFeature(id).map(tid => ({ id: tid, name: threats.get(tid).name, plain_meaning: threats.get(tid).plain_meaning }))
    }, FIELDS["feature/<requirement-id>.json"]);
  }

  // Source views: one per sources.csv row. capture_location (a local path) is never emitted.
  const readers = c => new Set([c.reader, c.second_reader].map(x => String(x || "").trim().toLowerCase()).filter(Boolean)).size;
  for (const [id, s] of sources) {
    const row = { source_id: id, title: clean(s.title), publisher: clean(s.publisher), url: safeUrl(s.url), type: clean(s.type), date_seen: clean(s.date_seen), notes: redactLocal(s.notes) };
    put(`data/source/${id}.json`, {
      schema_version: SCHEMA_VERSION, built_from: builtFrom, source: row,
      captures: t.captures.filter(c => c.source_id === id).map(c => ({ url: safeUrl(c.url), capture_date: clean(c.capture_date), sha256: clean(c.capture_sha256), reader_count: readers(c),
        ...(capEligible.includes(c) ? { http_status: clean(capSide.get(captureKey(c)).http_status), reproducible_on_request: "yes", licence_note: clean(capSide.get(captureKey(c)).licence_note) } : {}) })),
      cited_by: {
        findings: findingsAll.filter(x => x.f.source_id === id).map(x => ({ row_id: x.f.row_id, issuer: x.issuer, status: x.f.status, claim: x.f.claim })),
        eras: t.design_eras.filter(e => clean(e.source_id) === id).map(e => ({ abbr: e.issuer_abbr, slug: eraSlug(e), design_name: clean(e.design_name) })),
        coverage: t.annex_coverage_matrix.filter(c => splitIds(c.source_ids).includes(id)).map(c => ({ abbr: c.issuer_abbr, requirement_id: c.requirement_id })),
        era_matches: t.design_era_annex_map.filter(m => m.source_id === id).map(m => ({ ...eraRef(m.issuer_abbr, m.design_name, m.first_issue), requirement_id: m.requirement_id })),
        bodies: t.issuing_bodies.filter(b => clean(b.source_id) === id).map(b => (issuers.find(i => i.iin === b.iin) || {}).abbr).filter(Boolean)
      }
    }, FIELDS["source/<source-id>.json"]);
  }

  // Scan index (section 5.4 rule 2): only what the scan view needs to map a barcode to views.
  const iinMap = {}; issuers.forEach(i => { iinMap[i.iin] = { abbr: i.abbr, name: i.issuer, country: i.country }; });
  const versions = {}; t.aamva_versions.forEach(v => { versions[v.aamva_version] = { edition_name: clean(v.edition_name), edition_published: clean(v.edition_published) }; });
  put("data/scan-index.json", { schema_version: SCHEMA_VERSION, built_from: builtFrom, iins: iinMap,
    eras: t.design_eras.map(e => ({ issuer_abbr: e.issuer_abbr, card_type: e.card_type, first_issue: clean(e.first_issue) || "", last_issue: clean(e.last_issue) || "", design_name: clean(e.design_name), slug: eraSlug(e),
      real_id: realIdOf(e), front: splitTop(e.key_front_features), source: srcRow(clean(e.source_id)),
      // The era notes name the source of a marking when it is not the era source (for example "Marking: S-WADOL-REALID").
      note_sources: [...new Set(String(e.notes || "").match(/\bS-[A-Z0-9][A-Z0-9.-]*[A-Z0-9]\b/g) || [])].filter(id => sources.has(id) && id !== clean(e.source_id)).map(srcRow) })),
    versions,
    security: Object.fromEntries(issuers.map(i => [i.abbr, securityFor(i.abbr, findingsFor(i.abbr)).security.map(x => ({ requirement_id: x.requirement_id, sources: x.citations.map(c => c.source).filter(Boolean).filter((v, k, a) => a.findIndex(y => y.source_id === v.source_id) === k) }))]).filter(([, v]) => v.length))
  }, FIELDS["scan-index.json"]);

  // guide.json (section 19): one file for field, code, threat and feature explanations; precached with the scan view.
  const threatList = [...threats.values()].map(th => ({ ...th,
    // A sub-category (B.1.2) inherits the features of its Annex B column (B.1).
    counters: bRows.filter(id => threatsOfFeature(id).includes(th.id) || (th.parent && threatsOfFeature(id).includes(th.parent))),
    signs: bRows.filter(id => { const g = featGuide.get(id); return g && new RegExp("[(, ]" + th.id.replace(/\./g, "\\.") + "(?![.0-9])").test(g.attack_signs); })
  }));
  put("data/guide.json", { schema_version: SCHEMA_VERSION, built_from: builtFrom, elements, codes, threats: threatList, features: bRows.map(guideFeature), mandatory }, FIELDS["guide.json"]);

  // Review view (section 17.2). Capture-only assertions need reproducible_on_request = yes (16.1); no record has it.
  put("data/review.json", {
    schema_version: SCHEMA_VERSION, built_from: builtFrom,
    needs_review: findingsAll.filter(x => x.f.status === "unconfirmed" || x.f.status === "nothing-found").map(x => ({ issuer: x.issuer, ...x.f })),
    capture_only: capEligible.map(c => ({ source_id: c.source_id, url: safeUrl(c.url), capture_date: clean(c.capture_date), sha256: clean(c.capture_sha256), http_status: clean(capSide.get(captureKey(c)).http_status), licence_note: clean(capSide.get(captureKey(c)).licence_note) })),
    capture_only_note: capEligible.length ? "Capture rows with reproducible_on_request = true in capture_public.csv (section 16.1)." : "None: no record has reproducible_on_request = yes, so no capture-only assertion is shown (section 16.1)."
  }, FIELDS["review.json"]);

  const rowCounts = {}; CSVS.forEach(n => { rowCounts[n] = t[n].length; });
  const coveredCells = t.annex_coverage_matrix.filter(c => c.status === "covered").length;
  put("data/build-info.json", { schema_version: SCHEMA_VERSION, built_from: builtFrom, built_at: builtAt, row_counts: rowCounts, issuers_built: wanted, era_count: t.design_eras.length, issuer_count: issuers.length,
    view_counts: { issuers: wanted.length, eras: eraTotal, features: features.size, sources: sources.size }, covered_cells: coveredCells,
    annotations: { total: annoList.length, matched_to_card_claims: annotated.size } }, FIELDS["build-info.json"]);
  files.set("data/schema.md", schemaMarkdown());

  // Shell: copy demo/src and stamp the build id into text files. The PNG icons are committed source files,
  // written once by `node scripts/build-demo-data.cjs --icons` (pngSquare), so links in demo/src resolve.
  const shell = new Map(), bin = new Map();
  const protoSrc = opts.prototypeSrc || path.join(root, "prototype", "src");
  for (const rel of SCAN_FILES) {
    const f = path.join(protoSrc, rel);
    if (!fs.existsSync(f)) throw fail(`scan file missing from prototype/src: ${rel}`);
    bin.set("scan/" + rel, fs.readFileSync(f));
  }
  const precache = JSON.stringify(["scan.js", "scan-view.js", "data/scan-index.json", "data/guide.json", ...SCAN_FILES.map(r => "scan/" + r)]).slice(1, -1);
  for (const name of fs.readdirSync(srcDir)) {
    if (!fs.statSync(path.join(srcDir, name)).isFile()) continue;
    if (name.endsWith(".png")) { bin.set(name, fs.readFileSync(path.join(srcDir, name))); continue; }
    shell.set(name, fs.readFileSync(path.join(srcDir, name), "utf8").replace(/__BUILT_FROM__/g, builtFrom).replace("/*__SCAN_FILES__*/", precache));
  }

  // Write. The output folder is replaced, so refuse a path that is not clearly a build folder.
  const inDist = path.resolve(outDir).split(path.sep).includes("dist");
  if (!inDist && !path.resolve(outDir).startsWith(require("os").tmpdir())) throw fail(`refusing to clear ${outDir}; use a folder inside a dist folder or a temp folder`);
  fs.rmSync(outDir, { recursive: true, force: true });
  for (const [rel, text] of [...files, ...[...shell].map(([n, s]) => [n, s])]) { const p = path.join(outDir, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); }
  for (const [n, b] of bin) { const p = path.join(outDir, n); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, b); }
  log(`row counts ${JSON.stringify(rowCounts)}; views: ${wanted.length} issuers, ${eraTotal} eras, ${features.size} features, ${sources.size} sources; covered cells ${coveredCells}; annotations matched to card claims: ${annotated.size} of ${annoList.length}; ${files.size} data files`);
  return { outDir, builtFrom, rowCounts, files: [...files.keys()], issuers: wanted, emitted: [...files.keys(), ...shell.keys(), ...bin.keys()] };
}

function resolveEsbuild(root) {
  for (const c of [path.join(root, "node_modules", "esbuild"), path.join(root, "prototype", "node_modules", "esbuild")]) if (fs.existsSync(c)) return require(c);
  return require("esbuild");
}
const sha256b64 = text => require("crypto").createHash("sha256").update(text, "utf8").digest("base64");
// Id of the inline block that loadJson (demo/src/app.js) looks for: "data-" + path with non-alphanumerics as "-".
const inlineId = rel => "data-" + rel.replace(/[^a-z0-9]+/gi, "-");

// Single-file copy (section 18.9 item 3): one HTML file, all JSON inline, CSP limited to its own inline script and style.
function buildBundle({ folder, bundlePath, root = path.join(__dirname, "..") }) {
  const esbuild = resolveEsbuild(root);
  const js = esbuild.buildSync({
    entryPoints: [path.join(folder, "app.js")], bundle: true, format: "iife", platform: "browser", target: "es2022",
    define: { "globalThis.__BUNDLE__": "true" }, minifySyntax: true, external: ["./scan.js"], write: false, logLevel: "silent"
  }).outputFiles[0].text;
  if (/import\(["']\.\/scan\.js["']\)/.test(js)) throw fail("bundle still imports scan.js");
  const safeScript = t => t.replace(/<\/script/gi, "<\\/script");
  const script = "\n" + safeScript(js) + "\n";
  const style = "\n" + fs.readFileSync(path.join(folder, "app.css"), "utf8") + "\n";
  const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
  const blocks = walk(path.join(folder, "data")).filter(f => f.endsWith(".json")).sort().map(f => {
    const rel = path.relative(folder, f).split(path.sep).join("/");
    return `<script type="application/json" id="${inlineId(rel)}">${fs.readFileSync(f, "utf8").trim().replace(/</g, "\\u003c")}</script>`;
  });
  let html = fs.readFileSync(path.join(folder, "index.html"), "utf8");
  const csp = `default-src 'none'; script-src 'sha256-${sha256b64(script)}'; style-src 'sha256-${sha256b64(style)}'; img-src 'none'; connect-src 'none'; base-uri 'none'; form-action 'none'`;
  const swaps = [
    [/<meta http-equiv="Content-Security-Policy" content="[^"]+">/, `<meta http-equiv="Content-Security-Policy" content="${csp}">`],
    [/<link rel="manifest"[^>]*>\n?/, ""], [/<link rel="icon"[^>]*>\n?/, ""],
    [/<link rel="stylesheet" href="app\.css">/, `<style>${style}</style>`],
    [/<script type="module" src="app\.js"><\/script>/, `${blocks.join("\n")}\n<script>${script}</script>`]
  ];
  for (const [re, to] of swaps) { if (!re.test(html)) throw fail(`bundle placeholder not found: ${re}`); html = html.replace(re, () => to); }
  fs.mkdirSync(path.dirname(bundlePath), { recursive: true });
  fs.writeFileSync(bundlePath, html);
  return { bytes: Buffer.byteLength(html), blocks: blocks.length };
}

// Public CSV copies for the mirror (section 18.9 item 4, 16.4): drop capture_location and remove any notes sentence
// that names a local path. Other columns are copied as is. Fails if a local path is left outside a URL.
const PUBLIC_CSVS = ["issuing_bodies", "sources", "search_f_findings", "issuer_barcode_security_findings", "aamva_cds_security_features",
  "aamva_cds_pdf417_elements", "annex_coverage_matrix", "design_era_annex_map", "design_era_annex_ambiguities", "captures", "capture_public", "parser_quirks",
  "pdf417_element_guide", "pdf417_value_codes", "threat_categories", "security_feature_guide"];
const DROP_COLUMNS = ["capture_location"];
function publicQuote(r, name) {
  const n = String(r.quote || "").trim().split(/\s+/).filter(Boolean).length;
  if (isAamva(r)) return "";
  if (n > MAX_QUOTE_WORDS) { EXCLUDED.push(`${name}.csv ${r.row_id || r.source_id}: quote of ${n} words withheld from the public CSV`); return ""; }
  return r.quote;
}
const csvCell = v => { const t = String(v == null ? "" : v); return /[",\n\r]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t; };
function exportPublicCsv({ dataDir = path.join(__dirname, "..", "data"), destDir, names = PUBLIC_CSVS } = {}) {
  const out = [];
  for (const n of names) {
    const text = fs.readFileSync(path.join(dataDir, n + ".csv"), "utf8");
    const header = text.split(/\r?\n/)[0].split(",");
    const cols = header.filter(c => !DROP_COLUMNS.includes(c));
    const rows = parseCsv(text).map(r => cols.map(c => (c === "notes" ? redactLocal(r[c]) || "" : c === "quote" ? publicQuote(r, n) : r[c])));
    rows.forEach((r, i) => r.forEach((v, j) => { if (LOCAL_PATH.test(noUrls(v))) throw fail(`${n}.csv row ${i + 2} ${cols[j]}: local path left after redaction`); }));
    fs.mkdirSync(destDir, { recursive: true });
    fs.writeFileSync(path.join(destDir, n + ".csv"), [cols, ...rows].map(r => r.map(csvCell).join(",")).join("\n") + "\n");
    out.push({ name: n, rows: rows.length, dropped: header.filter(c => DROP_COLUMNS.includes(c)) });
  }
  return out;
}

// Pages artifact (section 18.9 item 2): run after prototype/tools/build.cjs has written dist/site.
const SITE_PROTOTYPE_FILES = ["about.html", "demo/THIRD_PARTY_NOTICES.md", "demo/barcode-check.html"];
const SITE_EXTS = /\.(html|js|css|json|md|webmanifest|png|wasm)$/;
function buildSite({ root = path.join(__dirname, ".."), siteDir = path.join(root, "dist", "site"), log = () => {} } = {}) {
  // The app is the site root (project/SITE_ROOT_APP_2026-12.md). It is built in a disposable folder, then copied in,
  // because build() clears its output folder and the prototype files are already in siteDir.
  const appDir = path.join(path.dirname(siteDir), "app-build");
  const r = build({ root, outDir: appDir, log });
  const b = buildBundle({ folder: appDir, bundlePath: path.join(appDir, "demo.html"), root });
  fs.copyFileSync(path.join(root, "prototype", "THIRD_PARTY_NOTICES.md"), path.join(appDir, "THIRD_PARTY_NOTICES.md"));
  fs.cpSync(appDir, siteDir, { recursive: true });
  fs.rmSync(appDir, { recursive: true, force: true });
  // Old /app/ links keep working: a plain redirect to the root.
  fs.mkdirSync(path.join(siteDir, "app"), { recursive: true });
  fs.writeFileSync(path.join(siteDir, "app", "index.html"), '<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><meta http-equiv="refresh" content="0; url=../"><title>ID design data</title></head><body><p><a href="../">ID design data</a></p></body></html>\n');
  const expected = [...SITE_PROTOTYPE_FILES, ...r.emitted, "demo.html", "THIRD_PARTY_NOTICES.md", "app/index.html"].sort();
  const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
  const actual = walk(siteDir).map(f => path.relative(siteDir, f).split(path.sep).join("/")).sort();
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    const extra = actual.filter(f => !expected.includes(f)), missing = expected.filter(f => !actual.includes(f));
    throw fail(`Pages artifact allowlist mismatch. Extra: ${extra.join(", ") || "none"}. Missing: ${missing.join(", ") || "none"}`);
  }
  const bad = actual.filter(f => !SITE_EXTS.test(f) || /(^|\/)(captures|receipts|sources)\//.test(f) || /\.pdf$/i.test(f));
  if (bad.length) throw fail(`Pages artifact has files outside the allowed types or folders: ${bad.join(", ")}`);
  log(`site: ${actual.length} files (3 prototype, ${actual.length - 3} app); single-file copy ${b.bytes} bytes with ${b.blocks} data blocks`);
  return { files: actual, bundleBytes: b.bytes };
}

module.exports = { EXCLUDED, MAX_QUOTE_WORDS, LOCAL_PATH, isAamva, realIdOf, splitTop, build, buildBundle, buildSite, exportPublicCsv, PUBLIC_CSVS, inlineId, SITE_PROTOTYPE_FILES, pngSquare, SCAN_FILES, redactLocal, eraSlug, annexDisplay, FIELDS, FINDING_FIELDS, STATUSES, PHASE1_ISSUERS };

if (require.main === module) {
  const args = process.argv.slice(2);
  const get = n => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
  if (args.includes("--export-public-csv")) {
    try { process.stdout.write(JSON.stringify(exportPublicCsv({ destDir: path.resolve(get("--export-public-csv")) })) + "\n"); EXCLUDED.forEach(m => process.stderr.write("excluded: " + m + "\n")); process.exit(0); }
    catch (e) { process.stderr.write(`build-demo-data: ${e.demoBuild ? e.message : e.stack}\n`); process.exit(1); }
  }
  if (args.includes("--icons")) {
    const dir = path.join(__dirname, "..", "demo", "src");
    for (const n of [192, 512]) fs.writeFileSync(path.join(dir, `icon-${n}.png`), pngSquare(n));
    process.stdout.write(JSON.stringify({ icons: ["icon-192.png", "icon-512.png"] }) + "\n");
    process.exit(0);
  }
  try {
    const r = build({ outDir: get("--out") ? path.resolve(get("--out")) : undefined, issuers: get("--issuers") ? get("--issuers").split(",") : undefined, log: m => process.stderr.write(m + "\n") });
    process.stdout.write(JSON.stringify({ out: path.relative(process.cwd(), r.outDir), built_from: r.builtFrom, issuers: r.issuers.length, files: r.files.length, excluded: EXCLUDED.length }) + "\n");
    EXCLUDED.forEach(m => process.stderr.write("excluded: " + m + "\n"));
  } catch (e) {
    process.stderr.write(`build-demo-data: ${e.demoBuild ? e.message : e.stack}\n`);
    process.exit(1);
  }
}

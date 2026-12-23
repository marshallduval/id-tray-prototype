// Pure view functions: data in, HTML string out. No DOM access, so the same code runs in the browser and in Node tests.
// Every value from the data is escaped. Links are built only from http(s) URLs and from checked route parts.
// Spec: project/DEMO_REDESIGN_2026-12.md sections 4, 5, 7, 10, 16, 17 and 18.

export const STATUS_ORDER = ["official-text", "unconfirmed", "nothing-found", "lead"];
const STATUS_MEANING = {
  "official-text": "Official text read and quoted",
  unconfirmed: "Looked for, not established",
  "nothing-found": "Searched, found nothing. Not proof of absence.",
  lead: "Pointer only. Not evidence."
};
const CLOSES_WITH = {
  unconfirmed: "Closes with: official text with a quote and a page or URL.",
  "nothing-found": "Closes with: a different place to look. Absence is not proven."
};

export const esc = v => String(v == null ? "" : v).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const safeHref = u => (typeof u === "string" && /^https?:\/\//i.test(u) ? esc(u) : null);
const link = (u, text) => { const h = safeHref(u); return h ? `<a href="${h}" rel="noopener noreferrer">${esc(text || u)}</a>` : esc(text || u || "");  };
const issuerHref = abbr => `#/issuer/${esc(String(abbr).toLowerCase())}`;
const eraHref = (abbr, slug) => `${issuerHref(abbr)}/${esc(slug)}`;
export const sourceLink = id => id ? `<a href="#/source/${esc(id)}">${esc(id)}</a>` : '<span class="muted">no source on file</span>';
// One citation line: title, publisher, date seen, link to the original, link to the source record (18.11 item 3).
export function cite(src, extra) {
  if (!src) return `<span class="cite muted">No source on file.</span>`;
  const lead = src.type === "lead" ? `${statusBadge("lead")} ` : "";
  const parts = [`${lead}<span class="cite-title">${esc(src.title || src.source_id)}</span>`, esc(src.publisher || "publisher unknown"), `seen ${esc(src.date_seen || "date not recorded")}`];
  if (extra) parts.push(esc(extra));
  return `<span class="cite">${parts.join(". ")}. ${src.url ? link(src.url, "Original") + " " : ""}<a href="#/source/${esc(src.source_id)}">Record ${esc(src.source_id)}</a></span>`;
}
export const featureLink = id => `<a href="#/feature/${esc(id)}">${esc(id)}</a>`;
// A findings "issuer" value may hold several codes ("NY NC VA WI") or a non-issuer marker (ALL, AAMVA, *).
const issuerRefs = (v, known) => String(v || "").split(/\s+/).filter(Boolean).map(a => (known ? known(a) : /^[A-Z]{2}$|^MX-[A-Z]{3}$/.test(a)) ? `<a href="${issuerHref(a)}">${esc(a)}</a>` : esc(a)).join(" ");
const orNot = (v, text) => (v == null || v === "" ? `<span class="muted">${esc(text)}</span>` : esc(v));

export function parseRoute(hash) {
  const h = String(hash || "").replace(/^#/, "");
  if (h === "" || h === "/") return { name: "scan" };
  if (h === "/issuers" || h === "issuers") return { name: "list" };
  const parts = h.replace(/^\/+/, "").replace(/\/+$/, "").split("/");
  const ok = (s, re) => typeof s === "string" && re.test(s);
  if (parts[0] === "issuer" && ok(parts[1], /^[a-z0-9-]{1,12}$/)) {
    if (parts.length === 2) return { name: "issuer", abbr: parts[1] };
    if (parts.length === 3 && ok(parts[2], /^[a-z0-9_-]{1,60}$/)) return { name: "era", abbr: parts[1], era: parts[2] };
  }
  const idOk = x => ok(x, /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/) && !x.includes("..");
  if (parts[0] === "feature" && parts.length === 2 && idOk(parts[1])) return { name: "feature", id: parts[1] };
  if (parts[0] === "source" && parts.length === 2 && idOk(parts[1])) return { name: "source", id: parts[1] };
  if (parts[0] === "review" && parts.length === 1) return { name: "review" };
  if (parts[0] === "guide" && parts.length === 1) return { name: "guide" };
  if (parts[0] === "element" && parts.length === 2 && ok(parts[1], /^[A-Z][A-Z0-9]{2}$/)) return { name: "element", id: parts[1] };
  if (parts[0] === "threat" && parts.length === 2 && ok(parts[1], /^[A-C](\.[0-9]){0,2}$/)) return { name: "threat", id: parts[1] };
  if (parts[0] === "scan" && parts.length === 1) return { name: "scan" };
  return { name: "notfound" };
}

export function dataPath(route) {
  if (route.name === "list") return ["data/index.json"];
  if (route.name === "issuer") return [`data/issuer/${route.abbr}.json`];
  if (route.name === "era") return [`data/issuer/${route.abbr}/${route.era}.json`];
  if (route.name === "feature") return [`data/feature/${route.id}.json`];
  if (route.name === "source") return [`data/source/${route.id}.json`];
  if (route.name === "review") return ["data/review.json"];
  if (route.name === "scan") return ["data/scan-index.json"];
  if (route.name === "guide" || route.name === "element" || route.name === "threat") return ["data/guide.json"];
  return [];
}

export function statusBadge(status) {
  const s = STATUS_ORDER.includes(status) ? status : "unconfirmed";
  // The symbol is drawn in CSS (.sym-*), not taken from a font, so it shows on devices without the glyph.
  return `<span class="status status-${s}"><span class="sym sym-${s}" aria-hidden="true"></span>${s}</span>`;
}

export function legend() {
  const items = STATUS_ORDER.map(s => `<li>${statusBadge(s)}<span class="legend-text">${esc(STATUS_MEANING[s])}</span></li>`).join("");
  return `<details class="legend"><summary>Status legend</summary><ul>${items}</ul><p class="muted">A status is never combined into a score. Counts are shown side by side.</p></details>`;
}

export function countsLine(c) {
  return STATUS_ORDER.map(s => `<span class="count" title="${esc(s)}">${statusBadge(s)} <span class="num">${esc(c[s] || 0)}</span></span>`).join(" ");
}

export function footer(info) {
  if (!info) return `<p>Data version not loaded.</p><p>Not a card verifier.</p>`;
  return `<p>Data built from commit <code>${esc(info.built_from)}</code> at ${esc(info.built_at)}.</p><p>${esc(info.issuer_count)} issuers, ${esc(info.era_count)} design eras on file. Pages built: ${esc((info.issuers_built || []).join(", "))}.</p><p>Not a card verifier. It does not say a card is real.</p>`;
}

export function filterIssuers(issuers, query, country) {
  const q = String(query || "").trim().toLowerCase();
  return issuers.filter(i => (!country || country === "all" || i.country === country) && (!q || [i.name, i.abbr, i.iin].some(v => String(v).toLowerCase().includes(q))));
}

export function renderList(index, state = {}) {
  const countries = [...new Set(index.issuers.map(i => i.country))].sort();
  const rows = filterIssuers(index.issuers, state.query, state.country);
  return `<h1 id="view-heading" tabindex="-1">Issuers</h1>
<form class="filters" id="filters" role="search">
<label for="q">Search issuer, code or IIN</label><input id="q" type="search" autocomplete="off" value="${esc(state.query || "")}">
<label for="country">Country</label><select id="country"><option value="all">All</option>${countries.map(c => `<option value="${esc(c)}"${state.country === c ? " selected" : ""}>${esc(c)}</option>`).join("")}</select>
</form>
<p><a href="#/review">Needs review</a></p>
<div id="results">${renderListResults(rows, index.issuers.length)}</div>`;
}

export function renderListResults(rows, total) {
  const items = rows.map(i => {
    const head = `<span class="row-title">${esc(i.name)} (${esc(i.abbr)})</span><span class="row-meta">${esc(i.country)}, IIN ${esc(i.iin)}</span><span class="row-meta">${esc(i.era_count)} design ${i.era_count === 1 ? "era" : "eras"}, ${esc(i.security_count || 0)} cited security ${i.security_count === 1 ? "feature" : "features"}</span><span class="row-counts">${countsLine(i.counts)}</span>`;
    return i.page
      ? `<li><a class="row" href="#/issuer/${esc(i.abbr.toLowerCase())}">${head}</a></li>`
      : `<li><div class="row row-static">${head}<span class="row-meta">Page not built yet</span></div></li>`;
  }).join("");
  return `<p class="muted" role="status">Showing ${rows.length} of ${total} issuers.</p><ul class="rows">${items}</ul>`;
}

function annexLine(f) {
  if (f.annex_display === "unmapped") return `Annex: unmapped${f.annex_tentative ? ` (tentative: ${esc(f.annex_tentative)})` : ""}`;
  return `Annex: ${f.annex_link ? featureLink(f.annex_link) : esc(f.annex_display)}`;
}

const KIND_LABEL = { "era-text": "Named in the design era description", finding: "Official text", coverage: "Evidence row" };
export function renderSecurity(list, abbr, findingsById = {}) {
  if (!list.length) return `<p class="muted">No security feature with a citation on file.</p>`;
  return `<ul class="plain">${list.map(e => `<li class="finding"><h3>${esc(e.feature || e.requirement_id)}</h3>
<p class="muted">AAMVA CDS 2026 ${featureLink(e.requirement_id)}, ${esc(e.level || "level not recorded")}${e.category ? `, ${esc(String(e.category).replace(/_/g, " "))}` : ""}</p>
${e.guide ? `<details><summary>What it is and how to check</summary><p>${esc(e.guide.what_it_is)}</p><p><strong>Check</strong> (${esc(e.guide.tool)}): ${esc(e.guide.how_to_check)}</p><p><strong>Signs of an attack:</strong> ${esc(e.guide.attack_signs)}</p>${e.threats && e.threats.length ? `<p class="muted">Counters: ${e.threats.map(threatLink).join(", ")}</p>` : ""}<p class="muted explain">Our explanation.</p></details>` : ""}
<ul class="cites">${e.citations.map(c => {
    const f = c.row_id ? findingsById[c.row_id] : null;
    const what = c.kind === "era-text"
      ? `${KIND_LABEL[c.kind]} <a href="${eraHref(abbr, c.era.slug)}">${esc(c.era.design_name)}</a>: "${esc(c.matched_text)}" <span class="muted">(${esc(c.confidence)} text match)</span>`
      : c.kind === "finding" ? `${statusBadge(c.status)} <span class="fid">${esc(c.row_id)}</span> ${esc(c.claim)}${f && f.quote ? `<blockquote>${esc(f.quote)}</blockquote>` : ""}`
      : KIND_LABEL.coverage;
    return `<li><p>${what}</p><p>${cite(c.source, c.page ? "page " + c.page : null)}</p></li>`;
  }).join("")}</ul></li>`).join("")}</ul>`;
}

export function renderFinding(f) {
  const quote = f.quote ? `<blockquote>${esc(f.quote)}</blockquote>`
    : f.quote_withheld ? `<p class="muted">Quote from the AAMVA standard not reproduced. See the page and source cited.</p>` : `<p class="muted">No quote on file.</p>`;
  const forced = f.status_forced ? `<p class="muted">Shown as unconfirmed because no quote is on file.</p>` : "";
  const where = [f.page ? `Page ${esc(f.page)}` : "Page not recorded", f.url ? link(f.url, "Original") : "No URL on file"].join(". ");
  const lead = f.status === "lead" ? `<p class="banner">Pointer only. Not evidence.</p>` : "";
  const close = CLOSES_WITH[f.status] ? `<p class="closes explain">${esc(CLOSES_WITH[f.status])}</p>` : "";
  return `<article class="finding" id="f-${esc(f.row_id)}"><h3>${statusBadge(f.status)} <span class="fid">${esc(f.row_id)}</span></h3>
<p class="claim">${esc(f.claim)}</p>${lead}${forced}${quote}
<p>${where}</p><p>${annexLine(f)}</p><p>Source: ${sourceLink(f.source_id)}</p>
<p class="muted">${f.annotation ? `Annotation ${esc(f.annotation)}` : "No annotation on file."}</p>${close}
<details><summary>Provenance details</summary><dl>
<dt>Publisher</dt><dd>${orNot(f.publisher, "unknown")}</dd>
<dt>Document type</dt><dd>${orNot(f.doc_type, "unknown")}</dd>
<dt>Source type</dt><dd>${orNot(f.source_type, "unknown")}</dd>
<dt>Access date</dt><dd>${orNot(f.fetched, "not recorded")}</dd>
<dt>HTTP status</dt><dd>${orNot(f.http_status, "not recorded")}</dd>
<dt>Robots status</dt><dd>${orNot(f.robots_status, "not recorded")}</dd>
<dt>SHA-256</dt><dd class="hash">${orNot(f.sha256, "no capture hash")}</dd>
<dt>Readers</dt><dd>${esc(f.reader_count)}</dd>
${f.notes ? `<dt>Research note</dt><dd>${esc(f.notes)}</dd>` : ""}
</dl></details></article>`;
}

const cardLabel = t => ({ driver_licence: "Driver licence", id_card: "Identification card", driver_licence_plus: "Driver licence Plus" }[t] || String(t).replace(/_/g, " "));
const eraWhen = e => e.first_issue ? `from ${e.first_issue}${e.last_issue ? ` to ${e.last_issue}` : ""}` : "date not recorded";

export function renderIssuer(d) {
  const b = d.body;
  const body = b ? `<dl><dt>Name</dt><dd>${orNot(b.name, "not recorded")}</dd><dt>Department</dt><dd>${orNot(b.parent_department, "not recorded")}</dd>
<dt>Confidence</dt><dd>${orNot(b.confidence, "not recorded")}</dd><dt>Retrieval</dt><dd>${orNot(b.retrieval, "not recorded")}</dd><dt>Seen</dt><dd>${orNot(b.date_seen, "not recorded")}</dd>
<dt>Official source</dt><dd>${b.official_source_url ? link(b.official_source_url, "Open") : '<span class="muted">none on file</span>'}</dd></dl>` : `<p class="muted">No issuing body row on file.</p>`;
  const eras = d.eras.length ? `<ol class="rows">${d.eras.map(e => `<li><a class="row" href="#/issuer/${esc(d.issuer.abbr.toLowerCase())}/${esc(e.slug)}"><span class="row-title">${esc(e.design_name || "unnamed design")}</span><span class="row-meta">${esc(cardLabel(e.card_type))}, ${esc(eraWhen(e))}</span><span class="row-meta">Grade: ${esc(e.grade || "not recorded")}</span></a></li>`).join("")}</ol>` : `<p class="muted">No design eras on file for this issuer.</p>`;
  const group = s => d.findings.filter(f => f.status === s);
  const byId = Object.fromEntries(d.findings.map(f => [f.row_id, f]));
  const secTopics = new Set(["security-feature", "inspection-level", "signature", "digital-signature"]);
  const citedIds = new Set(d.security.flatMap(e => e.citations.filter(c => c.row_id).map(c => c.row_id)));
  const otherSec = d.security_other.map(id => byId[id]).filter(Boolean).map(renderFinding).join("") || `<p class="muted">None on file.</p>`;
  const nonSec = group("official-text").filter(f => !secTopics.has(f.topic) && !citedIds.has(f.row_id));
  const evidence = nonSec.map(renderFinding).join("") || `<p class="muted">None on file.</p>`;
  const unknown = d.findings.filter(f => f.status === "unconfirmed" || f.status === "nothing-found").map(renderFinding).join("") || `<p class="muted">None on file.</p>`;
  const leads = group("lead").map(renderFinding).join("") || `<p class="muted">None on file.</p>`;
  const sources = d.sources.length ? `<ul class="plain">${d.sources.map(s => `<li>${cite(s)}</li>`).join("")}</ul>` : `<p class="muted">None on file.</p>`;
  const cv = d.coverage;
  const coverage = !cv.in_matrix ? `<p class="muted">Not in the coverage matrix.</p>`
    : `<p>${esc(cv.covered.length)} Annex B ${cv.covered.length === 1 ? "row has" : "rows have"} an evidence row on file. ${esc(cv.not_covered_count)} ${cv.not_covered_count === 1 ? "row has" : "rows have"} none on file. None on file does not mean the feature is absent.</p>`
      + (cv.covered.length ? `<ul class="plain">${cv.covered.map(c => `<li>${featureLink(c.requirement_id)} ${esc(c.feature || "")} <span class="muted">(${esc(c.level || "level not recorded")})</span><br><span class="muted">Sources:</span> ${c.source_ids.map(sourceLink).join(", ")}</li>`).join("")}</ul>` : "");
  const sig = (d.signatures.length ? `<p>${d.signatures.length} signature row(s) on file.</p>` : `<p class="muted">No barcode signature rows on file.</p>`)
    + (d.quirks.length ? `<h3>Barcode parser quirks (${d.quirks.length})</h3><ul class="plain">${d.quirks.map(q => `<li class="finding"><p><strong>${esc(q.quirk_type || "quirk")}</strong>${q.card_type ? `, ${esc(q.card_type)}` : ""}${q.year_or_era ? `, ${esc(q.year_or_era)}` : ""}</p><p>${esc(q.description || "")}</p><p class="muted">AAMVA version seen: ${esc(q.aamva_version_seen || "not recorded")}. Grade: ${esc(q.grade || "not recorded")}. Seen ${esc(q.date_seen || "date not recorded")}.</p><p>${q.evidence_url ? link(q.evidence_url, `Evidence (${q.evidence_kind || "link"})`) : '<span class="muted">no evidence link</span>'}</p></li>`).join("")}</ul>` : `<p class="muted">No barcode parser quirks on file.</p>`);
  return `<p><a href="#/issuers">Back to all issuers</a></p><h1 id="view-heading" tabindex="-1">${esc(d.issuer.name)} (${esc(d.issuer.abbr)})</h1>
<p>${esc(d.issuer.country)}, IIN ${esc(d.issuer.iin)}</p><p class="row-counts">${countsLine(d.counts)}</p>
<section aria-labelledby="h-eras"><h2 id="h-eras">Design eras, oldest first (${d.eras.length})</h2>${eras}</section>
<section aria-labelledby="h-sec"><h2 id="h-sec">Security features (${d.security.length})</h2><p class="muted explain">Grouped by AAMVA CDS 2026 Annex B row. Each line is a citation. A feature not listed has no citation on file; that does not mean the card lacks it.</p>${renderSecurity(d.security, d.issuer.abbr, byId)}
<h3>Other security findings (${d.security_other.length})</h3>${otherSec}
<h3>Expected by the standard, no citation on file (${d.expected.length})</h3><p class="muted explain">Mandatory in AAMVA CDS 2026, so a card built to it should have these. No ${esc(d.issuer.name)} source on file names them yet. Older designs follow older editions.</p><ul class="plain">${d.expected.map(f => renderGuideFeature(f, "Expected")).join("")}</ul></section>
<section aria-labelledby="h-ev"><h2 id="h-ev">Other findings with official text (${nonSec.length})</h2>${evidence}</section>
<section aria-labelledby="h-body"><h2 id="h-body">Issuing body</h2>${body}</section>
<section aria-labelledby="h-nk"><h2 id="h-nk">Not known (${d.findings.filter(f => f.status === "unconfirmed" || f.status === "nothing-found").length})</h2>${unknown}</section>
<section aria-labelledby="h-lead"><h2 id="h-lead">Leads (${group("lead").length})</h2>${leads}</section>
<section aria-labelledby="h-cov"><h2 id="h-cov">Annex B coverage summary</h2>${coverage}</section>
<section aria-labelledby="h-js"><h2 id="h-js">Jurisdiction-specific fields</h2>${sig}</section>
<section aria-labelledby="h-src"><h2 id="h-src">Sources cited</h2>${sources}</section>`;
}

export function renderEra(d) {
  const e = d.era, abbr = d.issuer.abbr.toLowerCase();
  const feats = d.features.length ? d.features.map(f => `<li class="finding">${statusBadge(f.status)}<p class="claim"><span class="muted">${esc(f.label)}:</span> ${esc(f.value)}</p><p class="muted">No quote on file.</p><p>${cite(d.source && d.source.source_id === f.source_id ? d.source : null, "grade " + (f.grade || "not recorded"))}</p></li>`).join("") : "";
  const am = d.annex_matches.length ? `<ul class="plain">${d.annex_matches.map(m => `<li class="finding"><h3>${esc(m.feature || m.requirement_id)}</h3><p class="muted">AAMVA CDS 2026 ${featureLink(m.requirement_id)}</p><p><span class="muted">Named in ${esc(m.field.replace(/_/g, " "))}:</span> "${esc(m.matched_text)}" <span class="muted">(${esc(m.confidence)} text match)</span></p><p>${cite(m.source)}</p></li>`).join("")}</ul>` : `<p class="muted">No security feature named in this era's description.</p>`;
  const secById = Object.fromEntries(d.security_findings.map(f => [f.row_id, f]));
  const amb = d.ambiguities.map(a => `<li class="finding">${statusBadge("unconfirmed")}<p><span class="muted">${esc(a.field)}:</span> "${esc(a.text)}"</p><p class="muted">Not mapped: ${esc(a.reason)}${a.candidates ? `. Candidates: ${esc(a.candidates)}` : ""}.</p></li>`).join("");
  const nk = d.issuer_not_known.map(renderFinding).join("") || `<p class="muted">No issuer-level rows with this status.</p>`;
  const notRec = d.not_recorded.length ? `<p>Era fields not recorded: ${d.not_recorded.map(esc).join(", ")}.</p>` : "";
  const src = d.source ? `<p>${cite(d.source)}</p>` : `<p class="muted">No source row on file.</p>`;
  const total = Object.values(d.issuer_counts).reduce((a, b) => a + b, 0);
  return `<p><a href="#/issuer/${esc(abbr)}">Back to ${esc(d.issuer.name)}</a></p><h1 id="view-heading" tabindex="-1">${esc(e.design_name || "Unnamed design")}</h1>
<p>${esc(cardLabel(e.card_type))}, issued ${esc(eraWhen(e))}.</p><p>Grade: ${esc(e.grade || "not recorded")}. Maximum validity: ${orNot(e.max_validity_years, "not recorded")}${e.max_validity_years ? " years" : ""}.</p>
<section aria-labelledby="h-rid"><h2 id="h-rid">REAL ID</h2>${renderRealId(d.real_id)}</section>
<section aria-labelledby="h-front"><h2 id="h-front">Front</h2>${feats ? `<ul class="plain">${feats}</ul>` : `<p class="muted">Not recorded for this era.</p>`}</section>
<section aria-labelledby="h-am"><h2 id="h-am">Security features in this design era (${d.annex_matches.length})</h2>${am}</section>
<section aria-labelledby="h-isec"><h2 id="h-isec">Security features cited for ${esc(d.issuer.name)} (${d.issuer_security.length})</h2><p class="muted">Not tied to an era in the data, so they may not apply to this design.</p>${renderSecurity(d.issuer_security, d.issuer.abbr, secById)}</section>
<section aria-labelledby="h-exp"><h2 id="h-exp">Expected by the standard, no citation on file (${d.expected.length})</h2><p class="muted explain">Mandatory in AAMVA CDS 2026. Older designs follow older editions.</p><ul class="plain">${d.expected.map(f => renderGuideFeature(f, "Expected")).join("")}</ul></section>
<section aria-labelledby="h-back"><h2 id="h-back">Back and barcode</h2><p class="muted">Not recorded for this era. Barcode findings are issuer-level.</p></section>
<section aria-labelledby="h-src"><h2 id="h-src">Source for this era</h2>${src}${d.notes ? `<p><span class="muted">Research note:</span> ${esc(d.notes)}</p>` : ""}</section>
<section aria-labelledby="h-il"><h2 id="h-il">Issuer-level findings</h2><p class="muted">Not tied to an era in the data.</p><p class="row-counts">${countsLine(d.issuer_counts)}</p><p><a href="#/issuer/${esc(abbr)}">Open all ${esc(total)} on the issuer view</a></p></section>
<section aria-labelledby="h-nk"><h2 id="h-nk">Not known</h2>${notRec}${amb ? `<h3>Era text not mapped to an Annex row (${d.ambiguities.length})</h3><ul class="plain">${amb}</ul>` : ""}${nk}</section>`;
}

export function renderNotFound() {
  return `<h1 id="view-heading" tabindex="-1">Not found</h1><p>There is no view at this address.</p><p><a class="button" href="#/issuers">Open the issuer list</a></p>`;
}
export function renderLater(r) {
  return `<h1 id="view-heading" tabindex="-1">Not built yet</h1><p>The ${esc(r.kind)} view arrives in phase ${esc(r.phase)} of the build plan.</p><p><a class="button" href="#/issuers">Open the issuer list</a></p>`;
}
export function renderNotSaved(path) {
  return `<h1 id="view-heading" tabindex="-1">Not saved for offline use</h1><p>This view has not been opened on this device yet, and there is no network.</p><p><button type="button" id="retry" class="button">Try again</button></p><p class="muted">${esc(path)}</p>`;
}

const FEATURE_FIELDS_B = [["table", "Table"], ["feature_number", "Number"], ["feature_category", "Category"], ["scope", "Scope"], ["level", "Level"], ["min_optional_in_family", "Minimum optional in family"], ["inspection_level_1", "Inspection level 1"], ["inspection_level_2", "Inspection level 2"], ["threat_a1", "Threat A1"], ["threat_a2", "Threat A2"], ["threat_b1", "Threat B1"], ["threat_b2", "Threat B2"], ["threat_c3", "Threat C3"]];
const FEATURE_FIELDS_D = [["table", "Table"], ["ref", "Reference"], ["element_id", "Element id"], ["level", "Level"], ["card_type", "Card type"], ["length_type", "Length type"], ["bytes", "Bytes"]];

export function renderFeature(d) {
  const f = d.feature, name = d.kind === "B" ? f.feature : f.element_name;
  const rows = (d.kind === "B" ? FEATURE_FIELDS_B : FEATURE_FIELDS_D).map(([k, l]) => `<dt>${esc(l)}</dt><dd>${orNot(f[k], "not recorded")}</dd>`).join("");
  const codes = list => list.length ? list.map(a => `<a href="${issuerHref(a)}">${esc(a)}</a>`).join(", ") : '<span class="muted">none</span>';
  const covered = d.covered.length ? `<ul class="plain">${d.covered.map(c => `<li class="finding"><p><a href="${issuerHref(c.abbr)}">${esc(c.name)} (${esc(c.abbr)})</a>: ${esc(c.evidence_rows)} evidence ${c.evidence_rows === 1 ? "row" : "rows"}</p><ul class="cites">${c.sources.map(x => `<li>${cite(x)}</li>`).join("")}</ul></li>`).join("")}</ul>` : `<p class="muted">No issuer has an evidence row for this feature.</p>`;
  const matches = d.era_matches.length ? `<ul class="plain">${d.era_matches.map(m => `<li class="finding"><p><a href="${eraHref(m.abbr, m.slug)}">${esc(m.abbr)}: ${esc(m.design_name)}</a></p><p>"${esc(m.matched_text)}" <span class="muted">(${esc(m.confidence)} text match)</span></p><p>${cite(m.source)}</p></li>`).join("")}</ul>` : `<p class="muted">None.</p>`;
  const finds = d.findings.length ? `<ul class="plain">${d.findings.map(x => `<li>${statusBadge(x.status)} ${issuerRefs(x.issuer)} <span class="fid">${esc(x.row_id)}</span>: ${esc(x.claim)}</li>`).join("")}</ul>` : `<p class="muted">None.</p>`;
  const matrix = d.matrix_applies
    ? `<section aria-labelledby="h-cv"><h2 id="h-cv">Issuers with evidence (${d.covered.length})</h2>${covered}</section>
<section aria-labelledby="h-nc"><h2 id="h-nc">No evidence row on file (${d.not_covered.length})</h2><p class="muted">Not proof the feature is absent.</p><p>${codes(d.not_covered)}</p></section>
<section aria-labelledby="h-nm"><h2 id="h-nm">Not in the coverage matrix (${d.not_in_matrix.length})</h2><p>${codes(d.not_in_matrix)}</p></section>`
    : `<section aria-labelledby="h-cv"><h2 id="h-cv">Issuer evidence</h2><p class="muted">The coverage matrix covers Annex B only.</p></section>`;
  return `<p><a href="#/issuers">Back to all issuers</a></p><h1 id="view-heading" tabindex="-1">${esc(f.requirement_id)}</h1>
<p class="claim">${esc(name || "name not recorded")}</p>
<p>AAMVA CDS 2026, Annex ${esc(d.kind)}, page ${orNot(f.page_pdf, "not recorded")}. Source: ${sourceLink(f.source_id)}.</p>
<p class="muted explain">The standard is a licensed document. Its text is not copied here; see page ${esc(f.page_pdf || "?")}.</p>
${d.guide ? `<section aria-labelledby="h-fg"><h2 id="h-fg">What it is and how to check</h2><p>${esc(d.guide.what_it_is)}</p><p><strong>Check</strong> (${esc(d.guide.tool)}): ${esc(d.guide.how_to_check)}</p><p><strong>Signs of an attack:</strong> ${esc(d.guide.attack_signs)}</p><p class="muted explain">Our explanation, not the standard's text.</p></section>` : ""}
${f.level === "mandatory" ? `<p><strong>Mandatory:</strong> expected on every card built to AAMVA CDS 2026, whether or not an issuer source names it.</p>` : ""}
${d.threats && d.threats.length ? `<section aria-labelledby="h-ft"><h2 id="h-ft">Threats it counters</h2><ul class="plain">${d.threats.map(t => `<li>${threatLink(t)}<br><span class="muted">${esc(t.plain_meaning)}</span></li>`).join("")}</ul></section>` : ""}
<details><summary>Row in the standard's table</summary><dl>${rows}</dl></details>${f.notes ? `<p><span class="muted">Note:</span> ${esc(f.notes)}</p>` : ""}
${matrix}
<section aria-labelledby="h-em"><h2 id="h-em">Era text matches (${d.era_matches.length})</h2>${matches}</section>
<section aria-labelledby="h-fd"><h2 id="h-fd">Findings citing this id (${d.findings.length})</h2>${finds}</section>`;
}

export function citationText(s) {
  return [s.source_id, s.title, s.url || "no URL on file", "seen " + (s.date_seen || "not recorded")].join(". ") + ".";
}

export function renderSource(d) {
  const s = d.source, c = d.cited_by;
  const lead = s.type === "lead" ? `<p class="banner">Pointer only. Not evidence.</p>` : "";
  const caps = d.captures.length ? `<ul class="plain">${d.captures.map(x => `<li class="finding"><p>Captured ${orNot(x.capture_date, "date not recorded")}. Readers: ${esc(x.reader_count)}.</p><p class="hash">SHA-256 ${orNot(x.sha256, "not recorded")}</p><p>${x.url ? link(x.url, "Captured URL") : '<span class="muted">no URL on file</span>'}</p></li>`).join("")}</ul>` : `<p class="muted">No capture on file.</p>`;
  const list = (items, fn) => items.length ? `<ul class="plain">${items.map(fn).join("")}</ul>` : `<p class="muted">None.</p>`;
  const total = c.findings.length + c.eras.length + c.coverage.length + c.era_matches.length + c.bodies.length;
  return `<p><a href="#/issuers">Back to all issuers</a></p><h1 id="view-heading" tabindex="-1">${esc(s.source_id)}</h1>${lead}
<p class="claim">${esc(s.title || "title not recorded")}</p>
<dl><dt>Publisher</dt><dd>${orNot(s.publisher, "unknown")}</dd><dt>Type</dt><dd>${orNot(s.type, "unknown")}</dd><dt>Date seen</dt><dd>${orNot(s.date_seen, "not recorded")}</dd>
<dt>Original</dt><dd>${s.url ? link(s.url, "Open the original") : '<span class="muted">no URL on file</span>'}</dd>${s.notes ? `<dt>Note</dt><dd>${esc(s.notes)}</dd>` : ""}</dl>
<p class="muted">The original may have changed since the date seen.</p>
<p><button type="button" class="button" data-copy="${esc(citationText(s))}">Copy citation</button> <span class="muted" data-copy-status role="status"></span></p>
<section aria-labelledby="h-cap"><h2 id="h-cap">Captures (${d.captures.length})</h2>${caps}</section>
<section aria-labelledby="h-cb"><h2 id="h-cb">Cited by (${total})</h2>
<h3>Findings (${c.findings.length})</h3>${list(c.findings, x => `<li>${statusBadge(x.status)} ${issuerRefs(x.issuer)} <span class="fid">${esc(x.row_id)}</span>: ${esc(x.claim)}</li>`)}
<h3>Design eras (${c.eras.length})</h3>${list(c.eras, x => `<li><a href="${eraHref(x.abbr, x.slug)}">${esc(x.abbr)}: ${esc(x.design_name || x.slug)}</a></li>`)}
<h3>Annex coverage cells (${c.coverage.length})</h3>${list(c.coverage, x => `<li><a href="${issuerHref(x.abbr)}">${esc(x.abbr)}</a> ${featureLink(x.requirement_id)}</li>`)}
<h3>Era text matches (${c.era_matches.length})</h3>${list(c.era_matches, x => `<li><a href="${eraHref(x.abbr, x.slug)}">${esc(x.abbr)} era</a> ${featureLink(x.requirement_id)}</li>`)}
<h3>Issuing bodies (${c.bodies.length})</h3>${list(c.bodies, a => `<li><a href="${issuerHref(a)}">${esc(a)}</a></li>`)}
</section>`;
}

export function flagText(rowId, reason) {
  const r = String(reason || "").replace(/\s+/g, " ").trim().slice(0, 200);
  return `flag: ${rowId}, ${r || "no reason given"}`;
}

export function renderReview(d) {
  const by = s => d.needs_review.filter(f => f.status === s);
  const opts = d.needs_review.map(f => `<option value="${esc(f.row_id)}">${esc(f.row_id)}</option>`).join("");
  const item = f => `<div class="review-item"><p class="muted">Issuer: ${issuerRefs(f.issuer)}</p>${renderFinding(f)}</div>`;
  return `<p><a href="#/issuers">Back to all issuers</a></p><h1 id="view-heading" tabindex="-1">Needs review</h1>
<p class="row-counts">${countsLine({ unconfirmed: by("unconfirmed").length, "nothing-found": by("nothing-found").length, "official-text": 0, lead: 0 })}</p>
<section aria-labelledby="h-flag"><h2 id="h-flag">Flag for review</h2>
<p class="muted">Builds a line to paste into a GitHub issue or a Kiro session. Nothing is sent or stored.</p>
<form id="flag-form" class="filters"><label for="flag-row">Finding</label><select id="flag-row">${opts}</select>
<label for="flag-reason">Reason</label><input id="flag-reason" type="text" maxlength="200" autocomplete="off">
<label for="flag-out">Line to copy</label><input id="flag-out" type="text" readonly>
<button type="button" class="button" id="flag-copy">Copy line</button><span class="muted" data-copy-status role="status"></span></form></section>
<section aria-labelledby="h-u"><h2 id="h-u">Unconfirmed (${by("unconfirmed").length})</h2>${by("unconfirmed").map(item).join("") || '<p class="muted">None.</p>'}</section>
<section aria-labelledby="h-n"><h2 id="h-n">Nothing found (${by("nothing-found").length})</h2>${by("nothing-found").map(item).join("") || '<p class="muted">None.</p>'}</section>
<section aria-labelledby="h-c"><h2 id="h-c">Capture-only assertions (${d.capture_only.length})</h2><p class="muted">${esc(d.capture_only_note)}</p></section>`;
}

export const HOSTED_SCAN_URL = "https://marshallduval.github.io/id-tray-prototype/app/#/scan";
export function renderNoScan() {
  return `<h1 id="view-heading" tabindex="-1">Scan</h1><p>This single-file copy has no scanner, because a page opened from a file cannot load the barcode decoder.</p><p>${link(HOSTED_SCAN_URL, "Open the scan view in the hosted app")}</p><p><a class="button" href="#/issuers">Open the issuer list</a></p>`;
}

// ---- Guide layer (section 19): fields, threats, features in plain words ----
export const threatLink = t => `<a href="#/threat/${esc(t.id)}">${esc(t.id)} ${esc(t.name || "")}</a>`;
const OURS = `<p class="muted explain">Our explanation, not the standard's text. Not yet reviewed by a second reader.</p>`;

export function renderGuideFeature(f, note) {
  const g = f.guide;
  return `<li class="finding"><h3>${esc(f.feature)}</h3><p class="muted">${note ? esc(note) + ". " : ""}AAMVA CDS 2026 ${featureLink(f.requirement_id)}, ${esc(f.level || "")}${f.inspection && f.inspection.length ? `, ${esc(f.inspection.join(" and "))}` : ""}</p>
${g ? `<p>${esc(g.what_it_is)}</p><p><strong>Check</strong> (${esc(g.tool)}): ${esc(g.how_to_check)}</p><p><strong>Signs of an attack:</strong> ${esc(g.attack_signs)}</p>` : ""}
${f.threats && f.threats.length ? `<p class="muted">Counters: ${f.threats.map(threatLink).join(", ")}</p>` : ""}</li>`;
}

export function renderGuide(g) {
  const groups = ["counterfeiting", "falsification", "misuse"];
  const threats = groups.map(gr => `<h3>${esc(gr[0].toUpperCase() + gr.slice(1))}</h3><ul class="plain">${g.threats.filter(t => t.group === gr && t.parent).map(t => `<li>${threatLink(t)}<br><span class="muted">${esc(t.plain_meaning)}</span></li>`).join("")}</ul>`).join("");
  const els = Object.values(g.elements).filter(e => !/^Placeholder/.test(e.plain_name));
  return `<p><a href="#/issuers">Back to all issuers</a></p><h1 id="view-heading" tabindex="-1">Guide</h1>
<p class="explain">How to read an AAMVA card and its barcode, and how to name what is wrong when something is.</p>
<section aria-labelledby="h-gt"><h2 id="h-gt">Kinds of counterfeit and forgery</h2><p class="muted explain">From the standard's threat categories. Use them to categorise a card that is not right.</p>${threats}</section>
<section aria-labelledby="h-gm"><h2 id="h-gm">Security features every card should have</h2><p class="muted">Mandatory in AAMVA CDS 2026.</p><ul class="plain">${g.mandatory.map(id => renderGuideFeature(g.features.find(f => f.requirement_id === id))).join("")}</ul></section>
<section aria-labelledby="h-ge"><h2 id="h-ge">Barcode fields (${els.length})</h2><ul class="plain">${els.map(e => `<li><a href="#/element/${esc(e.id)}">${esc(e.plain_name)}</a> <code>${esc(e.id)}</code></li>`).join("")}</ul></section>${OURS}`;
}

export function renderElement(g, id) {
  const e = g.elements[id];
  if (!e) return renderNotFound();
  const codes = g.codes[id] ? `<h2>Values</h2><dl>${Object.entries(g.codes[id]).map(([c, m]) => `<dt><code>${esc(c)}</code></dt><dd>${esc(m)}</dd>`).join("")}</dl>` : "";
  const th = e.mismatch_threats.map(t => g.threats.find(x => x.id === t)).filter(Boolean);
  return `<p><a href="#/guide">Back to the guide</a></p><h1 id="view-heading" tabindex="-1">${esc(e.plain_name)}</h1>
<p><code>${esc(id)}</code>. AAMVA CDS 2026 ${featureLink(e.requirement_id)}, page ${esc(e.page_pdf)}. In editions: ${esc(e.editions)}.</p>
<p>${esc(e.what_it_is)}</p><h2>How to read it</h2><p>${esc(e.how_to_read)}</p>${codes}
<h2>On the card</h2><p>${esc(e.card_face)}</p>${e.real_id_role ? `<h2>REAL ID</h2><p>${esc(e.real_id_role)}</p>` : ""}
${th.length ? `<h2>If the card and barcode disagree</h2><ul class="plain">${th.map(t => `<li>${threatLink(t)}<br><span class="muted">${esc(t.plain_meaning)}</span></li>`).join("")}</ul>` : ""}${OURS}`;
}

export function renderThreat(g, id) {
  const t = g.threats.find(x => x.id === id);
  if (!t) return renderNotFound();
  const subs = g.threats.filter(x => x.parent === id);
  const parent = t.parent ? g.threats.find(x => x.id === t.parent) : null;
  const byId = rid => g.features.find(f => f.requirement_id === rid);
  const signs = t.signs.map(byId).filter(Boolean);
  const counters = t.counters.map(byId).filter(Boolean).filter(f => !t.signs.includes(f.requirement_id));
  return `<p><a href="#/guide">Back to the guide</a></p><h1 id="view-heading" tabindex="-1">${esc(t.id)} ${esc(t.name)}</h1>
<p class="muted">${esc(t.group[0].toUpperCase() + t.group.slice(1))}${parent ? `, part of ${threatLink(parent)}` : ""}.${t.in_annex_b_scope === "no" ? " Outside the physical features of Annex B: found by data checks, issuer records or the person, not by the card body." : ""}</p>
<p>${esc(t.plain_meaning)}</p><h2>What it may look like</h2><p>${esc(t.what_you_might_see)}</p>
${subs.length ? `<h2>Kinds</h2><ul class="plain">${subs.map(x => `<li>${threatLink(x)}<br><span class="muted">${esc(x.plain_meaning)}</span></li>`).join("")}</ul>` : ""}
${signs.length ? `<h2>Features that show it (${signs.length})</h2><ul class="plain">${signs.map(f => renderGuideFeature(f)).join("")}</ul>` : ""}
${counters.length ? `<h2>Other features that counter it (${counters.length})</h2><p class="muted">From the standard's threat columns.</p><ul class="plain">${counters.map(f => `<li>${featureLink(f.requirement_id)} ${esc(f.feature)}</li>`).join("")}</ul>` : ""}${OURS}`;
}

const RID_TEXT = { compliant: "REAL ID compliant", not_compliant: "Not REAL ID compliant", enhanced: "Enhanced (EDL/EID), REAL ID compliant", both: "This era covers both REAL ID and non-REAL ID cards", unknown: "Not recorded" };
export function renderRealId(r) {
  const parts = [["compliant", "REAL ID card"], ["enhanced", "Enhanced card"], ["not_compliant", "Non-REAL ID card"]].filter(([k]) => r.marks[k].length)
    .map(([k, l]) => `<li><strong>${esc(l)}:</strong> ${r.marks[k].map(esc).join("; ")}</li>`).join("");
  return `<p><strong>${esc(RID_TEXT[r.status])}</strong>.</p>${parts ? `<ul class="plain">${parts}</ul>` : ""}<p class="muted">${esc(r.basis)} The barcode declares compliance in <a href="#/element/DDA">DDA</a>${r.kinds.includes("enhanced") ? ` and an enhanced card in <a href="#/element/DDO">DDO</a>` : ""}.</p>`;
}

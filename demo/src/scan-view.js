// Pure scan result logic: decoded barcode text in, explained fields and links into the data views out. No DOM, no network.
// Uses the prototype parser and era matcher, copied into scan/ by the build (project/DEMO_REDESIGN_2026-12.md 18.7),
// and the guide layer (data/guide.json, section 19). Everything is loaded before a decode, so a result makes no request.
// The decoded text is never put in a URL: every link built here is an address from the data.
import { parseAAMVA, parseDate, iso } from "./scan/js/core/aamva-parser.js";
import { matchEra } from "./scan/js/core/eras.js";
import { check } from "./scan/js/core/rules.js";
import { observation, OBS_COLUMNS } from "./scan/js/core/observation.js";
import { esc, cite } from "./views.js";

const SUBFILE_KIND = { DL: "Driver licence subfile (DL)", ID: "Identification card subfile (ID)" };
const DATE_IDS = new Set(["DBA", "DBD", "DBB", "DDB", "DDH", "DDI", "DDJ"]);
const DECLARED = {
  F: { kind: "compliant", text: "REAL ID compliant" },
  N: { kind: "not_compliant", text: "not REAL ID compliant" },
  M: { kind: "compliant", text: "materially compliant (2010-era value)" }
};
const KIND_TEXT = { compliant: "REAL ID compliant", not_compliant: "not REAL ID compliant", enhanced: "enhanced (EDL/EID), REAL ID compliant", both: "covers compliant and non-compliant cards", unknown: "REAL ID marking not recorded" };

// What a decoded value reads as, in plain words. Returns null when the raw value says it all.
export function readsAs(id, value, country, guide) {
  const v = String(value == null ? "" : value).trim();
  if (DATE_IDS.has(id)) { const d = parseDate(v, country); return d ? iso(d) + (country === "CAN" ? " (read as year, month, day)" : " (read as month, day, year)") : "not a valid date"; }
  const codes = guide.codes[id];
  if (codes && codes[v]) return codes[v];
  if (id === "DAU") { const m = /^(\d{3})\s*(in|cm)$/i.exec(v); if (m) return m[2].toLowerCase() === "in" ? `${Math.floor(+m[1] / 12)} ft ${+m[1] % 12} in` : `${+m[1]} cm`; }
  if (/^(NONE|UNAVL)$/i.test(v)) return "none or not available";
  return null;
}

// Narrow the eras that cover the issue date by what the barcode declares (section 19.1 item 2).
export function narrowEras(rows, el) {
  const dda = el.DDA ? String(el.DDA).trim().toUpperCase() : null, ddo = el.DDO ? String(el.DDO).trim() : null;
  let kept = rows, reasons = [];
  const has = (e, ...k) => !e.real_id.kinds.length || k.some(x => e.real_id.kinds.includes(x));
  if (dda === "N") { kept = kept.filter(e => has(e, "not_compliant")); reasons.push("DDA = N: the barcode declares a card that is not REAL ID compliant"); }
  else if (dda === "F" || dda === "M") { kept = kept.filter(e => has(e, "compliant", "enhanced")); reasons.push(`DDA = ${dda}: the barcode declares a REAL ID compliant card`); }
  if (ddo === "1") { kept = kept.filter(e => has(e, "enhanced")); reasons.push("DDO = 1: the barcode declares an enhanced credential"); }
  // When both a standard compliant and an enhanced era remain and the barcode has no DDO, the enhanced marking decides.
  return { rows: kept.length ? kept : rows, reasons, conflict: !kept.length && rows.length > 0, dda, ddo };
}

export function analyse(text, idx, guide) {
  const p = parseAAMVA(text);
  if (!p.header) return { ok: false, notes: p.notes };
  // The prototype's rules (dates, validity, mandatory fields, edition vs issue date) run on every decode.
  let rules = null;
  try { rules = check(text, new Date(), undefined, tablesFor(idx)); } catch { rules = null; }
  const iss = idx.iins[p.header.iin] || null;
  const kinds = p.subfiles.map(s => s.type);
  const isLicence = kinds.includes("DL") ? true : kinds.includes("ID") ? false : null;
  const country = p.el.DCG || (iss && iss.country) || null;
  const issued = parseDate(p.el.DBD, country);
  let era = { status: "none", rows: [] };
  if (iss && isLicence !== null && issued) era = matchEra(idx.eras, iss.abbr, isLicence, issued);
  const narrowed = era.rows.length ? narrowEras(era.rows, p.el) : { rows: [], reasons: [], conflict: false, dda: p.el.DDA || null, ddo: p.el.DDO || null };
  const version = idx.versions[String(+p.header.version)] || idx.versions[p.header.version] || null;
  return {
    ok: true, rules, header: p.header, issuer: iss, kinds, isLicence, country, issued, era, narrowed, version,
    elements: p.order.map(id => ({ id, value: p.el[id], guide: guide.elements[id] || null, reads: readsAs(id, p.el[id], country, guide), z: /^Z/.test(id) })),
    zIds: p.order.filter(id => /^Z/.test(id)), repaired: Boolean(p.repaired), notes: p.notes
  };
}

const threatLinks = (ids, guide) => ids.map(id => { const t = guide.threats.find(x => x.id === id); return `<a href="#/threat/${esc(id)}">${esc(id)} ${esc(t ? t.name : "")}</a>`; }).join(", ");
const threatList = (ids, guide) => `<ul class="plain threat-list">${ids.map(id => { const t = guide.threats.find(x => x.id === id); return `<li><a href="#/threat/${esc(id)}">${esc(id)} ${esc(t ? t.name : "")}</a></li>`; }).join("")}</ul>`;

function declaredBlock(a, guide) {
  const d = a.narrowed.dda, info = d && DECLARED[d];
  const dda = guide.elements.DDA;
  const what = info ? `<p><strong>The barcode declares: ${esc(info.text)}</strong> (<a href="#/element/DDA">DDA</a> = ${esc(d)}${a.narrowed.ddo === "1" ? `, <a href="#/element/DDO">DDO</a> = 1: enhanced credential` : ""}).</p>`
    : d ? `<p>DDA holds "${esc(d)}", which is not a listed value.</p>` : `<p>The barcode has no <a href="#/element/DDA">DDA</a> (REAL ID compliance) field, so it does not declare whether it is a REAL ID card.</p>`;
  return `<section aria-labelledby="h-rid"><h2 id="h-rid">REAL ID declaration</h2>${what}<p class="muted explain">${esc(dda ? dda.what_it_is : "")} It is a claim in the data, not proof.</p></section>`;
}

function marksFor(era, a) {
  const m = era.real_id.marks, d = a.narrowed.dda;
  if (d === "N") return m.not_compliant;
  if (a.narrowed.ddo === "1" || (era.real_id.kinds.includes("enhanced") && !m.compliant.length)) return m.enhanced.length ? m.enhanced : m.compliant;
  if (d === "F" || d === "M") return m.compliant.length ? m.compliant : m.enhanced;
  return [...m.compliant, ...m.enhanced, ...m.not_compliant];
}

function checksBlock(era, a, idx, guide) {
  const abbr = a.issuer.abbr;
  const marks = marksFor(era, a);
  const markHtml = marks.length
    ? `<ul class="plain">${marks.map(x => `<li class="finding"><p><strong>${esc(x)}</strong></p><p class="muted">Sources for this era:</p><ul class="cites"><li>${cite(era.source, "era source")}</li>${(era.note_sources || []).map(s => `<li>${cite(s, "named in the era notes")}</li>`).join("")}</ul></li>`).join("")}</ul>`
    : `<p>No REAL ID marking is recorded for this era. A REAL ID card carries a DHS-approved marking, usually a star in the upper right (6 CFR 37.17(n)).</p>`;
  const dda = guide.elements.DDA;
  const mismatch = `<p class="muted explain">If the card shows a different marking from the one the barcode declares, the barcode and the card disagree. Categories to consider:</p>${threatList(dda ? dda.mismatch_threats : [], guide)}`;
  const front = era.front.length ? `<ul class="plain">${era.front.map(x => `<li>${esc(x)}</li>`).join("")}</ul><p>${cite(era.source)}</p><p class="muted">Described by the issuer source; no quote on file.</p>` : `<p class="muted">No front features recorded for this era.</p>`;
  const cited = (idx.security[abbr] || []);
  const citedIds = new Set(cited.map(c => c.requirement_id));
  const fg = id => guide.features.find(f => f.requirement_id === id);
  const featItem = (f, note, sources) => `<li><details><summary><span>${esc(f.feature)}</span> <span class="muted">${esc(note)}</span></summary>
${f.guide ? `<p>${esc(f.guide.what_it_is)}</p><p><strong>Check</strong> (${esc(f.guide.tool)}): ${esc(f.guide.how_to_check)}</p><p><strong>Signs of an attack:</strong> ${esc(f.guide.attack_signs)}</p>` : ""}
${sources ? sources.map(s => `<p>${cite(s)}</p>`).join("") : ""}<p class="muted"><a href="#/feature/${esc(f.requirement_id)}">Feature ${esc(f.requirement_id)}</a>.<span class="explain"> Our explanation.</span></p></details></li>`;
  const citedHtml = cited.map(c => { const f = fg(c.requirement_id); return f ? featItem(f, "cited for this issuer", c.sources) : ""; }).join("");
  const expectedHtml = guide.mandatory.filter(id => !citedIds.has(id)).map(id => featItem(fg(id), "expected by the standard", null)).join("");
  return `<section aria-labelledby="h-chk"><h2 id="h-chk" tabindex="-1">Check on the card</h2>
<h3>REAL ID marking to expect</h3>${markHtml}${mismatch}
<h3>Front of this design</h3>${front}
<h3>Security features to check</h3><p class="muted explain">Cited: an issuer source names the feature for ${esc(a.issuer.name)}. Expected: mandatory in AAMVA CDS 2026, so a card built to it should have it even where no issuer source is on file; older designs follow older editions.</p>
<ul class="plain feature-checks">${citedHtml}${expectedHtml}</ul>
<p><a href="#/issuer/${esc(abbr.toLowerCase())}/${esc(era.slug)}">Open the design era page</a></p></section>`;
}

function eraBlock(a) {
  const iss = a.issuer, n = a.narrowed;
  const href = e => `#/issuer/${esc(iss.abbr.toLowerCase())}/${esc(e.slug)}`;
  if (a.isLicence === null) return { html: `<p class="muted">No DL or ID subfile, so no design era is matched.</p>`, era: null };
  if (!a.issued) return { html: `<p class="muted">Issue date (DBD) missing or not a valid date, so no design era is matched.</p>`, era: null };
  if (a.era.status !== "match") return { html: `<p class="muted">No design era on file covers issue date ${esc(iso(a.issued))} for this card type. See the issuer page for the eras on file.</p>`, era: null };
  const why = n.reasons.length ? `<p class="muted">Chosen by: ${n.reasons.map(esc).join("; ")}.</p>` : "";
  if (n.rows.length === 1) {
    const e = n.rows[0];
    return { html: `<p>Design era: <a href="${href(e)}">${esc(e.design_name || e.slug)}</a> (${esc(String(e.card_type).replace(/_/g, " "))}, ${esc(KIND_TEXT[e.real_id.status])}), for issue date ${esc(iso(a.issued))}.</p>${a.era.rows.length > 1 ? why : ""}`, era: e };
  }
  const conflict = n.conflict ? `<p class="err">No era on file matches what the barcode declares. All eras for the date are listed.</p>` : "";
  const decide = n.dda ? `<p class="muted">They differ in a way the barcode does not settle. Compare the card's marking with each era's.</p>` : `<p class="muted">The barcode has no DDA field, so it does not say which. Compare the card's REAL ID marking with each era's.</p>`;
  return { html: `<p>${n.rows.length} design eras cover issue date ${esc(iso(a.issued))}:</p>${why}${conflict}<ul class="plain">${n.rows.map(e => `<li><a href="${href(e)}">${esc(e.design_name || e.slug)}</a> <span class="muted">(${esc(String(e.card_type).replace(/_/g, " "))}; ${esc(KIND_TEXT[e.real_id.status])}${marksFor(e, a).length ? ": " + esc(marksFor(e, a).join("; ")) : ""})</span></li>`).join("")}</ul>${decide}`, era: null };
}

function fieldItem(e, guide) {
  const g = e.guide;
  const name = g ? g.plain_name : e.z ? "Issuer-defined field" : "Field not in the AAMVA tables";
  const body = g
    ? `<p>${esc(g.what_it_is)}</p><p><strong>How to read it:</strong> ${esc(g.how_to_read)}</p>${g.card_face && g.card_face !== "None." ? `<p><strong>On the card:</strong> ${esc(g.card_face)}</p>` : ""}${g.real_id_role ? `<p><strong>REAL ID:</strong> ${esc(g.real_id_role)}</p>` : ""}${g.mismatch_threats.length ? `<p class="muted">If the card disagrees: ${threatLinks(g.mismatch_threats, guide)}.</p>` : ""}<p class="muted">In editions: ${esc(g.editions)}. <a href="#/element/${esc(e.id)}">More about ${esc(e.id)}</a>.<span class="explain"> Our explanation.</span></p>`
    : e.z ? `<p>Fields starting with Z are defined by the issuer, not by AAMVA. Their meaning is not in the standard. Known quirks are on the issuer page under "Jurisdiction-specific fields".</p>`
    : `<p>This id is not in the AAMVA element tables we hold.</p>`;
  return `<li><details><summary><span class="fname">${esc(name)}</span> <code>${esc(e.id)}</code>${evPair(e)}</summary>${body}</details></li>`;
}

// Evidence levels (project/EVIDENCE_LEVELS_UI_2026-12.md): level 1 is the exact barcode text, level 2 is our reading of it.
// Level 1 is always shown. Level 2 appears only when we have a reading, and never replaces level 1.
function evPair(e) {
  const raw = `<span class="ev ev-raw"><span class="ev-label">In the barcode</span><span class="ev-val">${esc(e.value)}</span></span>`;
  const read = e.reads ? `<span class="ev ev-read"><span class="ev-label">We read this as</span><span class="ev-val">${esc(e.reads)}</span></span>` : "";
  return `<span class="ev-pair">${raw}${read}</span>`;
}

const KEY_FIELDS = ["DCS", "DAC", "DBB", "DBD", "DBA", "DAQ"];

// The prototype rules read these shapes: iins[iin] = [name, abbr, country], editions[version] = [published, name].
function tablesFor(idx) {
  return {
    iins: Object.fromEntries(Object.entries(idx.iins).map(([k, v]) => [k, [v.name, v.abbr, v.country]])),
    editions: Object.fromEntries(Object.entries(idx.versions).map(([k, v]) => [k, [v.edition_published, v.edition_name]]))
  };
}

// Data that fails a sanity check, shown first. A pass is silent: there is no all-clear line.
// shortcut: the prototype's expiry message names a Washington rule; that sentence is cut here. The fix belongs in the prototype rules.
const SKIP_WHAT = new Set(["Age"]);
export function failedChecks(a) {
  if (!a.rules) return [];
  return a.rules.checks.filter(c => c.level === "LOOK" && !SKIP_WHAT.has(c.what))
    .map(c => ({ what: c.what, detail: String(c.detail || "").replace(/\s*Not valid for age checks in Washington \(WAC[^)]*\)\.?/, "") }));
}
function flagsBlock(a) {
  const f = failedChecks(a);
  if (!f.length) return "";
  return `<section class="flags" aria-labelledby="h-flags"><h2 id="h-flags">Does not add up</h2><ul class="plain">${f.map(c => `<li><strong>${esc(c.what)}</strong>: ${esc(c.detail)}</li>`).join("")}</ul></section>`;
}

// How to inspect the physical card: the marking to look for, then the first cited features with the way to check each.
function inspectBlock(era, a, idx, guide) {
  if (!era) return "";
  const marks = marksFor(era, a);
  const cited = (idx.security[a.issuer.abbr] || []).map(c => guide.features.find(f => f.requirement_id === c.requirement_id)).filter(f => f && f.guide).slice(0, 3);
  const short = s => { const t = String(s || ""); return t.length > 150 ? t.slice(0, 147).replace(/\s+\S*$/, "") + "..." : t; };
  const items = [
    marks.length ? `<li>Marking: <strong>${marks.map(esc).join("; ")}</strong></li>` : "",
    ...cited.map(f => `<li><strong>${esc(f.feature)}</strong>: ${esc(short(f.guide.how_to_check))} <span class="muted">(${esc(f.guide.tool)})</span></li>`)
  ].filter(Boolean);
  if (!items.length) return "";
  return `<section class="inspect" aria-labelledby="h-insp"><h2 id="h-insp">Check on the card</h2><ul class="plain">${items.join("")}</ul></section>`;
}

// Structure-only record, the same one the prototype exports: no name, number, address or raw text; dates cut to the month.
export function anonymousRecord(a, idx, decodedFrom) {
  if (!a.ok || !a.rules) return null;
  const row = observation(a.rules, new Date(), decodedFrom, tablesFor(idx));
  return row ? OBS_COLUMNS.join(",") + "\n" + row : null;
}

// Result first (section 20.1 item 1): summary, then checks, then every field, then barcode details.
export function renderScanResult(a, idx, guide) {
  const again = `<p><button type="button" class="button" id="scan-again">Scan another</button></p>`;
  if (!a.ok) {
    return `<section aria-labelledby="h-res"><h2 id="h-res" tabindex="-1">Could not read the barcode text</h2>${again}${a.notes.map(n => `<p>${esc(n)}</p>`).join("")}<p class="muted">The text must start with an AAMVA header ("ANSI " and a 6-digit IIN).</p><p class="muted">A barcode was read, but it is not an AAMVA driver licence or state ID barcode. Work, school and some other photo IDs have none. Try the barcode on the back of a driver licence or state ID card.</p></section>`;
  }
  const h = a.header, iss = a.issuer;
  const ver = `IIN ${esc(h.iin)}. AAMVA version ${esc(h.version)}${a.version ? ` (${esc(a.version.edition_name)}, published ${esc(a.version.edition_published)})` : ", not listed in aamva_versions.csv"}; jurisdiction version ${esc(h.jurVersion)}.`;
  const eb = iss ? eraBlock(a) : { html: "", era: null };
  // The era line already links to the issuer. Without a matched era, keep one small link so the issuer view stays reachable.
  const issuerLine = !iss ? `<p>IIN ${esc(h.iin)}: not in issuers.csv. No issuer view is linked.</p>`
    : eb.era ? "" : `<p class="summary-issuer"><a href="#/issuer/${esc(iss.abbr.toLowerCase())}">${esc(iss.abbr)} issuer data</a></p>`;
  const d = a.narrowed.dda, info = d && DECLARED[d];
  const declared = info ? `<p><strong>Declares: ${esc(info.text)}</strong> (<a href="#/element/DDA">DDA</a> = ${esc(d)}${a.narrowed.ddo === "1" ? `, <a href="#/element/DDO">DDO</a> = 1` : ""})</p>`
    : `<p>No REAL ID declaration in the barcode (<a href="#/element/DDA">DDA</a> absent${d ? `; value "${esc(d)}"` : ""}).</p>`;
  const key = a.elements.filter(e => KEY_FIELDS.includes(e.id)).sort((x, y) => KEY_FIELDS.indexOf(x.id) - KEY_FIELDS.indexOf(y.id));
  const keyHtml = key.length ? `<dl class="key-fields">${key.map(e => `<div><dt>${esc(e.guide ? e.guide.plain_name : e.id)}</dt><dd>${evPair(e)}</dd></div>`).join("")}</dl>` : "";
  const legend = `<p class="ev-legend"><span class="ev ev-raw"><span class="ev-label">In the barcode</span> exact text</span> <span class="ev ev-read"><span class="ev-label">We read this as</span> our plain reading</span></p>`;
  const checks = eb.era ? checksBlock(eb.era, a, idx, guide) : "";
  const z = a.zIds.length ? `<p>Issuer-defined fields: ${a.zIds.map(esc).join(", ")}.</p>` : "";
  const flags = flagsBlock(a), inspect = inspectBlock(eb.era, a, idx, guide);
  const actions = `<p class="result-actions"><button type="button" class="button" id="scan-export">Copy anonymous record</button> <button type="button" class="button" id="scan-clear">Clear result</button></p><p class="muted export-note">This does not say a card is real. The record keeps version numbers, field ids and months. It leaves out names, numbers, addresses and the raw text. Nothing is sent.</p>`;
  return `<section aria-labelledby="h-res" class="result-summary"><h2 id="h-res" tabindex="-1" class="sr">Result</h2>
${flags}${inspect}${issuerLine}${eb.html}${declared}${legend}${keyHtml}${actions}
${a.repaired ? `<p class="muted">Field separators were missing and were repaired. Check the values.</p>` : ""}</section>
${checks}
${declaredBlock(a, guide)}
<section aria-labelledby="h-fields"><h2 id="h-fields">Decoded fields (${a.elements.length})</h2><p class="muted explain">Tap a field to see what it is, how to read it and what on the card it should agree with.</p>
<ul class="plain fields">${a.elements.map(e => fieldItem(e, guide)).join("")}</ul></section>
<section aria-labelledby="h-bar"><h2 id="h-bar">Barcode details</h2><p>${a.kinds.map(k => esc(SUBFILE_KIND[k] || "Subfile " + k)).join(", ") || "No subfile designators read."}</p><p>${ver}</p>${z}
</section>`;
}

export function renderScanShell(samples) {
  return `<h1 id="view-heading" tabindex="-1" class="scan-title">Scan an ID barcode</h1>
<div id="scan-controls">
<div class="scan-actions">
<button type="button" class="button" id="scan-camera">Scan with camera</button>
<button type="button" class="button" id="scan-stop" hidden>Stop camera</button>
<button type="button" class="button" id="scan-torch" aria-pressed="false" hidden>Turn torch on</button>
<label class="button">Take a photo<input id="scan-photo-cam" class="sr" type="file" accept="image/*" capture="environment"></label>
<label class="button">Choose a photo<input id="scan-photo" class="sr" type="file" accept="image/*"></label>
</div>
<label id="scan-zoom-label" hidden>Zoom <input id="scan-zoom" type="range"></label>
<div id="scan-cam" class="scan-cam" hidden><video id="scan-video" playsinline muted></video></div>
<details class="scan-more"><summary>Paste text or try a sample</summary>
<form id="scan-form" class="filters">
<label for="scan-text">Barcode text</label><textarea id="scan-text" rows="4" autocomplete="off" spellcheck="false"></textarea>
<button type="submit" class="button">Read pasted text</button>
<label for="scan-sample">Made-up sample</label><select id="scan-sample"><option value="">Choose a sample</option>${samples.map((s, i) => `<option value="${esc(s.key)}">Sample ${i + 1}: ${esc(s.label)}</option>`).join("")}</select>
</form></details>
</div>
<p class="muted scan-privacy">Decoded on this device. Nothing is sent or stored.</p>
<p id="scan-status" role="status" class="muted"></p>
<div id="scan-result"></div>`;
}

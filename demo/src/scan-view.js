// Pure scan result logic: decoded barcode text in, links into the data views out. No DOM, no network.
// Uses the prototype parser and era matcher, copied into scan/ by the build (project/DEMO_REDESIGN_2026-12.md 18.7).
// The decoded text is never put in a URL: every link built here is an issuer or era address from the data.
import { parseAAMVA, parseDate, NAMES, iso } from "./scan/js/core/aamva-parser.js";
import { matchEra } from "./scan/js/core/eras.js";
import { esc } from "./views.js";

const SUBFILE_KIND = { DL: "Driver licence subfile (DL)", ID: "Identification card subfile (ID)" };

// Returns a plain object so tests can check the mapping without reading HTML.
export function analyse(text, idx) {
  const p = parseAAMVA(text);
  if (!p.header) return { ok: false, notes: p.notes };
  const iss = idx.iins[p.header.iin] || null;
  const kinds = p.subfiles.map(s => s.type);
  const isLicence = kinds.includes("DL") ? true : kinds.includes("ID") ? false : null;
  const country = p.el.DCG || (iss && iss.country) || null;
  const issued = parseDate(p.el.DBD, country);
  let era = { status: "none", rows: [] };
  if (iss && isLicence !== null && issued) era = matchEra(idx.eras, iss.abbr, isLicence, issued);
  const version = idx.versions[String(+p.header.version)] || idx.versions[p.header.version] || null;
  return {
    ok: true, header: p.header, issuer: iss, kinds, isLicence, country, issued, era, version,
    elements: p.order.map(id => ({ id, name: NAMES[id] || null, value: p.el[id] })),
    zIds: p.order.filter(id => /^Z/.test(id)), repaired: Boolean(p.repaired), notes: p.notes
  };
}

export function renderScanResult(a) {
  if (!a.ok) {
    return `<section aria-labelledby="h-res"><h2 id="h-res" tabindex="-1">Could not read the barcode text</h2>${a.notes.map(n => `<p>${esc(n)}</p>`).join("")}<p class="muted">The text must start with an AAMVA header ("ANSI " and a 6-digit IIN).</p></section>`;
  }
  const h = a.header, iss = a.issuer;
  const issuerLine = iss
    ? `<p>IIN ${esc(h.iin)}: <a href="#/issuer/${esc(iss.abbr.toLowerCase())}">${esc(iss.name)} (${esc(iss.abbr)})</a></p>`
    : `<p>IIN ${esc(h.iin)}: not in issuers.csv. No issuer view is linked.</p>`;
  const ver = `AAMVA version ${esc(h.version)}${a.version ? ` (${esc(a.version.edition_name)}, published ${esc(a.version.edition_published)})` : ", not listed in aamva_versions.csv"}; jurisdiction version ${esc(h.jurVersion)}.`;
  let eraBlock;
  if (!iss) eraBlock = "";
  else if (a.isLicence === null) eraBlock = `<p class="muted">No DL or ID subfile, so no design era is matched.</p>`;
  else if (!a.issued) eraBlock = `<p class="muted">Issue date (DBD) missing or not a valid date, so no design era is matched.</p>`;
  else if (a.era.status === "match" && a.era.rows.length === 1) {
    const e = a.era.rows[0];
    eraBlock = `<p>Design era for issue date ${esc(iso(a.issued))}: <a href="#/issuer/${esc(iss.abbr.toLowerCase())}/${esc(e.slug)}">${esc(e.design_name || e.slug)}</a></p>`;
  } else if (a.era.status === "match") {
    eraBlock = `<p>${a.era.rows.length} design eras cover issue date ${esc(iso(a.issued))}. The barcode does not say which:</p><ul class="plain">${a.era.rows.map(e => `<li><a href="#/issuer/${esc(iss.abbr.toLowerCase())}/${esc(e.slug)}">${esc(e.design_name || e.slug)}</a> <span class="muted">(${esc(String(e.card_type).replace(/_/g, " "))})</span></li>`).join("")}</ul>`;
  } else {
    eraBlock = `<p class="muted">No design era on file covers issue date ${esc(iso(a.issued))} for this card type. See the issuer view for the eras on file.</p>`;
  }
  const z = a.zIds.length ? `<p>Jurisdiction elements: ${a.zIds.map(esc).join(", ")}. Known parser quirks for this issuer are on the issuer view under "Jurisdiction-specific fields".</p>` : "";
  const rows = a.elements.map(e => `<tr><th scope="row"><code>${esc(e.id)}</code></th><td>${esc(e.name || "")}</td><td>${esc(e.value)}</td></tr>`).join("");
  return `<section aria-labelledby="h-res"><h2 id="h-res" tabindex="-1">Barcode contains</h2>
${issuerLine}<p>${a.kinds.map(k => esc(SUBFILE_KIND[k] || "Subfile " + k)).join(", ") || "No subfile designators read."}</p><p>${ver}</p>
${eraBlock}${z}
${a.repaired ? `<p class="muted">Field separators were missing and were repaired. Check the values.</p>` : ""}
<p class="muted">This shows what the barcode holds and where the data lives. It does not say a card is real.</p>
<div class="table-wrap" role="region" aria-label="Decoded elements" tabindex="0"><table><caption>Decoded elements (${a.elements.length})</caption>
<thead><tr><th scope="col">Id</th><th scope="col">Name</th><th scope="col">Value</th></tr></thead><tbody>${rows}</tbody></table></div>
<p><button type="button" class="button" id="scan-clear">Clear result</button></p></section>`;
}

export function renderScanShell(samples) {
  return `<p><a href="#/">Back to all issuers</a></p><h1 id="view-heading" tabindex="-1">Scan</h1>
<p><strong>Decoded on this device. Nothing is sent or stored.</strong> The result is cleared when you leave this view.</p>
<div class="scan-actions">
<button type="button" class="button" id="scan-camera">Scan with camera</button>
<button type="button" class="button" id="scan-stop" hidden>Stop camera</button>
<button type="button" class="button" id="scan-torch" aria-pressed="false" hidden>Turn torch on</button>
<label class="button">Read a photo<input id="scan-photo" class="sr" type="file" accept="image/*"></label>
</div>
<label id="scan-zoom-label" hidden>Zoom <input id="scan-zoom" type="range"></label>
<div id="scan-cam" class="scan-cam" hidden><video id="scan-video" playsinline muted></video></div>
<p id="scan-status" role="status" class="muted"></p>
<form id="scan-form" class="filters">
<label for="scan-text">Or paste barcode text</label><textarea id="scan-text" rows="5" autocomplete="off" spellcheck="false"></textarea>
<button type="submit" class="button">Read pasted text</button>
<label for="scan-sample">Or try a made-up sample</label><select id="scan-sample"><option value="">Choose a sample</option>${samples.map((s, i) => `<option value="${esc(s.key)}">Sample ${i + 1}: ${esc(s.label)}</option>`).join("")}</select>
</form>
<div id="scan-result"></div>`;
}

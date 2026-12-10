// Pure HTML rendering helpers for check results, CA API report, raw control view, and observation export.

import { NAMES, evidenceLevel, verdict, observation, OBS_COLUMNS } from "../core/index.js";
import { caLogText } from "../verify/ca-vc.js";
import { renderFrontGuide } from "./front-guides.js";

export function esc(s) {
  return String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
}

// Developer view: show control characters as <LF>, <RS>, <CR>, <U+xxxx>, with counts, to see what a scanner app passed on.
export function ctlView(t) {
  const n = { LF: 0, RS: 0, CR: 0, other: 0 };
  const names = { 10: "LF", 30: "RS", 13: "CR" };
  const out = t.replace(/[\u0000-\u001f\u007f]/g, c => {
    const k = c.charCodeAt(0);
    const nm = names[k];
    if (nm) n[nm]++;
    else n.other++;
    return "<" + (nm || "U+" + ("000" + k.toString(16).toUpperCase()).slice(-4)) + ">" + (k === 10 ? "\n" : "");
  });
  return "Length " + t.length + " · LF " + n.LF + " · RS " + n.RS + " · CR " + n.CR + " · other control " + n.other +
    " (a well-formed AAMVA barcode has LF, RS and CR in its header)\n\n" + out;
}

export function renderResult(res, { today, decodedFrom, showCtl, tables }) {
  const v = verdict(res);
  const f = res.facts;
  let html = "";
  if (res.devDate) html += '<p class="err"><b>DEVELOPER DATE: checked as of ' + esc(res.devDate) + ', not today.</b></p>';
  // The headline distinguishes a known rule failure from a missing check.
  const vLabel = v === "PASS" ? "NO DATA ISSUES" : v;
  html += '<div class="verdict ' + (v === "PASS" ? "ok" : v === "COULD NOT CHECK" ? "cant" : "look") + '">' + vLabel + '</div>';
  if (v === "PASS") {
    html += '<p class="note verdict-sub"><b>No data issues is not validation.</b> It means the data read broke none of the rules this tool knows.</p>';
  }
  const ev = evidenceLevel(res, tables && tables.iins);
  html += '<p class="note"><b>Evidence ' + esc(ev.level) + ':</b> ' + esc(ev.text) + '. Barcode checks never prove the card or the person; check the front and the photo.</p>';
  if (f.age !== undefined) html += '<p class="big">Age ' + esc(f.age) + (f.age < 21 ? ' (UNDER 21)' : '') + ' · Expires ' + esc(f.expires) + '</p>';
  html += '<table><tr><th>Issuer</th><td>' + esc(f.issuer || "?") + '</td></tr><tr><th>Card</th><td>' + esc(f.cardType || "?") + '</td></tr>' +
    '<tr><th>Issued</th><td>' + esc(f.issued || "?") + '</td></tr><tr><th>Design date</th><td>' + esc(f.design || "?") + '</td></tr>' +
    '<tr><th>Format</th><td>' + esc(f.format || "?") + '</td></tr></table>';
  if (f.pointer) html += '<p><b>Next:</b> ' + esc(f.pointer) + '</p>';
  html += renderFrontGuide(f);

  html += '<h2 class="section-heading">Checks</h2><table>';
  const order = { LOOK: 0, CANT: 1, INFO: 2, OK: 3 };
  const label = { LOOK: "Look closer", CANT: "Could not check", INFO: "Info", OK: "OK" };
  res.checks.slice().sort((a, b) => order[a.level] - order[b.level]).forEach(c => {
    html += '<tr><td class="' + c.level + '">' + label[c.level] + '</td><td><b>' + esc(c.what) + '</b><br>' + esc(c.detail) + '</td></tr>';
  });
  html += '</table>';

  // Offer live revocation check only after a valid CA signature and while revocation is still unverified.
  const sigValid = res.checks.some(c => c.level === "OK" && c.what === "California signature: valid");
  const revUnknown = res.checks.some(c => c.what === "Revocation" && c.level === "INFO");
  if (sigValid && revUnknown) {
    html += '<div class="revocation-box">' +
      '<p><b>Signature verified.</b> You may now request a live revocation check to confirm this card has not been reported lost, stolen or cancelled.</p>' +
      '<p>This sends a network request to <b>credentials.dmv.ca.gov</b> and <b>api.credentials.dmv.ca.gov</b> (the issuer status service). <b>No barcode data is sent</b> — only the status URL embedded in the credential. The check is recorded at that server.</p>' +
      '<button type="button" id="caRevBtn">Check revocation (connects to CA DMV)</button>' +
      '</div>';
  }

  // California check report: the actual API interaction (URLs, HTTP statuses, SDK messages),
  // saveable for later when something fails at the door. No personal data.
  if (res.caLog) {
    html += '<details class="front-guide front-guide-generic"><summary>California check report (no personal data — save this if something failed)</summary>' +
      '<pre class="ca-log-pre">' + esc(caLogText(res)) + '</pre>' +
      '<button type="button" id="caLogCopy">Copy report</button>' +
      '</details>';
  }

  html += '<details><summary>All decoded fields</summary><table>';
  res.parsed.order.forEach(id => {
    html += '<tr><td>' + esc(id) + '</td><td>' + esc(NAMES[id] || "") + '</td><td>' + esc(res.parsed.el[id]) + '</td></tr>';
  });
  html += '</table></details>';

  if (showCtl) {
    html += '<h2 class="section-heading">Raw text (developer)</h2><pre class="ctl-pre">' + esc(ctlView(res.raw || "")) + '</pre>';
  }

  const obs = res.parsed && res.parsed.header ? observation(res, today, decodedFrom, tables) : null;
  if (obs) {
    html += '<details><summary>Anonymous observation for the open dataset</summary>' +
      '<p class="note">Structure only: issuer number, versions, field names present, design date, compliance code, issue month, validity years. ' +
      'No name, address, birth date, ID number or barcode text. Nothing is sent: copy it yourself if you want to share it.</p>' +
      '<textarea id="obsText" readonly class="obs-textarea">' + esc(OBS_COLUMNS.join(",") + "\n" + obs) + '</textarea>' +
      '<button type="button" id="obsCopy">Copy observation</button></details>';
  }

  // JSON download buttons (PII-free; shown whenever a check result is rendered)
  html += '<div class="download-bar">' +
    '<button type="button" id="dlReport">Download report (JSON)</button>' +
    '<button type="button" id="dlSession">Download session log (JSONL)</button>' +
    '</div>';

  return { html, hasObs: Boolean(obs), hasRevBtn: sigValid && revUnknown, hasCaLog: Boolean(res.caLog) };
}

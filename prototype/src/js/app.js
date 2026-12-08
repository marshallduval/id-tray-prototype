// SIGCHECK-START (California ZCE signature with the official SDK, offline; tested by test-ca-signature.js; not part of the CORE block)
// The SDK (global cadmvVerify, from <script id="ca-sdk">) fetches the issuer's did.json through the global fetch. We answer that one URL from
// the embedded snapshot and reject everything else, so nothing leaves the page. Status (revocation) is never requested.
// After a valid signature the user may request a live revocation check; that fires caCheckRevocation() which lifts the guard for that one call.
var CA_PROD = { mode:"prod", didUrl:"https://credentials.dmv.ca.gov/.well-known/did.json", date:"2026-11-25", sha256:"598ECE6C34569CEC625A9B2294F347005CEB822A8AB80B317907C5C2317DFE28" };
// A textarea turns every carriage return into a newline; the signature covers the original bytes, so put the CRs back
// (after the header's control characters and at the end of each subfile, positions taken from the subfile designators).
function caRestore(t){
  var m = /ANSI \d{10}(\d{2})/.exec(t);
  if (!m) return t;
  var a = t.split(""), base = m.index - 4, n = +m[1], k, d, pos;
  if (a[m.index-1] === "\n" && a[m.index-2] === "\u001e") a[m.index-1] = "\r";
  for (k = 0; k < n; k++) {
    d = /^[A-Z]{2}(\d{4})(\d{4})$/.exec(t.slice(m.index+17+10*k, m.index+27+10*k));
    pos = d ? base + +d[1] + +d[2] - 1 : -1;
    if (pos > 0 && a[pos] === "\n") a[pos] = "\r";
  }
  return a.join("");
}
function caApplies(res){
  var iss = res.parsed && res.parsed.header && IINS[res.parsed.header.iin];
  return !!iss && iss[1] === "CA" && !res.parsed.repaired && caIsVc(res.parsed.el && res.parsed.el.ZCE);
}
// Load the SDK into memory only on first need (opt-in box ticked and a California VC Barcode present).
// It runs as an inline script, which the page's CSP ('unsafe-inline') already allows; no network.
function caLoad(){
  if (typeof globalThis.cadmvVerify === "function") return true;
  var src = document.getElementById("ca-sdk");
  if (!src) return false;
  var s = document.createElement("script");
  s.textContent = src.textContent;
  document.head.appendChild(s);
  return typeof globalThis.cadmvVerify === "function";
}
// Map the SDK's answer to check rows. Only an SDK "Invalid signature." counts as invalid; anything else is "could not check".
function caRows(r, err, cfg){
  var snap = "Key snapshot dated " + cfg.date + ".", why, rows = [];
  var errs = r && r.error && r.error.cause && r.error.cause.errors;
  if (r && r.valid) {
    var vm = r.debug && r.debug.credential && r.debug.credential.proof && r.debug.credential.proof.verificationMethod;
    rows.push({ level:"OK", what:"California signature: valid", detail:snap+" Signed with the California DMV key"+(vm ? " "+String(vm).replace(/^.*#/, "") : "")+". Covers the data fields named in the barcode; the photo and the card print are not signed." });
  } else if (errs && errs.some(function(e){ return e && e.message === "Invalid signature."; })) {
    rows.push({ level:"LOOK", what:"California signature: invalid", detail:snap+" The signature does not match the barcode data. The data was changed, or the scanner app changed the text. Scan again with another app." });
  } else {
    why = err ? (err.message || String(err)) : r && r.error ? r.error.message + (r.error.cause && r.error.cause.message ? " (" + r.error.cause.message + ")" : "") : "No signature result.";
    rows.push({ level:"CANT", what:"California signature: could not check", detail:snap+" "+why+". The signing key may be newer than this page's key list, or the barcode text is incomplete." });
  }
  // Revocation row: live result when revocationChecked is set, otherwise note that it was not checked.
  // With verifyStatus:true the SDK returns r.valid===true only when BOTH the signature and the status
  // bitstring verify (bit 0 = not revoked). A revoked card and an unreachable/unverifiable status list
  // both give verified:false, so the failure wording must stay honest about both causes.
  if (cfg.revocationChecked) {
    if (r && r.valid) {
      rows.push({ level:"OK", what:"Revocation", detail:"Live check (credentials.dmv.ca.gov): signature and status list verified; the card is not marked revoked at this time." });
    } else {
      rows.push({ level:"LOOK", what:"Revocation", detail:"Live check: the card's status did not verify. Either its revocation bit is set (reported lost, stolen or cancelled) or the status service did not answer or its list did not verify. Do not accept on this check alone." });
    }
  } else {
    rows.push({ level:"INFO", what:"Revocation", detail:"Revocation not checked (offline)." });
  }
  return rows;
}
// Start a CA interaction log. Contains only: time, mode, URLs fetched with HTTP statuses,
// SDK error messages, and verification booleans. Never any barcode data or personal fields.
function caNewLog(cfg){
  return { time:new Date().toISOString(), mode:cfg.mode, fetches:[], verified:null, error:null, note:"no barcode data was sent; URLs are issuer status endpoints only" };
}
// verify = the SDK's verify function; did = did.json text; revocation = true to allow live status check.
// Resolves to check rows (with .log = interaction log); never rejects.
async function caSigCheck(text, cfg, did, verify, revocation){
  var realFetch = globalThis.fetch, r = null, err = null, log = caNewLog(cfg);
  if (typeof verify !== "function") {
    log.error = "The signature library did not load";
    var rows0 = caRows(null, new Error(log.error), cfg); rows0.log = log; return rows0;
  }
  if (!revocation) {
    // Offline mode: intercept fetch and answer only the DID document from the embedded snapshot.
    // Everything else is blocked; no network contact is made.
    globalThis.fetch = function(input){
      var u = String(input && input.url ? input.url : input);
      if (u === cfg.didUrl) { log.fetches.push({ url:u, status:200, source:"embedded snapshot" }); return Promise.resolve(new Response(did, { status:200, headers:{ "content-type":"application/json" } })); }
      log.fetches.push({ url:u, blocked:true });
      return Promise.reject(new Error("Blocked: no network access (" + u + ")"));
    };
  } else {
    // Live mode: pass fetch through to the network but log every request and status,
    // so a failure at the door can be saved and examined later. The SDK's own host
    // allowlist (credentials.dmv.ca.gov, api.credentials.dmv.ca.gov) applies.
    globalThis.fetch = function(){
      var u = String(arguments[0] && arguments[0].url ? arguments[0].url : arguments[0]);
      return realFetch.apply(this, arguments).then(function(res){
        log.fetches.push({ url:u, status:res.status });
        return res;
      }, function(e){
        log.fetches.push({ url:u, error:String(e && e.message || e) });
        throw e;
      });
    };
  }
  try { r = await verify({ data:caRestore(text), mode:cfg.mode, requireVcb:true, verifyStatus:!!revocation, debug:true }); }
  catch (e) { err = e; }
  finally { globalThis.fetch = realFetch; }
  log.verified = !!(r && r.valid);
  if (err) log.error = err.message || String(err);
  else if (r && r.error) log.error = r.error.message + (r.error.cause && r.error.cause.errors ? " (" + r.error.cause.errors.map(function(e){ return e && e.message; }).join("; ") + ")" : "");
  var rows = caRows(r, err, Object.assign({}, cfg, { revocationChecked: !!revocation }));
  rows.log = log;
  return rows;
}
// Replace the CORE placeholder row ("Present. Not verified") with the real result.
function caMerge(res, rows){
  res.checks = res.checks.filter(function(c){ return c.what !== "California signed barcode (ZCE)"; }).concat(rows);
  if (rows && rows.log) res.caLog = rows.log; // interaction log for display and saving
}
// On-demand live revocation check. Called when the user clicks "Check revocation" after a valid signature,
// or automatically when the developer opt-in (revCA) is ticked. Replaces only the revocation row, then redraws.
var caRevChecking = false;
function caCheckRevocation(res){
  if (caRevChecking) return;
  caRevChecking = true;
  var btn = document.getElementById("caRevBtn");
  if (btn) { btn.disabled = true; btn.textContent = "Checking…"; }
  caSigCheck(res.raw, CA_PROD, document.getElementById("ca-did").textContent, globalThis.cadmvVerify, true)
    .then(function(rows){
      caRevChecking = false;
      // Replace only the revocation row; keep the existing signature row. Carry the live log.
      var revRow = rows.find(function(r){ return r.what === "Revocation"; });
      if (revRow) {
        res.checks = res.checks.filter(function(c){ return c.what !== "Revocation"; }).concat([revRow]);
      }
      if (rows.log) { res.caLog = res.caLog || {}; res.caLog.live = rows.log; }
      draw(res);
    });
}
// SIGCHECK-END
var $ = function(id){ return document.getElementById(id); };
function esc(s){ return String(s).replace(/[&<>"]/g, function(c){ return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]; }); }
// Load reference tables from embedded JSON (issuers, aamva_versions, issuer_signatures).
// Must run before the first check() call.
initData();
var showSeq = 0, ERAS = null;
// Session log: accumulates one entry per scan; cleared on page load.
var sessionLog = [], SESSION_TS = (function(){
  var d = new Date();
  function p2(n){ return (n<10?"0":"")+n; }
  return d.getUTCFullYear()+""+p2(d.getUTCMonth()+1)+""+p2(d.getUTCDate())+"-"+p2(d.getUTCHours())+p2(d.getUTCMinutes())+p2(d.getUTCSeconds());
})();
// Build the PII-free JSON report object from a check result.
function buildReport(res){
  var p = res.parsed, H = p && p.header, E = p ? p.el : {};
  var country = (H && IINS[H.iin]) ? IINS[H.iin][2] : (E.DCG || null);
  var dateCountry = country || "USA";
  var iss_d = H ? parseDate(E.DBD, dateCountry) : null;
  var exp = H ? parseDate(E.DBA, dateCountry) : null;
  var rev = H ? parseDate(E.DDB, dateCountry) : null;
  var issuerAbbr = (H && IINS[H.iin]) ? IINS[H.iin][1] : "UNKNOWN";
  var v = verdict(res);
  var ev = evidenceLevel(res);
  // ca_signature field
  var caField = "not_checked";
  res.checks.forEach(function(c){
    if (c.what === "California signature: valid") caField = "valid";
    else if (c.what === "California signature: invalid") caField = "invalid";
    else if (c.what === "California signature: could not check") caField = "not_checked";
    else if (c.what === "California signed barcode missing") caField = "not_checked";
  });
  if (issuerAbbr !== "CA") caField = "not_applicable";
  var flags = res.checks.filter(function(c){ return c.level === "LOOK" || c.level === "CANT"; }).map(function(c){ return c.what; });
  return {
    tool_version: "prototype",
    generated_at: new Date().toISOString(),
    issuer: issuerAbbr,
    aamva_version: H ? (+H.version || null) : null,
    issue_year: iss_d ? iss_d.getUTCFullYear() : null,
    issue_month: iss_d ? iss_d.getUTCMonth()+1 : null,
    expiry_year: exp ? exp.getUTCFullYear() : null,
    ddb_year: rev ? rev.getUTCFullYear() : null,
    ddb_month: rev ? rev.getUTCMonth()+1 : null,
    verdict: v === "PASS" ? "NO DATA ISSUES" : v === "LOOK CLOSER" ? "LOOK CLOSER" : "COULD NOT CHECK",
    flags: flags,
    evidence_level: ev.level,
    ca_signature: caField,
    notes: ""
  };
}
// Trigger a file download in the browser.
function downloadFile(filename, text, mime){
  var blob = new Blob([text], { type: mime || "application/json" });
  var url = URL.createObjectURL(blob);
  var a = document.createElement("a"); a.href = url; a.download = filename;
  document.body.appendChild(a); a.click();
  setTimeout(function(){ document.body.removeChild(a); URL.revokeObjectURL(url); }, 1000);
}
// Timestamp string for filenames: YYYYMMDD-HHMMSS local time.
function fileTs(){
  var d = new Date();
  function p2(n){ return (n<10?"0":"")+n; }
  return d.getFullYear()+""+p2(d.getMonth()+1)+""+p2(d.getDate())+"-"+p2(d.getHours())+p2(d.getMinutes())+p2(d.getSeconds());
}
function designEras(){
  if (!ERAS) { try { ERAS = JSON.parse(document.getElementById("design-eras").textContent); } catch (e) { ERAS = []; } }
  return ERAS;
}
// Developer date: lets the same barcode be re-checked "as of" another day. Empty = real today.
function devToday(){
  var v = $("devToday").value, m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  return m ? new Date(Date.UTC(+m[1], +m[2]-1, +m[3])) : null;
}
function show(){
  var text = exactText || $("raw").value, today = devToday(), res = check(text, today || undefined, designEras()), seq = ++showSeq;
  res.raw = text;
  if (today) res.devDate = iso(today);
  draw(res);
  // California VC Barcode present: load the SDK (first time only), check offline, replace the placeholder row.
  // The library is never loaded for any other card. Developers can skip it.
  if (caApplies(res) && !$("skipCA").checked) {
    if (!caLoad()) { caMerge(res, caRows(null, new Error("The signature library did not load"), CA_PROD)); draw(res); return; }
    caSigCheck(text, CA_PROD, $("ca-did").textContent, globalThis.cadmvVerify, false).then(function(rows){
      if (seq === showSeq) {
        caMerge(res, rows); draw(res);
        // Developer opt-in (revCA): auto-request the live revocation check once the signature verified.
        var sigValid = rows.some(function(r){ return r.level === "OK" && r.what === "California signature: valid"; });
        var revUnknown = rows.some(function(r){ return r.what === "Revocation" && r.level === "INFO"; });
        if (sigValid && revUnknown && $("revCA") && $("revCA").checked) caCheckRevocation(res);
      }
    });
  }
}
function draw(res){
  var v = verdict(res), f = res.facts, html = "";
  if (res.devDate) html += '<p class="err"><b>DEVELOPER DATE: checked as of '+esc(res.devDate)+', not today.</b></p>';
  // The headline distinguishes a known rule failure from a missing check.
  var vLabel = v === "PASS" ? "NO DATA ISSUES" : v;
  html += '<div class="verdict '+(v==="PASS"?"ok":v==="COULD NOT CHECK"?"cant":"look")+'">'+vLabel+'</div>';
  if (v === "PASS") html += '<p class="note" style="margin:-6px 0 10px"><b>No data issues is not validation.</b> It means the data read broke none of the rules this tool knows.</p>';
  var ev = evidenceLevel(res);
  html += '<p class="note"><b>Evidence '+esc(ev.level)+':</b> '+esc(ev.text)+'. Barcode checks never prove the card or the person; check the front and the photo.</p>';
  if (f.age !== undefined) html += '<p class="big">Age '+esc(f.age)+(f.age<21?' (UNDER 21)':'')+' · Expires '+esc(f.expires)+'</p>';
  html += '<table><tr><th>Issuer</th><td>'+esc(f.issuer||"?")+'</td></tr><tr><th>Card</th><td>'+esc(f.cardType||"?")+'</td></tr>'+
    '<tr><th>Issued</th><td>'+esc(f.issued||"?")+'</td></tr><tr><th>Design date</th><td>'+esc(f.design||"?")+'</td></tr>'+
    '<tr><th>Format</th><td>'+esc(f.format||"?")+'</td></tr></table>';
  if (f.pointer) html += '<p><b>Next:</b> '+esc(f.pointer)+'</p>';
  var isWA = f.issuerAbbr === "WA" || (f.issuer && f.issuer.indexOf("Washington") !== -1);
  if (isWA) {
    html += '<details open class="front-guide">' +
      '<summary>Washington ID Front-Check Guide</summary>' +
      '<ul>' +
      '<li>Compare the exact card type and design with the Washington DOL design guide. Markings vary by card type and design era; a star or its absence alone is not a counterfeit finding.</li>' +
      '<li>Use issuer-published design examples for comparison. This tool does not verify physical features, material, or card authenticity.</li>' +
      '</ul>' +
      '<p class="note" style="margin:4px 0 0">Full guide: <code>guides/WA_FRONT_CHECK.md</code> · Issuer: <a href="https://dol.wa.gov/driver-licenses-and-permits/driver-license-designs" target="_blank" rel="noopener" style="color:var(--primary)">WA DOL Design Guide</a></p>' +
      '</details>';
  } else {
    html += '<details class="front-guide front-guide-generic">' +
      '<summary>Issuer-specific front-check guidance</summary>' +
      '<ul>' +
      '<li>Physical features differ by issuer, card type, and design era. Use the issuing authority’s documented examples rather than generic material, sound, UV, or magnification rules.</li>' +
      '<li>A feature mismatch should prompt comparison with an authoritative issuer reference; this prototype cannot authenticate the physical card.</li>' +
      '</ul>' +
      '</details>';
  }
  html += '<h2 style="font-size:1rem">Checks</h2><table>';
  var order = { LOOK:0, CANT:1, INFO:2, OK:3 }, label = { LOOK:"Look closer", CANT:"Could not check", INFO:"Info", OK:"OK" };
  res.checks.slice().sort(function(a,b){ return order[a.level]-order[b.level]; }).forEach(function(c){
    html += '<tr><td class="'+c.level+'">'+label[c.level]+'</td><td><b>'+esc(c.what)+'</b><br>'+esc(c.detail)+'</td></tr>';
  });
  html += '</table>';
  // Offer live revocation check only after a valid CA signature and while revocation is still unverified.
  var sigValid = res.checks.some(function(c){ return c.level === "OK" && c.what === "California signature: valid"; });
  var revUnknown = res.checks.some(function(c){ return c.what === "Revocation" && c.level === "INFO"; });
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
      '<pre style="white-space:pre-wrap;font-size:.75rem;user-select:text">' + esc(caLogText(res)) + '</pre>' +
      '<button type="button" id="caLogCopy">Copy report</button>' +
      '</details>';
  }
  html += '<details><summary>All decoded fields</summary><table>';
  res.parsed.order.forEach(function(id){ html += '<tr><td>'+esc(id)+'</td><td>'+esc(NAMES[id]||"")+'</td><td>'+esc(res.parsed.el[id])+'</td></tr>'; });
  html += '</table></details>';
  if ($("showCtl").checked) html += '<h2 style="font-size:1rem">Raw text (developer)</h2><pre style="white-space:pre-wrap;word-break:break-all;font-size:.75rem">' + esc(ctlView(res.raw || "")) + '</pre>';
  var obs = res.parsed && res.parsed.header ? observation(res, devToday() || undefined, decodedFrom) : null;
  if (obs) html += '<details><summary>Anonymous observation for the open dataset</summary>' +
    '<p class="note">Structure only: issuer number, versions, field names present, design date, compliance code, issue month, validity years. ' +
    'No name, address, birth date, ID number or barcode text. Nothing is sent: copy it yourself if you want to share it.</p>' +
    '<textarea id="obsText" readonly style="min-height:4rem">' + esc(OBS_COLUMNS.join(",") + "\n" + obs) + '</textarea>' +
    '<button type="button" id="obsCopy">Copy observation</button></details>';
  // JSON download buttons (PII-free; shown only when a result is available)
  html += '<div class="download-bar" style="margin:12px 0;display:flex;gap:8px;flex-wrap:wrap">' +
    '<button type="button" id="dlReport">Download report (JSON)</button>' +
    '<button type="button" id="dlSession">Download session log (JSONL)</button>' +
    '</div>';
  $("out").innerHTML = html;
  caRevChecking = false;
  if (obs) $("obsCopy").onclick = function(){
    var t = $("obsText"); t.select();
    var done = function(){ camMsg("Observation copied. Nothing was sent."); };
    if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(t.value).then(done, function(){ document.execCommand("copy"); done(); });
    else { document.execCommand("copy"); done(); }
  };
  var revBtn = document.getElementById("caRevBtn");
  if (revBtn) revBtn.onclick = function(){ caCheckRevocation(res); };
  var logBtn = document.getElementById("caLogCopy");
  if (logBtn) logBtn.onclick = function(){
    var done = function(){ camMsg("Report copied. Nothing else was sent."); };
    if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(caLogText(res)).then(done, function(){ done(); });
    else { var r = document.createRange(); r.selectNodeContents(document.body); done(); }
  };
  // Build report now and append to session log
  var report = buildReport(res);
  sessionLog.push(report);
  var dlReport = document.getElementById("dlReport");
  if (dlReport) dlReport.onclick = function(){
    downloadFile("id-check-report-"+fileTs()+".json", JSON.stringify(buildReport(res), null, 2), "application/json");
  };
  var dlSession = document.getElementById("dlSession");
  if (dlSession) dlSession.onclick = function(){
    var jsonl = sessionLog.map(function(r){ return JSON.stringify(r); }).join("\n") + "\n";
    downloadFile("id-check-log-"+SESSION_TS+".jsonl", jsonl, "application/x-ndjson");
  };
}
// Plain-text report of the California API interaction. Structure only: URLs, HTTP statuses,
// SDK messages, booleans. Never names, dates, or any decoded card field.
function caLogText(res){
  var parts = [];
  function emit(tag, log){
    parts.push("[" + tag + "] " + (log.time || "") + "  mode:" + (log.mode || "?"));
    (log.fetches || []).forEach(function(f){
      parts.push("  fetch: " + f.url + " -> " + (f.blocked ? "blocked (offline mode)" : (f.status !== undefined ? "HTTP " + f.status : "error: " + (f.error || "?"))) + (f.source ? "  (served from " + f.source + ")" : ""));
    });
    parts.push("  verified: " + log.verified);
    if (log.error) parts.push("  error: " + log.error);
  }
  if (res.caLog) {
    if (res.caLog.fetches || res.caLog.time) emit("signature:offline", res.caLog);
    if (res.caLog.live) emit("revocation:live", res.caLog.live);
  }
  parts.push("no barcode data or personal fields appear in this report; the URLs are issuer status endpoints");
  return parts.join("\n");
}
// Developer view: show control characters as <LF>, <RS>, <CR>, <U+xxxx>, with counts, to see what a scanner app passed on.
function ctlView(t){
  var n = { LF:0, RS:0, CR:0, other:0 }, names = { 10:"LF", 30:"RS", 13:"CR" };
  var out = t.replace(/[\u0000-\u001f\u007f]/g, function(c){
    var k = c.charCodeAt(0), nm = names[k];
    if (nm) n[nm]++; else n.other++;
    return "<" + (nm || "U+" + ("000" + k.toString(16).toUpperCase()).slice(-4)) + ">" + (k === 10 ? "\n" : "");
  });
  return "Length " + t.length + " · LF " + n.LF + " · RS " + n.RS + " · CR " + n.CR + " · other control " + n.other +
    " (a well-formed AAMVA barcode has LF, RS and CR in its header)\n\n" + out;
}
$("go").onclick = show;
// Exact text from the in-page scanner or photo. A textarea changes CR to LF, so the exact text is kept here
// and used until the user edits the box.
var exactText = null, decodedFrom = "paste";
$("raw").addEventListener("input", function(){ exactText = null; decodedFrom = "paste"; });
$("clear").onclick = function(){
  stopCamera(); camMsg(""); exactText = null; $("raw").value = ""; $("out").innerHTML = "";
  $("sample").value = ""; if ($("quickSample")) $("quickSample").value = "";
};
$("sample").onchange = function(){
  if (this.value) {
    if ($("quickSample")) $("quickSample").value = this.value;
    exactText = SAMPLES[this.value]; decodedFrom = "test"; $("raw").value = exactText; show();
  }
};
if ($("quickSample")) {
  $("quickSample").onchange = function(){
    if (this.value) {
      $("sample").value = this.value;
      $("sample").onchange();
    }
  };
}

// DECODE-START (decoder glue; tested by test-decoder.js; not part of the CORE block)
var zxP = null;
function zxReady(){
  if (!zxP) {
    var bin = atob(document.getElementById("zx-wasm").textContent.replace(/\s+/g, ""));
    var u = new Uint8Array(bin.length);
    for (var i=0; i<bin.length; i++) u[i] = bin.charCodeAt(i);
    // wasmBinary: no fetch. locateFile returns the bare name so the default CDN address is never built.
    zxP = ZXingWASM.prepareZXingModule({ overrides:{ wasmBinary:u.buffer, locateFile:function(f){ return f; } }, fireImmediately:true });
  }
  return zxP;
}
// ImageData-like {data,width,height} -> decoded text (string, unchanged) or null.
function zxDecode(img){
  return zxReady().then(function(){
    // Set explicitly (these match zxing-cpp defaults today): rotate and invert help with tilted,
    // upside-down and light-on-dark images; downscale helps with large photos.
    return ZXingWASM.readBarcodes(img, { formats:["PDF417"], textMode:"Plain", tryHarder:true, tryRotate:true,
      tryInvert:true, tryDownscale:true, binarizer:"LocalAverage", maxNumberOfSymbols:1 });
  }).then(function(r){ return r.length ? r[0].text : null; });
}
// zxing-cpp reads PDF417 only up to about 2-3 degrees of tilt in our tests (2026-11-25).
// So we also try the image turned back by small angles. Plain JS, nearest-neighbour, white fill.
function rotateImage(img, deg){
  var a = deg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a), w = img.width, h = img.height;
  var out = new Uint8ClampedArray(w * h * 4).fill(255), d = img.data, cx = w / 2, cy = h / 2;
  for (var y = 0; y < h; y++) for (var x = 0; x < w; x++) {
    var dx = x - cx, dy = y - cy;
    var sx = Math.round(c * dx + s * dy + cx), sy = Math.round(-s * dx + c * dy + cy);
    if (sx >= 0 && sx < w && sy >= 0 && sy < h) {
      var i = (sy * w + sx) * 4, o = (y * w + x) * 4;
      out[o] = d[i]; out[o+1] = d[i+1]; out[o+2] = d[i+2];
    }
  }
  return { data:out, width:w, height:h };
}
var TILTS = [0, -3, 3, -6, 6, -9, 9, -12, 12, -15, 15, -18, 18];
// Try every angle in turn (photo path). Returns text or null.
function zxDecodeTilted(img){
  var i = 0;
  function next(){
    if (i >= TILTS.length) return Promise.resolve(null);
    var deg = TILTS[i++];
    return zxDecode(deg ? rotateImage(img, deg) : img).then(function(t){ return t || next(); });
  }
  return next();
}
// DECODE-END

// =========================================================================
// PIPELINE & HARDWARE DECOUPLING ARCHITECTURE
//
// The pipeline separates 4 core responsibilities:
// 1. Hardware / Media Acquisition:
//    - CameraSource: getUserMedia, continuous autofocus, torch, zoom
//    - PhotoSource: File picker, createImageBitmap
// 2. Recognition Engines (Extensible & Interchangeable):
//    - Android/Chrome Native Engine: BarcodeDetector API (hardware-accelerated)
//    - Bundled Open Source Engine: zxing-wasm / zxing-cpp multi-tilt sweep
//    - [Extensible slot]: iOS Vision framework / Open-source Front OCR
// 3. Normalized Ingestion Layer:
//    - ingestData(): Agnostic intake of raw text regardless of origin
// 4. Domain & Verification Engine:
//    - check(), parseAAMVA(), verdict(), evidenceLevel(), caSigCheck()
// =========================================================================

function triggerHaptic(ms){
  if (typeof navigator.vibrate === "function") {
    try { navigator.vibrate(ms || 50); } catch (e) {}
  }
}

function playScanBeep(){
  try {
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    var ctx = new AC();
    var osc = ctx.createOscillator(), gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(1760, ctx.currentTime);
    gain.gain.setValueAtTime(0.12, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.08);
    osc.connect(gain); gain.connect(ctx.destination);
    osc.start(); osc.stop(ctx.currentTime + 0.08);
  } catch (e) {}
}

// Normalized Data Ingestion: Completely agnostic to where data came from
function ingestData(text, meta){
  if (!text) return;
  exactText = text;
  decodedFrom = (meta && meta.source) || "paste";
  $("raw").value = text;
  if (meta && meta.source === "camera") {
    camMsg("Barcode read (" + text.length + " characters via " + (meta.engine || "decoder") + "). Camera stopped.");
    triggerHaptic(60);
    playScanBeep();
  } else if (meta && meta.source === "photo") {
    camMsg("Barcode read from photo (" + text.length + " characters via " + (meta.engine || "decoder") + "). Photo discarded.");
    triggerHaptic(40);
    playScanBeep();
  }
  show();
}

var cam = { stream:null, timer:null, busy:false, native:null, track:null, torchOn:false, torchError:false, tilt:0 };
function camMsg(t, err){ $("camMsg").textContent = t; $("camMsg").className = err ? "err" : "note"; }

function setTorch(enabled){
  if (!cam.track) return Promise.resolve(false);
  return cam.track.applyConstraints({ advanced:[{ torch:enabled }] }).then(function(){
    cam.torchOn = enabled;
    cam.torchError = false;
    $("torch").textContent = enabled ? "Turn torch off" : "Turn torch on";
    $("torch").setAttribute("aria-pressed", enabled ? "true" : "false");
    return true;
  }).catch(function(){
    cam.torchError = true;
    cam.torchOn = !enabled;
    $("torch").textContent = cam.torchOn ? "Turn torch off" : "Turn torch on";
    $("torch").setAttribute("aria-pressed", cam.torchOn ? "true" : "false");
    return false;
  });
}

function stopCamera(){
  if (cam.timer) clearInterval(cam.timer);
  cam.timer = null; cam.busy = false;
  if (cam.stream) cam.stream.getTracks().forEach(function(t){ t.stop(); });
  cam.stream = null; cam.track = null; cam.torchOn = false; cam.torchError = false;
  $("video").srcObject = null;
  $("cam").hidden = true; $("stopScan").hidden = true; $("torch").hidden = true; $("zoomLbl").hidden = true; $("scan").hidden = false;
  $("torch").disabled = false; $("torch").textContent = "Turn torch on"; $("torch").setAttribute("aria-pressed", "false");
}

function found(text){
  stopCamera();
  ingestData(text, { source:"camera", engine: cam.native ? "Android native BarcodeDetector" : "bundled zxing-wasm" });
}

function startCamera(){
  if (!window.isSecureContext || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    camMsg("The camera needs a secure page (https or localhost). Serve this folder with: python -m http.server 8000 --bind 127.0.0.1 and open http://localhost:8000/barcode-check.html. A phone cannot reach a laptop's localhost: use Chrome on the laptop, or put this file on the phone and open it as a local file, or serve it over https. You can still paste text from a scanner app in Developer options.", true);
    return;
  }
  camMsg("Starting camera...");
  // Prioritize high-resolution rear camera for Android Chrome barcode density
  navigator.mediaDevices.getUserMedia({
    video:{ facingMode:{ ideal:"environment" }, width:{ ideal:1920, max:2560 }, height:{ ideal:1080, max:1440 } },
    audio:false
  }).then(function(stream){
    cam.stream = stream; cam.track = stream.getVideoTracks()[0];
    var v = $("video"); v.srcObject = stream;
    $("cam").hidden = false; $("stopScan").hidden = false; $("scan").hidden = true;
    $("cam").scrollIntoView({ behavior: "smooth", block: "start" });
    var caps = cam.track.getCapabilities ? cam.track.getCapabilities() : {};
    $("torch").hidden = !caps.torch;
    // Android continuous autofocus (crucial for dense PDF417 macro distances)
    if (caps.focusMode && caps.focusMode.indexOf("continuous") >= 0) {
      cam.track.applyConstraints({ advanced:[{ focusMode:"continuous" }] }).catch(function(){});
    }
    if (caps.zoom && caps.zoom.max > caps.zoom.min) {
      var z = $("zoom"); z.min = caps.zoom.min; z.max = Math.min(caps.zoom.max, 8); z.step = caps.zoom.step || 0.1;
      var cur = cam.track.getSettings ? cam.track.getSettings().zoom : null; z.value = cur || caps.zoom.min;
      $("zoomLbl").hidden = false;
    }
    return v.play().then(function(){
      if (!caps.torch) return;
      $("torch").disabled = true;
      return setTorch(true).then(function(){ $("torch").disabled = false; });
    });
  }).then(function(){
    return pickDecoder();
  }).then(function(){
    camMsg("Point camera at the barcode on the back of the card. Hold steady, fill the reticle, avoid glare."+
      (cam.torchError ? " Torch could not be enabled; scanning continues without it." : (cam.torchOn ? " Torch is on." : "")), cam.torchError);
    cam.timer = setInterval(tick, 160);
  }).catch(function(e){
    stopCamera();
    var n = e && e.name;
    camMsg(n === "NotAllowedError" || n === "SecurityError" ? "Camera permission was refused. Allow the camera for this page in the browser's site settings, then try again." :
           n === "NotFoundError" || n === "OverconstrainedError" ? "No camera found." :
           "Could not start the camera or the decoder: " + (e && e.message ? e.message : n), true);
  });
}

// Recognition Engine selection: Defaults to Android Native BarcodeDetector
function pickDecoder(){
  if (cam.native !== null) return Promise.resolve();
  cam.native = false;
  // If user unticked native reader, bypass straight to bundled WASM
  if (!$("useNative").checked) return zxReady();
  // Probe Android/Chrome native BarcodeDetector
  if (typeof BarcodeDetector === "undefined" || !BarcodeDetector.getSupportedFormats) {
    return zxReady();
  }
  return BarcodeDetector.getSupportedFormats().then(function(formats){
    if (formats && formats.indexOf("pdf417") >= 0) {
      cam.native = new BarcodeDetector({ formats:["pdf417"] });
      return Promise.resolve();
    }
    return zxReady();
  }, function(){
    return zxReady();
  });
}

var grab = document.createElement("canvas");
function tick(){
  var v = $("video");
  if (cam.busy || !cam.stream || v.readyState < 2 || !v.videoWidth) return;
  cam.busy = true;
  var p;
  if (cam.native) {
    // Android/Chrome native path: direct hardware-accelerated video frame analysis
    p = cam.native.detect(v).then(function(r){
      return r.length ? r[0].rawValue : null;
    }).catch(function(){
      cam.native = false; return null; // fallback to bundled decoder on next frame if native throws
    });
  } else {
    // Bundled WASM fallback path: crop/tilt alternating sweep
    var k = cam.tilt++, crop = k % 2 === 1, deg = TILTS[Math.floor(k / 2) % TILTS.length];
    var sx = crop ? v.videoWidth * 0.1 : 0, sy = crop ? v.videoHeight * 0.2 : 0;
    var sw = crop ? v.videoWidth * 0.8 : v.videoWidth, sh = crop ? v.videoHeight * 0.6 : v.videoHeight;
    var s = Math.min(1, 1920 / sw);
    grab.width = Math.round(sw * s); grab.height = Math.round(sh * s);
    var g = grab.getContext("2d", { willReadFrequently:true });
    g.drawImage(v, sx, sy, sw, sh, 0, 0, grab.width, grab.height);
    var fr = g.getImageData(0, 0, grab.width, grab.height);
    p = zxDecode(deg ? rotateImage(fr, deg) : fr);
  }
  p.then(function(text){
    cam.busy = false;
    if (text && cam.stream) found(text);
  }, function(e){
    cam.busy = false; stopCamera(); camMsg("Decoder error: " + (e && e.message ? e.message : e), true);
  });
}

$("scan").onclick = startCamera;
$("stopScan").onclick = function(){ stopCamera(); camMsg("Camera stopped."); };
$("torch").onclick = function(){
  if (!cam.track) return;
  var enabled = !cam.torchOn;
  $("torch").disabled = true;
  setTorch(enabled).then(function(ok){
    $("torch").disabled = false;
    camMsg(ok ? ("Torch "+(enabled ? "on" : "off")+". Point camera at the barcode on the back of the card.") :
      "Torch could not be "+(enabled ? "enabled" : "disabled")+"; scanning continues.", !ok);
  });
};
$("zoom").oninput = function(){
  if (cam.track) cam.track.applyConstraints({ advanced:[{ zoom:+this.value }] }).catch(function(){ camMsg("Zoom not available.", true); });
};

// Developer menu toggle button: unhides and expands the developer options
$("devToggle").onclick = function(){
  var d = $("dev");
  d.hidden = !d.hidden;
  if (!d.hidden) {
    d.open = true;
    d.scrollIntoView({ behavior:"smooth", block:"nearest" });
  }
};

$("skipCA").onchange = function(){ if ($("raw").value) show(); };
$("revCA").onchange = function(){
  if (this.checked && $("raw").value) {
    // Re-check: if the signature verifies and revocation is still unknown, the auto path fires.
    show();
  }
};
$("showCtl").onchange = function(){ if ($("raw").value) show(); };
$("devRecheck").onclick = function(){ if ($("raw").value) show(); };
$("devToday").onchange = function(){ if ($("raw").value) show(); };
if (/dev/.test(location.hash + location.search)) {
  $("dev").hidden = false;
  $("dev").open = true;
}
$("useNative").onchange = function(){
  stopCamera(); cam.native = null;
  camMsg(this.checked ? "Android/Chrome native reader prioritized for next scan." : "Bundled open-source decoder selected.");
};

// Photo path: reads in-memory ImageBitmap, prioritizes Android native detector, falls back to WASM sweep
$("photoBtn").onclick = function(){ $("photo").click(); };
$("photo").onchange = function(){
  var f = this.files && this.files[0]; this.value = "";
  if (!f) return;
  if (typeof createImageBitmap !== "function") {
    camMsg("This browser cannot read photos here. Use camera or paste text in Developer options.", true);
    return;
  }
  stopCamera(); camMsg("Reading photo...");
  createImageBitmap(f).then(function(bmp){
    function fallbackWasm(){
      var s = Math.min(1, 2400 / Math.max(bmp.width, bmp.height));
      var c = document.createElement("canvas"); c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
      var g = c.getContext("2d"); g.drawImage(bmp, 0, 0, c.width, c.height);
      if (bmp.close) bmp.close();
      var img = g.getImageData(0, 0, c.width, c.height);
      c.width = c.height = 0;
      return zxDecodeTilted(img).then(function(t){ return { text:t, engine:"bundled zxing-wasm" }; });
    }
    // Attempt native BarcodeDetector on Android first if supported and enabled
    if ($("useNative").checked && typeof BarcodeDetector !== "undefined" && BarcodeDetector.getSupportedFormats) {
      return BarcodeDetector.getSupportedFormats().then(function(formats){
        if (formats && formats.indexOf("pdf417") >= 0) {
          var det = new BarcodeDetector({ formats:["pdf417"] });
          return det.detect(bmp).then(function(barcodes){
            if (barcodes && barcodes.length && barcodes[0].rawValue) {
              if (bmp.close) bmp.close();
              return { text:barcodes[0].rawValue, engine:"Android native BarcodeDetector" };
            }
            return fallbackWasm();
          }).catch(function(){ return fallbackWasm(); });
        }
        return fallbackWasm();
      }, function(){ return fallbackWasm(); });
    }
    return fallbackWasm();
  }).then(function(res){
    var text = res ? res.text : null;
    if (text) {
      ingestData(text, { source:"photo", engine:res.engine });
    } else {
      camMsg("No barcode found in the photo. Try closer, flatter, with less glare.", true);
    }
  }, function(e){
    camMsg("Could not read the photo: " + (e && e.message ? e.message : e), true);
  });
};

document.addEventListener("visibilitychange", function(){ if (document.hidden && cam.stream) { stopCamera(); camMsg("Camera stopped because the page was hidden."); } });
window.addEventListener("pagehide", stopCamera);

// CORE-START (pure functions; tested by test-barcode-check.js)
var RULES_DATE = "2026-12-07";

// Reference tables: populated at runtime from embedded JSON (see initData()).
// Fallback defaults ensure tests that call check() before initData() still work.
var EDITIONS = {};   // aamva_version_str -> [edition_published_or_null, edition_name]
var IINS = {};       // iin_str -> [issuer_name, abbr, country]
var ISSUER_SIGS = []; // array of issuer_signatures rows
var DDB_COVERAGE = []; // published calibration examples; context only, never a hard expectation

// A VC Barcode is base64 of CBOR-LD; CBOR-LD starts with bytes d9 cb 1d, which is "2csd" in base64.
function caIsVc(v){ return typeof v === "string" && /^2csd[A-Za-z0-9+\/]{20,}={0,2}$/.test(v.replace(/\s+$/, "")); }

// Return the CA VC Barcode required-from date (UTC ms) from ISSUER_SIGS, or the known default if not loaded yet.
function caVcbStart(){
  for (var i=0; i<ISSUER_SIGS.length; i++){
    var r=ISSUER_SIGS[i];
    if (r.issuer_abbr==="CA" && r.barcode_element==="ZCE" && r.required_from_issue_date){
      var p=r.required_from_issue_date.split("-");
      return Date.UTC(+p[0],+p[1]-1,+p[2]);
    }
  }
  return Date.UTC(2025,8,29); // fallback: 2025-09-29
}

// Mandatory elements in every edition read (2010-2026), AAMVA CDS Annex D, Table D.3.
var MANDATORY_ALL = ["DBA","DCS","DAC","DAD","DBD","DBB","DBC","DAY","DAU","DAG","DAI","DAJ","DAK","DAQ","DCF","DCG","DDE","DDF","DDG"];
var MANDATORY_DL_ONLY = ["DCA","DCB","DCD"];
// Every element ID defined in AAMVA CDS 2010-2026 Annex D (ids/PDF417_RULES.md section 3). Used only to repair text.
var KNOWN_IDS = ["DCA","DCB","DCD","DBA","DCS","DAC","DAD","DBD","DBB","DBC","DAY","DAU","DAG","DAI","DAJ","DAK","DAQ","DCF","DCG",
  "DDE","DDF","DDG","DAH","DAZ","DCI","DCJ","DCK","DBN","DBG","DBS","DCU","DCE","DCL","DCM","DCN","DCO","DCP","DCQ","DCR",
  "DDA","DDB","DDC","DDD","DAW","DAX","DDH","DDI","DDJ","DDK","DDL","DDM","DDN","DDO","DDP","SIG","SCV"];

var NAMES = {
  DAQ:"ID number", DCS:"Family name", DAC:"First name", DAD:"Middle name", DBB:"Date of birth", DBD:"Issue date",
  DBA:"Expiry date", DDB:"Card revision date (design)", DDA:"Compliance type", DCF:"Document discriminator",
  DCK:"Inventory control number", DCG:"Country", DAJ:"Address state/province", DBC:"Sex", DDJ:"Under 21 until",
  DDI:"Under 19 until", DDH:"Under 18 until", DDD:"Limited duration", DDO:"Enhanced credential", SIG:"Digital signature", SCV:"Signature coverage"
};

function pad(n){ return (n<10?"0":"")+n; }
function iso(d){ return d ? d.getUTCFullYear()+"-"+pad(d.getUTCMonth()+1)+"-"+pad(d.getUTCDate()) : "?"; }

// Dates: MMDDCCYY for USA, CCYYMMDD for Canada (all editions, D.12.5).
function parseDate(s, country){
  if (!s || !/^\d{8}$/.test(s)) return null;
  var y, m, d;
  if (country === "CAN") { y=+s.slice(0,4); m=+s.slice(4,6); d=+s.slice(6,8); }
  else { m=+s.slice(0,2); d=+s.slice(2,4); y=+s.slice(4,8); }
  var dt = new Date(Date.UTC(y, m-1, d));
  if (dt.getUTCFullYear()!==y || dt.getUTCMonth()!==m-1 || dt.getUTCDate()!==d) return null;
  return dt;
}
function yearsBetween(a, b){
  var y = b.getUTCFullYear()-a.getUTCFullYear();
  if (b.getUTCMonth()<a.getUTCMonth() || (b.getUTCMonth()===a.getUTCMonth() && b.getUTCDate()<a.getUTCDate())) y--;
  return y;
}
function addYears(d, n){ return new Date(Date.UTC(d.getUTCFullYear()+n, d.getUTCMonth(), d.getUTCDate())); }

// Lenient parse: scanner apps differ in how they show control characters.
function parseAAMVA(raw){
  var res = { header:null, subfiles:[], el:{}, order:[], notes:[] };
  var txt = String(raw||"").replace(/\r\n?/g, "\n").replace(/\u001e/g, "\n");
  var i = txt.indexOf("ANSI ");
  if (i < 0) i = txt.indexOf("AAMVA");
  if (i < 0) { res.notes.push("No 'ANSI ' file type found."); return res; }
  var h = txt.slice(i);
  var m = /^(ANSI |AAMVA)(\d{6})(\d{2})(\d{2})(\d{2})/.exec(h);
  if (!m) { res.notes.push("Header after 'ANSI ' is not 6+2+2+2 digits."); return res; }
  res.header = { fileType:m[1], iin:m[2], version:m[3], jurVersion:m[4], entries:+m[5] };
  var p = m[0].length;
  for (var k=0; k<res.header.entries; k++){
    var sd = h.slice(p, p+10);
    var sm = /^([A-Z]{2})(\d{4})(\d{4})$/.exec(sd);
    if (!sm) { res.notes.push("Subfile designator "+(k+1)+" not readable."); break; }
    res.subfiles.push({ type:sm[1], offset:+sm[2], length:+sm[3] });
    p += 10;
  }
  var body = h.slice(p);
  var types = res.subfiles.map(function(s){ return s.type; });
  // Repair: some scanner apps (e.g. a phone camera's copy text) turn the field separators into spaces.
  // If the body has almost no line breaks, split on whitespace that comes right before a known field name.
  var segs = body.split("\n").filter(function(s){ return s.trim(); }).length;
  if (segs < 3 && body.length > 60) {
    var zt = types.filter(function(t){ return t[0] === "Z"; }).map(function(t){ return t + "[A-Z]"; });
    var re = new RegExp("[\\s\\u0000-\\u001f]+(?=(" + KNOWN_IDS.concat(zt).join("|") + ")[A-Z0-9 ])", "g"), seen = {};
    // Split only before a field name not seen yet, so a value such as "NORTH DAKOTA" is not cut at "DAK" twice.
    var fixed = body.replace(re, function(sp, id){ if (seen[id]) return sp; seen[id] = 1; return "\n"; });
    if (fixed.split("\n").length >= segs + 3) {
      body = fixed; res.repaired = true;
      res.notes.push("Field separators were missing (common when copying from a camera app). Fields were split on the spaces before field names: check the values. A signature cannot be checked on repaired text.");
    }
  }
  body.split("\n").forEach(function(line){
    line = line.replace(/^\s+/, "");
    if (!line) return;
    for (var t=0; t<types.length; t++){
      if (line.indexOf(types[t])===0 && /^[A-Z]{3}/.test(line.slice(2))) {
        if (types[t]!=="DL" && types[t]!=="ID" && line.slice(2,3)!=="Z") continue;
        line = line.slice(2); break;
      }
    }
    var id = line.slice(0,3);
    if (!/^[A-Z]{3}$/.test(id)) return;
    var v = line.slice(3).replace(/\s+$/, "");
    if (!(id in res.el)) { res.el[id] = v; res.order.push(id); }
  });
  return res;
}

// Each check: level LOOK (look closer), CANT (could not check), INFO, OK.
function check(raw, today, eras){
  today = today || new Date();
  var T = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));
  var r = parseAAMVA(raw), out = [], facts = {};
  function add(level, what, detail){ out.push({ level:level, what:what, detail:detail||"" }); }

  if (!r.header) { add("CANT", "Read the barcode", r.notes.join(" ") || "Not an AAMVA barcode."); return { checks:out, facts:facts, parsed:r }; }
  r.notes.forEach(function(n){ add("INFO", "Parsing", n); });
  var H = r.header, E = r.el;

  // Issuer
  var iss = IINS[H.iin];
  if (iss) { facts.issuer = iss[0]+" ("+iss[1]+")"; facts.issuerAbbr = iss[1]; add("OK", "Issuer number "+H.iin, iss[0]); }
  else add("CANT", "Issuer number "+H.iin, "Not in this table. Check the AAMVA IIN list.");
  if (iss) {
    var calibrationRefs = DDB_COVERAGE.filter(function(row){
      return row.issuer_abbr === iss[1] && /^official calibration sheet sample/i.test(row.evidence_kind || "");
    });
    if (calibrationRefs.length) {
      var refs = calibrationRefs.map(function(row){
        return row.source_id+": DDB "+(row.ddb_example || "not recorded")+
          (row.aamva_version ? ", AAMVA version "+row.aamva_version : ", AAMVA version not recovered");
      });
      add("INFO", "Published calibration examples", refs.join("; ")+
        ". Sample metadata only; not an expected value for every card or proof of its issue date.");
    }
  }
  var country = E.DCG || (iss ? iss[2] : null);
  facts.country = country || "?";
  if (iss && E.DCG && E.DCG !== iss[2]) add("LOOK", "Country", "Barcode says "+E.DCG+"; issuer number belongs to "+iss[2]+".");

  // Determine date country order from issuing jurisdiction (Canadian CCYYMMDD vs US MMDDCCYY, AAMVA CDS Annex D)
  var dateCountry = (iss && iss[2]) ? iss[2] : (country || "USA");

  // Version
  var ed = EDITIONS[H.version];
  facts.format = "AAMVA version "+H.version+(ed?" ("+ed[1]+")":"")+", issuer version "+H.jurVersion;
  if (!ed) add("CANT", "AAMVA version "+H.version, "Unknown to these rules (newer than "+RULES_DATE+"?). Update the rules.");

  // Subfile type
  var isDL = r.subfiles.some(function(s){ return s.type==="DL"; });
  var isID = r.subfiles.some(function(s){ return s.type==="ID"; });
  facts.cardType = isDL ? "Driver licence" : (isID ? "ID card" : "?");
  if (!isDL && !isID) add("LOOK", "Card type", "No DL or ID subfile.");

  // Subfile boundary verification (AAMVA CDS D.11 / R§11 check 2)
  if (r.subfiles && r.subfiles.length) {
    var rawLen = String(raw||"").length;
    r.subfiles.forEach(function(s){
      if (s.offset + s.length > rawLen + 10) {
        add("LOOK", "Subfile "+s.type, "Declared offset "+s.offset+" + length "+s.length+" exceeds barcode length ("+rawLen+").");
      }
    });
  }

  // Mandatory fields
  var need = MANDATORY_ALL.concat(isDL ? MANDATORY_DL_ONLY : []);
  var missing = need.filter(function(id){ return !(id in E); });
  if (missing.length) add("LOOK", "Required fields", "Missing: "+missing.join(", "));
  else add("OK", "Required fields", "All "+need.length+" present.");

  // Dates
  var dob = parseDate(E.DBB, dateCountry), iss_d = parseDate(E.DBD, dateCountry), exp = parseDate(E.DBA, dateCountry), rev = parseDate(E.DDB, dateCountry);
  [["DBB",dob],["DBD",iss_d],["DBA",exp]].forEach(function(p){
    if (E[p[0]] !== undefined && !p[1]) add("LOOK", NAMES[p[0]], "'"+E[p[0]]+"' is not a valid date for "+(dateCountry||"unknown country")+".");
  });
  if (E.DDB !== undefined) {
    if (/^(MMDDCCYY|YYYYMMDD|CCYYMMDD|00000000)$/i.test(E.DDB.trim())) {
      add("LOOK", NAMES.DDB, "Contains template placeholder text ('"+E.DDB+"') instead of a date. Characteristic of specimen barcodes or generator test vectors.");
    } else if (!rev) {
      add("LOOK", NAMES.DDB, "'"+E.DDB+"' is not a valid date.");
    }
  }
  facts.dob = iso(dob); facts.issued = iso(iss_d); facts.expires = iso(exp); facts.design = rev ? iso(rev) : "not encoded";

  if (dob) {
    var age = yearsBetween(dob, T); facts.age = age;
    if (age < 21) add("LOOK", "Age", "UNDER 21. Age "+age+". 21 on "+iso(addYears(dob,21))+".");
    else add("OK", "Age", age+" today.");
    if (age > 123 || dob > T) add("LOOK", "Date of birth", "Not plausible. Age " + age + " exceeds the verified human longevity record (122 years, Jeanne Calment 1875-1997).");
  }
  if (exp) {
    if (exp < T) add("LOOK", "Expiry", "EXPIRED on "+iso(exp)+". Not valid for age checks in Washington (WAC 314-11-025(2)).");
    else add("OK", "Expiry", "Valid until "+iso(exp)+".");
  }
  if (iss_d) {
    if (iss_d > T) add("LOOK", "Issue date", "In the future.");
    if (dob && iss_d < dob) add("LOOK", "Issue date", "Before date of birth -- a person cannot have been issued an ID before they were born ("+iso(dob)+" vs issued "+iso(iss_d)+").");
    if (exp && exp <= iss_d) add("LOOK", "Expiry", "Not after issue date.");
    if (exp && exp > iss_d) {
      var yrs = (exp - iss_d) / (365.25*864e5);
      if (yrs > 12) add("LOOK", "Validity length", yrs.toFixed(1)+" years. Longer than any issuer length recorded so far.");
      else add("INFO", "Validity length", yrs.toFixed(1)+" years. Compare with the issuer's rule (WA 6 or 8, OR licence 8, BC 5).");
    }
    if (ed && ed[0]) {
      var edDate = new Date(ed[0]+"-01T00:00:00Z");
      // LOOK (not INFO) when the edition was published AFTER the card's issue date: a card cannot
      // encode a format that did not yet exist. Publication date does not prove adoption, but
      // issuing before publication is impossible, so this warrants a closer look.
      if (iss_d < edDate) add("LOOK", "Format vs issue date", "The AAMVA edition is recorded as published "+ed[0]+", after this issue date ("+iso(iss_d)+"). A card cannot use a format published after it was issued. Confirm the issue date and the edition on the card front.");
      else {
        var gap = (iss_d - edDate) / (365.25*864e5);
        if (gap > 10) add("INFO", "Format vs issue date", "This AAMVA edition was published "+ed[0]+" ("+Math.floor(gap)+" years before issue). Issuer adoption and continued use are not mapped, so this is not a failure; compare with issuer-specific evidence.");
        else add("INFO", "Format vs issue date", "AAMVA edition publication date is "+ed[0]+". This does not establish the issuer's adoption date.");
      }
    }
    if (rev && rev > iss_d) add("LOOK", "Design date vs issue date", "Card revision date "+iso(rev)+" is after the issue date.");
  }
  if (E.DDJ !== undefined && dob) {
    var u21 = parseDate(E.DDJ, country), want = addYears(dob, 21);
    if (!u21) add("LOOK", NAMES.DDJ, "Not a valid date.");
    else if (iso(u21) !== iso(want)) add("LOOK", NAMES.DDJ, iso(u21)+" does not match date of birth + 21 ("+iso(want)+").");
  }

  // Compliance type (DDA): M only in 2010 era; F or N in 2016+.
  if (E.DDA !== undefined) {
    if (!/^[MFN]$/.test(E.DDA)) add("LOOK", NAMES.DDA, "'"+E.DDA+"' is not an allowed value.");
    else if (E.DDA === "M" && +H.version >= 9) add("LOOK", NAMES.DDA, "'M' was allowed only up to the 2010 edition; this barcode is version "+H.version+".");
    else add("INFO", NAMES.DDA, E.DDA==="F" ? "F: declares full REAL ID compliance." : E.DDA==="N" ? "N: declares not REAL ID compliant (still valid for age checks in WA)." : "M: materially compliant (2010 era).");
  }

  // 6 CFR 37.19(h),(i) applies to REAL ID machine-readable portions. DDA=F is
  // an encoded compliance claim, not independent proof of the physical card's status.
  if (E.DDA === "F") {
    var fedMissing = [];
    if (!("DDB" in E)) fedMissing.push("DDB card revision date (37.19(h))");
    if (!("DCK" in E)) fedMissing.push("DCK inventory control number (37.19(i))");
    if (fedMissing.length) add("LOOK", "REAL ID barcode minimum", "DDA=F declares this payload fully compliant, but it is not independent proof of card status. Missing: "+fedMissing.join("; ")+". 6 CFR 37.19 requires these elements in a REAL ID card's machine-readable portion.");
    else add("OK", "REAL ID barcode minimum", "DDB and DCK are present. 6 CFR 37.19(h),(i) requires them in a REAL ID card's machine-readable portion; DDA=F is an encoded claim, not independent proof of card status.");
  }

  // Elements newer than the declared format
  var since = { DDK:"09", DDL:"09", DDM:"11", DDN:"11", DDO:"11", DDP:"11", SIG:"12", SCV:"12" };
  Object.keys(since).forEach(function(id){
    if (id in E && +H.version < +since[id]) add("LOOK", "Field "+id, "Not defined until version "+since[id]+"; barcode says version "+H.version+".");
  });

  // Signatures
  if ("SIG" in E) add("CANT", "Digital signature", "Present. Not verified: this prototype has no issuer keys.");

  // California signed barcode (ZCE, W3C VC Barcode). California DMV: VC Barcodes were "first added" to cards
  // issued on 09/29/2025, and verifiers must reject later-issued cards without one (DMV PDF, Dec 2025, p.4;
  // the SDK uses the same date as DIGITAL_SIGNATURE_REQUIRED_DATE). See ids/CA_VERIFIABLE_BARCODE.md.
  if (iss && iss[1] === "CA") {
    var vcbStart = caVcbStart();
    var hasZce = "ZCE" in E, vc = hasZce && caIsVc(E.ZCE), cut = iso(new Date(vcbStart));
    if (iss_d && iss_d >= new Date(vcbStart) && !hasZce)
      add("LOOK", "California signed barcode missing", "Issued "+iso(iss_d)+". California cards issued on or after "+cut+" carry a signed barcode (ZCE). This one has none. California DMV tells verifiers to reject such cards. Compare the card front with the new design. (Known exception: DMV salesperson cards keep the old design.)");
    else if (hasZce && !vc)
      add("LOOK", "California signed barcode malformed", "A ZCE field is present but is not a VC Barcode (CBOR-LD).");
    else if (vc && iss_d && iss_d < new Date(vcbStart))
      add("INFO", "California signed barcode too early", "Issued "+iso(iss_d)+", before the DMV's stated first-addition date "+cut+". California DMV UAT vectors contain earlier issue dates with a VC Barcode, so date alone is not treated as a failure.");
    else if (!hasZce && iss_d)
      add("INFO", "California signed barcode", "Issued before "+cut+": none expected.");
    if (vc) add("CANT", "California signed barcode (ZCE)", "Present. Signature not checked.");
  }

  // Z subfile letter vs issuer
  r.subfiles.forEach(function(s){
    if (s.type[0]==="Z" && iss && s.type[1] !== iss[0][0].toUpperCase()) add("INFO", "Issuer subfile "+s.type, "Letter does not match "+iss[0]+". Not a fault on its own.");
  });

  facts.pointer = (iss ? iss[0] : "this issuer")+": compare the card front with the design in use on "+iso(iss_d)+
    (rev ? " (design dated "+iso(rev)+")" : "")+". Use the reference book page for this issuer and year.";

  // Design era (open dataset, data/design_eras.csv). Only Published rows, or Observed by 2 or more, may raise a flag.
  var era = iss ? matchEra(eras || [], iss[1], isDL, iss_d) : { status:"none", rows:[] };
  facts.era = era;
  if (era.status === "match") {
    var e = era.rows[0];
    facts.pointer = iss[0]+": design expected for "+iso(iss_d)+" is the "+e.design_name+" ("+e.card_type.replace(/_/g," ")+
      (era.rows.length > 1 ? " or "+era.rows.slice(1).map(function(x){ return x.design_name+" "+x.card_type.replace(/_/g," "); }).join(", ") : "")+
      "). Check the front: "+(e.key_front_features || "no published features recorded")+". Source "+e.source_id+".";
    add("INFO", "Design era", e.design_name+" ("+e.grade+"). The barcode cannot show the design; check the front.");
    if (rev && e.ddb_card_revision && /^(Published|Observed)/.test(e.grade)) {
      if (e.ddb_card_revision === iso(rev)) { add("OK", "Design date matches record", iso(rev)+" = "+e.design_name+"."); era.structural = true; }
      else add("LOOK", "Design date does not match record", "Barcode design date "+iso(rev)+"; the "+e.design_name+" carries "+e.ddb_card_revision+".");
    }
  } else if (era.status === "gap") {
    add("CANT", "Design era", "No recorded "+iss[0]+" design covers "+iso(iss_d)+". Compare with the reference book.");
  }
  return { checks:out, facts:facts, parsed:r };
}

// Find the design rows for an issuer, card kind (licence or ID) and issue date. Dates may be YYYY, YYYY-MM or YYYY-MM-DD.
// status: "match" (one or more rows cover the date), "gap" (issuer has rows, none covers it), "none" (no rows for issuer).
function matchEra(eras, abbr, isLicence, issued){
  var mine = eras.filter(function(e){
    return e.issuer_abbr === abbr && (isLicence ? /licen/.test(e.card_type) : !/licen/.test(e.card_type));
  });
  if (!mine.length || !issued) return { status:"none", rows:[] };
  var lo = function(s){ if (!s) return null; var p = s.split("-"); return Date.UTC(+p[0], p[1] ? +p[1]-1 : 0, p[2] ? +p[2] : 1); };
  var hi = function(s){ if (!s) return Infinity; var p = s.split("-");
    return p[2] ? Date.UTC(+p[0], +p[1]-1, +p[2]) : p[1] ? Date.UTC(+p[0], +p[1], 0) : Date.UTC(+p[0], 11, 31); };
  var t = issued.getTime();
  var hit = mine.filter(function(e){ var a = lo(e.first_issue); return a !== null && a <= t && t <= hi(e.last_issue); });
  return hit.length ? { status:"match", rows:hit } : { status:"gap", rows:[] };
}

// Evidence level (project/EVIDENCE_STANDARD.md). Checks rows after any signature merge.
// B0 unreadable; B1 readable, known issuer; B2 self-consistent (no look-closer); B3 design structure matches a graded record;
// B4 issuer signature verified. A look-closer stops the climb at the level below.
function evidenceLevel(result){
  var c = result.checks, p = result.parsed;
  if (!p || !p.header) return { level:"B0", text:"Barcode not read" };
  if (!IINS[p.header.iin]) return { level:"B0", text:"Issuer not known" };
  var look = c.some(function(x){ return x.level === "LOOK"; });
  if (look) return { level:"B1", text:"Readable, known issuer; something needs a closer look" };
  var cant = c.some(function(x){ return x.level === "CANT"; });
  if (cant) return { level:"B1", text:"Readable, known issuer; one or more checks could not be completed" };
  var signed = c.some(function(x){ return x.level === "OK" && x.what === "California signature: valid"; });
  if (signed) return { level:"B4", text:"Issuer signature verified (data unaltered; does not prove the card or the person)" };
  if (result.facts && result.facts.era && result.facts.era.structural) return { level:"B3", text:"Matches a recorded design" };
  return { level:"B2", text:"Self-consistent by AAMVA rules; design not confirmed by data" };
}

// Anonymous observation for data/observations.csv. STRUCTURE ONLY: never names, address, date of birth, ID number,
// document discriminator, inventory number, physical description, signature value, or the barcode text.
// Dates are cut to the month. See data/README.md "privacy rule".
var OBS_COLUMNS = ["obs_id","date_observed","observer","iin","subfile_types","aamva_version","jurisdiction_version","element_ids",
  "ddb_card_revision","dda_compliance","issue_month","expiry_years","has_zce_vc","has_sig","decoded_from","verdict","notes"];
function observation(result, today, decodedFrom){
  var p = result.parsed, H = p.header, E = p.el;
  if (!H) return null;
  var country = E.DCG || (IINS[H.iin] ? IINS[H.iin][2] : null);
  var iss = parseDate(E.DBD, country), exp = parseDate(E.DBA, country), rev = parseDate(E.DDB, country);
  var month = function(d){ return d ? d.getUTCFullYear() + "-" + pad(d.getUTCMonth() + 1) : ""; };
  var t = today || new Date();
  var row = {
    obs_id: "", date_observed: t.getUTCFullYear() + "-" + pad(t.getUTCMonth() + 1), observer: "",
    iin: /^\d{6}$/.test(H.iin) ? H.iin : "",
    subfile_types: p.subfiles.map(function(s){ return /^[A-Z]{2}$/.test(s.type) ? s.type : "?"; }).join(";"),
    aamva_version: H.version, jurisdiction_version: H.jurVersion,
    element_ids: p.order.filter(function(id){ return /^[A-Z]{3}$/.test(id); }).slice().sort().join(";"),
    ddb_card_revision: rev ? iso(rev) : "",
    dda_compliance: /^[MFN]$/.test(E.DDA || "") ? E.DDA : "",
    issue_month: month(iss),
    expiry_years: iss && exp && exp > iss ? String(Math.round((exp - iss) / (365.25 * 864e5))) : "",
    has_zce_vc: caIsVc(E.ZCE) ? "yes" : ("ZCE" in E ? "malformed" : "no"),
    has_sig: "SIG" in E ? "yes" : "no",
    decoded_from: /^(camera|photo|paste|test)$/.test(decodedFrom || "") ? decodedFrom : "paste",
    verdict: verdict(result) === "PASS" ? "pass" : verdict(result) === "LOOK CLOSER" ? "look_closer" : "could_not_check",
    notes: p.repaired ? "separators repaired" : ""
  };
  return OBS_COLUMNS.map(function(c){ var v = String(row[c]); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }).join(",");
}

function verdict(result){
  if (result.checks.some(function(c){ return c.level==="LOOK"; })) return "LOOK CLOSER";
  if (result.checks.some(function(c){ return c.level==="CANT"; })) return "COULD NOT CHECK";
  return "PASS";
}

// Made-up test data. Fictional people and numbers. Not copied from any card.
var LF="\n", RS="\u001e", CR="\r";
function sample(iin, ver, jv, subtype, fields){
  var body = subtype + fields.join(LF) + CR;
  return "@"+LF+RS+CR+"ANSI "+iin+ver+jv+"01"+subtype+"0031"+("0000"+body.length).slice(-4)+body;
}
var SAMPLES = {
  good: sample("636045","10","00","DL",["DAQWDLTEST0000X1","DCSSAMPLE","DACTESTCARD","DADNONE","DBB01151990","DBD03012026","DBA01152034","DBC9","DAYBRO","DAU068 in","DAG123 EXAMPLE ST","DAISPRINGFIELD","DAJWA","DAK981010000","DCFTEST000000000001","DCGUSA","DDEN","DDFN","DDGN","DCAC","DCBNONE","DCDNONE","DDAN","DDB09152017","DDJ01152011"]),
  era: sample("636045","04","00","DL",["DAQWDLTEST0000X2","DCSSAMPLE","DACERA","DADNONE","DBB06301995","DBD02102026","DBA06302034","DBC9","DAYBLU","DAU070 in","DAG1 TEST AVE","DAITESTVILLE","DAJWA","DAK981010000","DCFTEST000000000002","DCGUSA","DDEN","DDFN","DDGN","DCAC","DCBNONE","DCDNONE","DDAM","DDB01012008"]),
  future: sample("636029","12","00","DL",["DAQ0000000","DCSSAMPLE","DACYOUNG","DADNONE","DBB08202008","DBD05012024","DBA08202032","DBC9","DAYGRN","DAU065 in","DAG9 FAKE RD","DAIEXAMPLE","DAJOR","DAK970000000","DCFTEST3","DCGUSA","DDEN","DDFN","DDGN","DCAC","DCBNONE","DCDNONE","DDAF","DDJ08202029"]),
  canada: sample("636028","10","00","DL",["DAQTEST0000004","DCSSAMPLE","DACMAPLE","DADNONE","DBB19880404","DBD20250110","DBA20300404","DBC9","DAYBRO","DAU175 cm","DAG10 TEST WAY","DAIVICTORIA","DAJBC","DAKV0V 0V0","DCFTEST4","DCGCAN","DDEN","DDFN","DDGN","DCA5","DCBNONE","DCDNONE"]),
  broken: sample("999999","10","00","DL",["DAQ1","DCSSAMPLE","DBB13451990","DBD03012026","DBA03011990","DCGUSA","DDAX","DDO1"])
};
// CORE-END

// initData: load reference tables from DOM-embedded JSON (called by app.js on startup).
// Safe to call multiple times; each call overwrites the tables.
function initData(){
  function readEl(id){ try { return JSON.parse(document.getElementById(id).textContent); } catch(e){ return null; } }
  var iins = readEl("issuers"); if (iins) IINS = iins;
  var vers = readEl("aamva-versions"); if (vers) EDITIONS = vers;
  var sigs = readEl("issuer-signatures"); if (Array.isArray(sigs)) ISSUER_SIGS = sigs;
  var ddb = readEl("ddb-coverage"); if (Array.isArray(ddb)) DDB_COVERAGE = ddb;
}

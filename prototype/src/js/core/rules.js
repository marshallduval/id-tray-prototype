// Pure AAMVA / 6 CFR 37 / issuer validation rules. Zero DOM or global dependencies.

import { NAMES, iso, parseDate, yearsBetween, addYears, parseAAMVA } from "./aamva-parser.js";
import { matchEra } from "./eras.js";

export const RULES_DATE = "2026-12-18";

// Mandatory elements in every edition read (2010-2026), AAMVA CDS Annex D, Table D.3.
export const MANDATORY_ALL = ["DBA", "DCS", "DAC", "DAD", "DBD", "DBB", "DBC", "DAY", "DAU", "DAG", "DAI", "DAJ", "DAK", "DAQ", "DCF", "DCG", "DDE", "DDF", "DDG"];
export const MANDATORY_DL_ONLY = ["DCA", "DCB", "DCD"];

// A VC Barcode is base64 of CBOR-LD; CBOR-LD starts with bytes d9 cb 1d, which is "2csd" in base64.
export function caIsVc(v) {
  return typeof v === "string" && /^2csd[A-Za-z0-9+\/]{20,}={0,2}$/.test(v.replace(/\s+$/, ""));
}

// Return the CA VC Barcode required-from date (UTC ms) from issuerSigs, or the known default if not loaded yet.
export function caVcbStart(issuerSigs = []) {
  for (let i = 0; i < issuerSigs.length; i++) {
    const r = issuerSigs[i];
    if (r.issuer_abbr === "CA" && r.barcode_element === "ZCE" && r.required_from_issue_date) {
      const p = r.required_from_issue_date.split("-");
      return Date.UTC(+p[0], +p[1] - 1, +p[2]);
    }
  }
  return Date.UTC(2025, 8, 29); // fallback: 2025-09-29
}

// Each check: level LOOK (look closer), CANT (could not check), INFO, OK.
export function check(raw, today, eras, tables = {}) {
  const iins = tables.iins || {};
  const editions = tables.editions || {};
  const issuerSigs = tables.issuerSigs || [];
  const ddbCoverage = tables.ddbCoverage || [];
  const designEras = eras !== undefined ? eras : (tables.designEras || []);

  today = today || new Date();
  const T = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));
  const r = parseAAMVA(raw);
  const out = [];
  const facts = {};
  const add = (level, what, detail) => { out.push({ level, what, detail: detail || "" }); };

  if (!r.header) {
    add("CANT", "Read the barcode", r.notes.join(" ") || "Not an AAMVA barcode.");
    return { checks: out, facts, parsed: r };
  }
  r.notes.forEach(n => add("INFO", "Parsing", n));
  const H = r.header;
  const E = r.el;

  // Issuer
  const iss = iins[H.iin];
  facts.knownIssuer = Boolean(iss);
  if (iss) {
    facts.issuer = iss[0] + " (" + iss[1] + ")";
    facts.issuerAbbr = iss[1];
    add("OK", "Issuer number " + H.iin, iss[0]);
    const calibrationRefs = ddbCoverage.filter(row =>
      row.issuer_abbr === iss[1] && /^official calibration sheet sample/i.test(row.evidence_kind || "")
    );
    if (calibrationRefs.length) {
      const refs = calibrationRefs.map(row =>
        row.source_id + ": DDB " + (row.ddb_example || "not recorded") +
        (row.aamva_version ? ", AAMVA version " + row.aamva_version : ", AAMVA version not recovered")
      );
      add(
        "INFO",
        "Published calibration examples",
        refs.join("; ") + ". Sample metadata only; not an expected value for every card or proof of its issue date."
      );
    }
  } else {
    add("CANT", "Issuer number " + H.iin, "Not in this table. Check the AAMVA IIN list.");
  }
  const country = E.DCG || (iss ? iss[2] : null);
  facts.country = country || "?";
  if (iss && E.DCG && E.DCG !== iss[2]) {
    add("LOOK", "Country", "Barcode says " + E.DCG + "; issuer number belongs to " + iss[2] + ".");
  }

  // Determine date country order from issuing jurisdiction (Canadian CCYYMMDD vs US MMDDCCYY, AAMVA CDS Annex D)
  const dateCountry = (iss && iss[2]) ? iss[2] : (country || "USA");
  facts.dateCountry = dateCountry;

  // Version
  const ed = editions[H.version];
  facts.format = "AAMVA version " + H.version + (ed ? " (" + ed[1] + ")" : "") + ", issuer version " + H.jurVersion;
  if (!ed) {
    add("CANT", "AAMVA version " + H.version, "Unknown to these rules (newer than " + RULES_DATE + "?). Update the rules.");
  }

  // Subfile type
  const isDL = r.subfiles.some(s => s.type === "DL");
  const isID = r.subfiles.some(s => s.type === "ID");
  facts.cardType = isDL ? "Driver licence" : (isID ? "ID card" : "?");
  if (!isDL && !isID) add("LOOK", "Card type", "No DL or ID subfile.");

  // Subfile boundary verification (AAMVA CDS D.11 / R§11 check 2)
  if (r.subfiles && r.subfiles.length) {
    const rawLen = String(raw || "").length;
    r.subfiles.forEach(s => {
      if (s.offset + s.length > rawLen + 10) {
        add("LOOK", "Subfile " + s.type, "Declared offset " + s.offset + " + length " + s.length + " exceeds barcode length (" + rawLen + ").");
      }
    });
  }

  // Mandatory fields
  const need = MANDATORY_ALL.concat(isDL ? MANDATORY_DL_ONLY : []);
  const missing = need.filter(id => !(id in E));
  if (missing.length) add("LOOK", "Required fields", "Missing: " + missing.join(", "));
  else add("OK", "Required fields", "All " + need.length + " present.");

  // Dates
  const dob = parseDate(E.DBB, dateCountry);
  const iss_d = parseDate(E.DBD, dateCountry);
  const exp = parseDate(E.DBA, dateCountry);
  const rev = parseDate(E.DDB, dateCountry);
  [["DBB", dob], ["DBD", iss_d], ["DBA", exp]].forEach(p => {
    if (E[p[0]] !== undefined && !p[1]) {
      add("LOOK", NAMES[p[0]], "'" + E[p[0]] + "' is not a valid date for " + (dateCountry || "unknown country") + ".");
    }
  });
  if (E.DDB !== undefined) {
    if (/^(MMDDCCYY|YYYYMMDD|CCYYMMDD|00000000)$/i.test(E.DDB.trim())) {
      add("LOOK", NAMES.DDB, "Contains template placeholder text ('" + E.DDB + "') instead of a date. Characteristic of specimen barcodes or generator test vectors.");
    } else if (!rev) {
      add("LOOK", NAMES.DDB, "'" + E.DDB + "' is not a valid date.");
    }
  }
  facts.dob = iso(dob);
  facts.issued = iso(iss_d);
  facts.expires = iso(exp);
  facts.design = rev ? iso(rev) : "not encoded";

  if (dob) {
    const age = yearsBetween(dob, T);
    facts.age = age;
    if (age < 21) add("LOOK", "Age", "UNDER 21. Age " + age + ". 21 on " + iso(addYears(dob, 21)) + ".");
    else add("OK", "Age", age + " today.");
    if (age > 123 || dob > T) add("LOOK", "Date of birth", "Not plausible. Age " + age + " exceeds the verified human longevity record (122 years, Jeanne Calment 1875-1997).");
  }
  if (exp) {
    if (exp < T) add("LOOK", "Expiry", "EXPIRED on " + iso(exp) + ". Not valid for age checks in Washington (WAC 314-11-025(2)).");
    else add("OK", "Expiry", "Valid until " + iso(exp) + ".");
  }
  if (iss_d) {
    if (iss_d > T) add("LOOK", "Issue date", "In the future.");
    if (dob && iss_d < dob) add("LOOK", "Issue date", "Before date of birth -- a person cannot have been issued an ID before they were born (" + iso(dob) + " vs issued " + iso(iss_d) + ").");
    if (exp && exp <= iss_d) add("LOOK", "Expiry", "Not after issue date.");
    if (exp && exp > iss_d) {
      const yrs = (exp - iss_d) / (365.25 * 864e5);
      if (yrs > 12) add("LOOK", "Validity length", yrs.toFixed(1) + " years. Longer than any issuer length recorded so far.");
      else add("INFO", "Validity length", yrs.toFixed(1) + " years. Compare with the issuer's rule (WA 6 or 8, OR licence 8, BC 5).");
    }
    if (ed && ed[0]) {
      const edDate = new Date(ed[0] + "-01T00:00:00Z");
      // LOOK (not INFO) when the edition was published AFTER the card's issue date: a card cannot
      // encode a format that did not yet exist.
      if (iss_d < edDate) {
        add("LOOK", "Format vs issue date", "The AAMVA edition is recorded as published " + ed[0] + ", after this issue date (" + iso(iss_d) + "). A card cannot use a format published after it was issued. Confirm the issue date and the edition on the card front.");
      } else {
        const gap = (iss_d - edDate) / (365.25 * 864e5);
        if (gap > 10) {
          add("INFO", "Format vs issue date", "This AAMVA edition was published " + ed[0] + " (" + Math.floor(gap) + " years before issue). Issuer adoption and continued use are not mapped, so this is not a failure; compare with issuer-specific evidence.");
        } else {
          add("INFO", "Format vs issue date", "AAMVA edition publication date is " + ed[0] + ". This does not establish the issuer's adoption date.");
        }
      }
    }
    if (rev && rev > iss_d) add("LOOK", "Design date vs issue date", "Card revision date " + iso(rev) + " is after the issue date.");
  }
  if (E.DDJ !== undefined && dob) {
    const u21 = parseDate(E.DDJ, country);
    const want = addYears(dob, 21);
    if (!u21) add("LOOK", NAMES.DDJ, "Not a valid date.");
    else if (iso(u21) !== iso(want)) add("LOOK", NAMES.DDJ, iso(u21) + " does not match date of birth + 21 (" + iso(want) + ").");
  }

  // Compliance type (DDA): M only in 2010 era; F or N in 2016+.
  if (E.DDA !== undefined) {
    if (!/^[MFN]$/.test(E.DDA)) add("LOOK", NAMES.DDA, "'" + E.DDA + "' is not an allowed value.");
    else if (E.DDA === "M" && +H.version >= 9) add("LOOK", NAMES.DDA, "'M' was allowed only up to the 2010 edition; this barcode is version " + H.version + ".");
    else add("INFO", NAMES.DDA, E.DDA === "F" ? "F: declares full REAL ID compliance; this field is not verified." : E.DDA === "N" ? "N: declares not REAL ID compliant; this field is not verified (still valid for age checks in WA)." : "M: materially compliant (2010 era).");
  }

  // 6 CFR 37.19(h),(i) applies to REAL ID machine-readable portions. DDA=F is
  // an encoded compliance claim, not independent proof of the physical card's status.
  if (E.DDA === "F") {
    const fedMissing = [];
    if (!("DDB" in E)) fedMissing.push("DDB card revision date (37.19(h))");
    if (!("DCK" in E) || !String(E.DCK).trim() || /^(NONE|UNAVL)$/i.test(String(E.DCK).trim())) fedMissing.push("DCK inventory control number (37.19(i), missing or unavailable)");
    if (fedMissing.length) {
      add("LOOK", "REAL ID barcode minimum", "DDA=F declares this payload fully compliant, but it is not independent proof of card status. Missing: " + fedMissing.join("; ") + ". 6 CFR 37.19 requires these elements in a REAL ID card's machine-readable portion.");
    } else {
      add("OK", "REAL ID barcode minimum", "DDB and DCK are present. 6 CFR 37.19(h),(i) requires them in a REAL ID card's machine-readable portion; DDA=F is an encoded claim, not independent proof of card status.");
    }
  }

  // Elements newer than the declared format
  const since = { DDK: "09", DDL: "09", DDM: "11", DDN: "11", DDO: "11", DDP: "11", SIG: "12", SCV: "12" };
  Object.keys(since).forEach(id => {
    if (id in E && +H.version < +since[id]) {
      add("LOOK", "Field " + id, "Not defined until version " + since[id] + "; barcode says version " + H.version + ".");
    }
  });

  // Signatures
  if ("SIG" in E) add("CANT", "Digital signature", "Present. Not verified: this prototype has no issuer keys.");

  // California signed barcode (ZCE, W3C VC Barcode). California DMV: VC Barcodes were "first added" to cards
  // issued on 09/29/2025, and verifiers must reject later-issued cards without one (DMV PDF, Dec 2025, p.4;
  // the SDK uses the same date as DIGITAL_SIGNATURE_REQUIRED_DATE). See ids/CA_VERIFIABLE_BARCODE.md.
  if (iss && iss[1] === "CA") {
    const vcbStart = caVcbStart(issuerSigs);
    const hasZce = "ZCE" in E;
    const vc = hasZce && caIsVc(E.ZCE);
    const cut = iso(new Date(vcbStart));
    if (iss_d && iss_d >= new Date(vcbStart) && !hasZce) {
      add("LOOK", "California signed barcode missing", "Issued " + iso(iss_d) + ". California cards issued on or after " + cut + " carry a signed barcode (ZCE). This one has none. California DMV tells verifiers to reject such cards. Compare the card front with the new design. (Known exception: DMV salesperson cards keep the old design.)");
    } else if (hasZce && !vc) {
      add("LOOK", "California signed barcode malformed", "A ZCE field is present but is not a VC Barcode (CBOR-LD).");
    } else if (vc && iss_d && iss_d < new Date(vcbStart)) {
      add("INFO", "California signed barcode too early", "Issued " + iso(iss_d) + ", before the DMV's stated first-addition date " + cut + ". California DMV UAT vectors contain earlier issue dates with a VC Barcode, so date alone is not treated as a failure.");
    } else if (!hasZce && iss_d) {
      add("INFO", "California signed barcode", "Issued before " + cut + ": none expected.");
    }
    if (vc) add("CANT", "California signed barcode (ZCE)", "Present. Signature not checked.");
  }

  // Z subfile letter vs issuer
  r.subfiles.forEach(s => {
    if (s.type[0] === "Z" && iss && s.type[1] !== iss[0][0].toUpperCase()) {
      add("INFO", "Issuer subfile " + s.type, "Letter does not match " + iss[0] + ". Not a fault on its own.");
    }
  });

  facts.pointer = (iss ? iss[0] : "this issuer") + ": compare the card front with the design in use on " + iso(iss_d) +
    (rev ? " (design dated " + iso(rev) + ")" : "") + ". Use the reference book page for this issuer and year.";

  // Design era (open dataset, data/design_eras.csv). Only Published rows, or Observed by 2 or more, may raise a flag.
  const era = iss ? matchEra(designEras || [], iss[1], isDL, iss_d) : { status: "none", rows: [] };
  facts.era = era;
  if (era.status === "match") {
    const e = era.rows[0];
    facts.pointer = iss[0] + ": design expected for " + iso(iss_d) + " is the " + e.design_name + " (" + e.card_type.replace(/_/g, " ") +
      (era.rows.length > 1 ? " or " + era.rows.slice(1).map(x => x.design_name + " " + x.card_type.replace(/_/g, " ")).join(", ") : "") +
      "). Check the front: " + (e.key_front_features || "no published features recorded") + ". Source " + e.source_id + ".";
    add("INFO", "Design era", e.design_name + " (" + e.grade + "). The barcode cannot show the design; check the front.");
    if (rev && e.ddb_card_revision && /^(Published|Observed)/.test(e.grade)) {
      if (e.ddb_card_revision === iso(rev)) {
        add("OK", "Design date matches record", iso(rev) + " = " + e.design_name + ".");
        era.structural = true;
      } else {
        add("LOOK", "Design date does not match record", "Barcode design date " + iso(rev) + "; the " + e.design_name + " carries " + e.ddb_card_revision + ".");
      }
    }
  } else if (era.status === "gap") {
    add("CANT", "Design era", "No recorded " + iss[0] + " design covers " + iso(iss_d) + ". Compare with the reference book.");
  }
  return { checks: out, facts, parsed: r };
}

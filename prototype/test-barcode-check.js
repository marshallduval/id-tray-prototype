// Runs the pure core modules against made-up samples and the research CSVs.
// Usage: node test-barcode-check.js
const fs = require("fs");
const path = require("path");
const { pathToFileURL } = require("url");
const { loadDesignEras, loadDdbCoverage, loadIssuers, loadAamvaVersions, loadIssuerSignatures } = require("./tools/embed-data.cjs");

const root = path.join(__dirname, "..");
const IINS = loadIssuers(root);
const EDITIONS = loadAamvaVersions(root);
const ISSUER_SIGS = loadIssuerSignatures(root);
const DDB_COVERAGE = loadDdbCoverage(root);
const tables = { iins: IINS, editions: EDITIONS, issuerSigs: ISSUER_SIGS, ddbCoverage: DDB_COVERAGE };
const today = new Date(Date.UTC(2026, 10, 24));

let failures = 0;
function expect(name, cond, extra) {
  if (!cond) { failures++; console.log("FAIL:", name, extra || ""); }
  else console.log("ok  :", name);
}
function has(res, level, what) {
  return res.checks.some(c => c.level === level && c.what.indexOf(what) === 0);
}

(async () => {
  const core = await import(pathToFileURL(path.join(__dirname, "src", "js", "core", "index.js")).href);
  const check = (raw, t, eras) => core.check(raw, t, eras, tables);
  const page = fs.readFileSync(path.join(__dirname, "src", "index.html"), "utf8");
  expect("page heading states the same rules date as RULES_DATE", page.includes("rules dated " + core.RULES_DATE), core.RULES_DATE);

  const g = check(core.SAMPLES.good, today);
  expect("good: parses 25 fields", g.parsed.order.length === 25);
  expect("good: verdict PASS", core.verdict(g) === "PASS");
  expect("good: age 36", g.facts.age === 36);

  const e = check(core.SAMPLES.era, today);
  expect("era: old edition date is advisory without issuer adoption evidence", has(e, "INFO", "Format vs issue date") && !has(e, "LOOK", "Format vs issue date"));
  expect("era: DDA M with version 04 is allowed", !has(e, "LOOK", "Compliance type"));
  expect("era: verdict PASS despite old edition date", core.verdict(e) === "PASS");
  const flSample = core.SAMPLES.good.replace("ANSI 636045", "ANSI 636010");
  const flCheck = check(flSample, today);
  expect("FL published calibration examples are shown as nonbinding context", has(flCheck, "INFO", "Published calibration examples") && /not an expected value/.test(flCheck.checks.filter(c => c.what === "Published calibration examples")[0].detail));

  const f = check(core.SAMPLES.future, today);
  expect("future: publication date after issue date is impossible: look closer", has(f, "LOOK", "Format vs issue date") && !has(f, "INFO", "Format vs issue date"));
  expect("future: under 21", has(f, "LOOK", "Age"));
  expect("future: DDJ matches DOB+21", !has(f, "LOOK", "Under 21 until"));

  const c = check(core.SAMPLES.canada, today);
  expect("canada: CCYYMMDD dates parse", c.facts.dob === "1988-04-04" && c.facts.issued === "2025-01-10");
  expect("canada: verdict PASS", core.verdict(c) === "PASS");

  const b = check(core.SAMPLES.broken, today);
  expect("broken: unknown issuer is could-not-check", has(b, "CANT", "Issuer number"));
  expect("broken: missing fields", has(b, "LOOK", "Required fields"));
  expect("broken: bad DOB", has(b, "LOOK", "Date of birth"));
  expect("broken: expired", has(b, "LOOK", "Expiry"));
  expect("broken: bad DDA", has(b, "LOOK", "Compliance type"));

  const n = check("hello world", today);
  expect("not a barcode: could not check", core.verdict(n) === "COULD NOT CHECK" && has(n, "CANT", "Read the barcode"));
  const unknownVersionRaw = core.SAMPLES.good.replace("ANSI 63604510", "ANSI 63604599");
  const unknownVersion = check(unknownVersionRaw, today);
  expect("unknown AAMVA version is could not check, not a rule failure", core.verdict(unknownVersion) === "COULD NOT CHECK" && !unknownVersion.checks.some(c => c.level === "LOOK"));

  // Scanner apps may show control characters as plain newlines.
  const plain = core.SAMPLES.good.replace(/\u001e/g, "\n").replace(/\r/g, "\n");
  expect("plain newlines still parse", core.verdict(check(plain, today)) === "PASS");

  // Issuer table: all 72 AAMVA IINs (US, Canadian, and Mexican) from the AAMVA page.
  const ids = Object.keys(IINS);
  expect("IIN table has 72 entries", ids.length === 72);
  expect("IIN table: 13 Canadian", ids.filter(k => IINS[k][2] === "CAN").length === 13);
  expect("IIN table: all keys are 6 digits", ids.every(k => /^\d{6}$/.test(k)));
  expect("IIN table: Mexican entries present (636056 Coahuila, 636057 Hidalgo)", "636056" in IINS && "636057" in IINS);
  expect("IIN table: Colorado fixed to CO", IINS["636020"][1] === "CO");
  const ny = core.SAMPLES.good.replace("ANSI 636045", "ANSI 636001");
  expect("New York number is now known", !check(ny, today).checks.some(c => c.level === "CANT" && c.what.indexOf("Issuer number") === 0));

  // California VC Barcode cut-off (2025-09-29). Made-up California cards.
  const caCard = (issued, zce) => core.SAMPLES.good.replace("ANSI 636045", "ANSI 636014").replace("DAJWA", "DAJCA")
    .replace("DBD03012026", "DBD" + issued) + (zce ? "\nZCE" + zce : "");
  const after = check(caCard("10152025"), today);
  expect("CA issued after 2025-09-29 with no ZCE: look closer", has(after, "LOOK", "California signed barcode missing") && core.verdict(after) === "LOOK CLOSER");
  expect("CA issued on 2025-09-29 with no ZCE: look closer", has(check(caCard("09292025"), today), "LOOK", "California signed barcode missing"));
  const before = check(caCard("09282025"), today);
  expect("CA issued 2025-09-28 with no ZCE: none expected", has(before, "INFO", "California signed barcode") && !has(before, "LOOK", "California signed barcode missing"));
  const vcLike = "2csd" + "A".repeat(40);
  expect("CA after cut-off with VC: placeholder until checked", has(check(caCard("10152025", vcLike), today), "CANT", "California signed barcode (ZCE)"));
  expect("CA before cut-off with VC: advisory only", has(check(caCard("01102025", vcLike), today), "INFO", "California signed barcode too early") && !has(check(caCard("01102025", vcLike), today), "LOOK", "California signed barcode too early"));
  expect("CA with non-VC ZCE: malformed", has(check(caCard("10152025", "notvc"), today), "LOOK", "California signed barcode malformed"));
  expect("non-CA card: no California rows", !check(core.SAMPLES.good, today).checks.some(c => /California/.test(c.what)));

  // Text copied from a camera app: separators turned into spaces. Repair splits on known field names.
  const spaced = core.SAMPLES.good.replace(/[\n\r\u001e]/g, " ");
  const sp = check(spaced, today);
  expect("spaced text: repaired and parsed", sp.parsed.repaired === true && sp.parsed.el.DAQ === "WDLTEST0000X1" && sp.parsed.el.DCS === "SAMPLE");
  expect("spaced text: address with spaces kept", sp.parsed.el.DAG === "123 EXAMPLE ST");
  expect("spaced text: repair is reported", sp.checks.some(c => c.level === "INFO" && /separators were missing/.test(c.detail)));
  expect("spaced text: same age as original", sp.facts.age === 36);
  expect("normal text: not marked repaired", !check(core.SAMPLES.good, today).parsed.repaired);

  // Anonymous observation export: matches data/observations.csv and never leaks personal fields.
  const header = fs.readFileSync(path.join(root, "data", "observations.csv"), "utf8").split(/\r?\n/)[0];
  expect("observation columns match data/observations.csv", core.OBS_COLUMNS.join(",") === header);
  const ob = core.observation(check(core.SAMPLES.good, today), today, "test", tables);
  const obCols = ob.split(",");
  expect("observation has one value per column", obCols.length === core.OBS_COLUMNS.length);
  const pii = ["WDLTEST0000X1", "SAMPLE", "TESTCARD", "123 EXAMPLE", "SPRINGFIELD", "98101", "TEST000000000001", "01151990", "1990-01-15", "1990"];
  expect("observation contains no personal values", pii.every(v => !ob.includes(v)), ob);
  expect("observation keeps structure", /636045/.test(ob) && /DAQ;/.test(ob) && /2017-09-15/.test(ob) && /2026-03/.test(ob) && /,8,/.test(ob));
  expect("observation issue date cut to month", !/2026-03-01/.test(ob));
  expect("observation for non-barcode is null", core.observation(check("hello", today), today, "paste", tables) === null);
  const cantObservation = core.observation(check(unknownVersionRaw, today), today, "paste", tables);
  expect("observation preserves could-not-check verdict", /,could_not_check,/.test(cantObservation));
  const lookObservation = core.observation(check(core.SAMPLES.broken, today), today, "test", tables);
  expect("observation preserves look-closer verdict", /,look_closer,/.test(lookObservation));

  // Design eras (open dataset) and evidence level
  const eras = loadDesignEras(root);
  const embedded = JSON.parse(fs.readFileSync(path.join(__dirname, "src", "data", "design_eras.json"), "utf8"));
  expect("embedded design eras match data/design_eras.csv (run tools/embed-data.cjs)", JSON.stringify(embedded) === JSON.stringify(eras));
  const ddbEmbedded = JSON.parse(fs.readFileSync(path.join(__dirname, "src", "data", "ddb_coverage.json"), "utf8"));
  expect("embedded calibration references match sourced rows", JSON.stringify(ddbEmbedded) === JSON.stringify(DDB_COVERAGE));
  expect("only published calibration examples are exposed", DDB_COVERAGE.length === 3 && DDB_COVERAGE.every(r => /^official calibration sheet sample/i.test(r.evidence_kind)));
  const g3 = check(core.SAMPLES.good, today, eras);
  expect("WA licence issued 2026-03: 2018 design expected", g3.facts.era.status === "match" && g3.facts.era.rows[0].design_name === "2018 design");
  expect("pointer names the design and a source", /2018 design/.test(g3.facts.pointer) && /S-WADOL/.test(g3.facts.pointer));
  expect("WA licence issued 2017-05: 2017 design", core.matchEra(eras, "WA", true, new Date(Date.UTC(2017, 4, 1))).rows[0].design_name === "2017 design");
  expect("WA licence issued 2015: gap", core.matchEra(eras, "WA", true, new Date(Date.UTC(2015, 0, 1))).status === "gap");
  expect("issuer with no rows: none", core.matchEra(eras, "ZZ", true, new Date(Date.UTC(2026, 0, 1))).status === "none");
  expect("evidence: good test card is B2 (design not confirmed by data)", core.evidenceLevel(g3).level === "B2");
  expect("evidence: known issuer with a failed rule stops at B1", core.evidenceLevel(check(caCard("10152025"), today, eras)).level === "B1");
  expect("evidence: unknown version cannot claim B2 self-consistency", core.evidenceLevel(check(unknownVersionRaw, today, eras)).level === "B1");
  expect("evidence: unknown issuer is B0", core.evidenceLevel(check(core.SAMPLES.broken, today, eras)).level === "B0");
  const fakeSigned = { parsed: g3.parsed, facts: g3.facts, checks: g3.checks.concat([{ level: "OK", what: "California signature: valid" }]) };
  expect("evidence: verified signature and no look-closer is B4", core.evidenceLevel(fakeSigned).level === "B4");
  const withDdb = eras.map(e => e.issuer_abbr === "WA" && e.card_type === "driver_licence" && e.design_name === "2018 design" ? Object.assign({}, e, { ddb_card_revision: "2017-09-15" }) : e);
  const s3 = check(core.SAMPLES.good, today, withDdb);
  expect("evidence: design date matching a Published record is B3", core.evidenceLevel(s3).level === "B3");
  const wrongDdb = withDdb.map(e => e.ddb_card_revision === "2017-09-15" ? Object.assign({}, e, { ddb_card_revision: "2018-07-01" }) : e);
  expect("design date not matching record: look closer", check(core.SAMPLES.good, today, wrongDdb).checks.some(c => c.level === "LOOK" && /Design date does not match/.test(c.what)));

  // Parser quirks and boundary checks
  expect("template text in DDB: look closer", has(check(core.SAMPLES.good.replace("DDB09152017", "DDBMMDDCCYY"), today), "LOOK", "Card revision date"));
  const caMismatched = core.SAMPLES.canada.replace("DCGCAN", "DCGUSA");
  expect("canada with mismatched DCG still parses CCYYMMDD", check(caMismatched, today).facts.dob === "1988-04-04");
  const badOffset = core.SAMPLES.good.replace("DL00310251", "DL00319999");
  expect("subfile offset exceeding length: look closer", has(check(badOffset, today), "LOOK", "Subfile DL"));

  // REAL ID federal minimum (6 CFR 37.19(h),(i)): DDA-F cards must carry DDB and DCK.
  const futureFed = check(core.SAMPLES.future, today);
  expect("DDA F without DDB/DCK: federal minimum flagged", has(futureFed, "LOOK", "REAL ID barcode minimum"), JSON.stringify(futureFed.checks));
  const fedMissingRow = futureFed.checks.find(c => c.what === "REAL ID barcode minimum");
  expect("DDA F finding states scope and encoded-claim limitation", /DDA=F declares/.test(fedMissingRow.detail) && /machine-readable portion/.test(fedMissingRow.detail) && /not independent proof/.test(fedMissingRow.detail));
  const compliant = core.SAMPLES.good.replace("DDAN", "DDAF") + "\nDCKTEST0000001";
  const fedOk = check(compliant, today);
  expect("DDA F with DDB and DCK: minimum OK", has(fedOk, "OK", "REAL ID barcode minimum"), JSON.stringify(fedOk.checks));
  expect("DDA F success does not claim to verify physical card status", /not independent proof of card status/.test(fedOk.checks.find(c => c.what === "REAL ID barcode minimum").detail));
  expect("DDA F with DDB and DCK: verdict PASS", core.verdict(fedOk) === "PASS");
  expect("DDA F is worded as an unverified barcode claim", fedOk.checks.some(c => c.what === "Compliance type" && /this field is not verified/.test(c.detail)));
  expect("DDA F with blank DCK: federal minimum flagged", has(check(compliant.replace("DCKTEST0000001", "DCK"), today), "LOOK", "REAL ID barcode minimum"));
  expect("DDA F with unavailable DCK (NONE): federal minimum flagged", has(check(compliant.replace("DCKTEST0000001", "DCKNONE"), today), "LOOK", "REAL ID barcode minimum"));
  expect("DDA F with unavailable DCK (UNAVL): federal minimum flagged", has(check(compliant.replace("DCKTEST0000001", "DCKUNAVL"), today), "LOOK", "REAL ID barcode minimum"));
  expect("DDA N: no federal minimum row", !check(core.SAMPLES.good, today).checks.some(c => c.what === "REAL ID barcode minimum"));

  console.log(failures ? failures + " failure(s)" : "all passed");
  process.exit(failures ? 1 : 0);
})();

// Runs the pure core of barcode-check.html against the made-up samples.
// Usage: node test-barcode-check.js
const fs = require("fs");
const path = require("path");
const coreFile = fs.readFileSync(path.join(__dirname, "src", "js", "core.js"), "utf8");
const core = coreFile.slice(coreFile.indexOf("// CORE-START"), coreFile.indexOf("// CORE-END"));
const { loadDesignEras, loadDdbCoverage, loadIssuers, loadAamvaVersions, loadIssuerSignatures } = require("./tools/embed-data.cjs");
const root = path.join(__dirname, "..");
// Reference tables now come from the research CSVs (embedded as JSON in the page; injected here for tests).
const IINS_DATA = loadIssuers(root);
const EDITIONS_DATA = loadAamvaVersions(root);
const SIGS_DATA = loadIssuerSignatures(root);
const DDB_DATA = loadDdbCoverage(root);
const inject = "; IINS = " + JSON.stringify(IINS_DATA) + "; EDITIONS = " + JSON.stringify(EDITIONS_DATA) +
  "; ISSUER_SIGS = " + JSON.stringify(SIGS_DATA) + "; DDB_COVERAGE = " + JSON.stringify(DDB_DATA) + ";";
const api = new Function(core + inject + "; return { check, verdict, SAMPLES, parseAAMVA, IINS, EDITIONS, ISSUER_SIGS };")();
const today = new Date(Date.UTC(2026, 10, 24));

let failures = 0;
function expect(name, cond) { if (!cond) { failures++; console.log("FAIL:", name); } else console.log("ok  :", name); }
function has(res, level, what) { return res.checks.some(c => c.level === level && c.what.indexOf(what) === 0); }

const g = api.check(api.SAMPLES.good, today);
expect("good: parses 25 fields", g.parsed.order.length === 25);
expect("good: verdict PASS", api.verdict(g) === "PASS");
expect("good: age 36", g.facts.age === 36);

const e = api.check(api.SAMPLES.era, today);
expect("era: old edition date is advisory without issuer adoption evidence", has(e, "INFO", "Format vs issue date") && !has(e, "LOOK", "Format vs issue date"));
expect("era: DDA M with version 04 is allowed", !has(e, "LOOK", "Compliance type"));
expect("era: verdict PASS despite old edition date", api.verdict(e) === "PASS");
const flSample = api.SAMPLES.good.replace("ANSI 636045", "ANSI 636010");
const flCheck = api.check(flSample, today);
expect("FL published calibration examples are shown as nonbinding context", has(flCheck, "INFO", "Published calibration examples") && /not an expected value/.test(flCheck.checks.filter(c => c.what === "Published calibration examples")[0].detail));

const f = api.check(api.SAMPLES.future, today);
expect("future: publication date after issue date is impossible: look closer", has(f, "LOOK", "Format vs issue date") && !has(f, "INFO", "Format vs issue date"));
expect("future: under 21", has(f, "LOOK", "Age"));
expect("future: DDJ matches DOB+21", !has(f, "LOOK", "Under 21 until"));

const c = api.check(api.SAMPLES.canada, today);
expect("canada: CCYYMMDD dates parse", c.facts.dob === "1988-04-04" && c.facts.issued === "2025-01-10");
expect("canada: verdict PASS", api.verdict(c) === "PASS");

const b = api.check(api.SAMPLES.broken, today);
expect("broken: unknown issuer is could-not-check", has(b, "CANT", "Issuer number"));
expect("broken: missing fields", has(b, "LOOK", "Required fields"));
expect("broken: bad DOB", has(b, "LOOK", "Date of birth"));
expect("broken: expired", has(b, "LOOK", "Expiry"));
expect("broken: bad DDA", has(b, "LOOK", "Compliance type"));

const n = api.check("hello world", today);
expect("not a barcode: could not check", api.verdict(n) === "COULD NOT CHECK" && has(n, "CANT", "Read the barcode"));
const unknownVersionRaw = api.SAMPLES.good.replace("ANSI 63604510", "ANSI 63604599");
const unknownVersion = api.check(unknownVersionRaw, today);
expect("unknown AAMVA version is could not check, not a rule failure", api.verdict(unknownVersion) === "COULD NOT CHECK" && !unknownVersion.checks.some(c => c.level === "LOOK"));

// Scanner apps may show control characters as plain newlines.
const plain = api.SAMPLES.good.replace(/\u001e/g, "\n").replace(/\r/g, "\n");
expect("plain newlines still parse", api.verdict(api.check(plain, today)) === "PASS");

// Issuer table: all 72 AAMVA IINs (US, Canadian, and Mexican) from the AAMVA page.
const ids = Object.keys(api.IINS);
expect("IIN table has 72 entries", ids.length === 72);
expect("IIN table: 13 Canadian", ids.filter(k => api.IINS[k][2] === "CAN").length === 13);
expect("IIN table: all keys are 6 digits", ids.every(k => /^\d{6}$/.test(k)));
expect("IIN table: Mexican entries present (636056 Coahuila, 636057 Hidalgo)", "636056" in api.IINS && "636057" in api.IINS);
expect("IIN table: Colorado fixed to CO", api.IINS["636020"][1] === "CO");
const ny = api.SAMPLES.good.replace("ANSI 636045", "ANSI 636001");
expect("New York number is now known", !api.check(ny, today).checks.some(c => c.level === "CANT" && c.what.indexOf("Issuer number") === 0));

// California VC Barcode cut-off (2025-09-29). Made-up California cards.
const caCard = (issued, zce) => api.SAMPLES.good.replace("ANSI 636045", "ANSI 636014").replace("DAJWA", "DAJCA")
  .replace("DBD03012026", "DBD" + issued) + (zce ? "\nZCE" + zce : "");
const after = api.check(caCard("10152025"), today);
expect("CA issued after 2025-09-29 with no ZCE: look closer", has(after, "LOOK", "California signed barcode missing") && api.verdict(after) === "LOOK CLOSER");
expect("CA issued on 2025-09-29 with no ZCE: look closer", has(api.check(caCard("09292025"), today), "LOOK", "California signed barcode missing"));
const before = api.check(caCard("09282025"), today);
expect("CA issued 2025-09-28 with no ZCE: none expected", has(before, "INFO", "California signed barcode") && !has(before, "LOOK", "California signed barcode missing"));
const vcLike = "2csd" + "A".repeat(40);
expect("CA after cut-off with VC: placeholder until checked", has(api.check(caCard("10152025", vcLike), today), "CANT", "California signed barcode (ZCE)"));
expect("CA pre-cutoff signed UAT date: advisory only", has(api.check(caCard("01102025", vcLike), today), "INFO", "California signed barcode too early") && !has(api.check(caCard("01102025", vcLike), today), "LOOK", "California signed barcode too early"));
expect("CA with non-VC ZCE: malformed", has(api.check(caCard("10152025", "notvc"), today), "LOOK", "California signed barcode malformed"));
expect("non-CA card: no California rows", !api.check(api.SAMPLES.good, today).checks.some(c => /California/.test(c.what)));

// Text copied from a camera app: separators turned into spaces. Repair splits on known field names.
const spaced = api.SAMPLES.good.replace(/[\n\r\u001e]/g, " ");
const sp = api.check(spaced, today);
expect("spaced text: repaired and parsed", sp.parsed.repaired === true && sp.parsed.el.DAQ === "WDLTEST0000X1" && sp.parsed.el.DCS === "SAMPLE");
expect("spaced text: address with spaces kept", sp.parsed.el.DAG === "123 EXAMPLE ST");
expect("spaced text: repair is reported", sp.checks.some(c => c.level === "INFO" && /separators were missing/.test(c.detail)));
expect("spaced text: same age as original", sp.facts.age === 36);
expect("normal text: not marked repaired", !api.check(api.SAMPLES.good, today).parsed.repaired);

// Anonymous observation export: matches data/observations.csv and never leaks personal fields.
const api2 = new Function(core + inject + "; return { observation, OBS_COLUMNS };")();
const header = require("fs").readFileSync(require("path").join(__dirname, "..", "data", "observations.csv"), "utf8").split(/\r?\n/)[0];
expect("observation columns match data/observations.csv", api2.OBS_COLUMNS.join(",") === header);
const ob = api2.observation(api.check(api.SAMPLES.good, today), today, "test");
const obCols = ob.split(",");
expect("observation has one value per column", obCols.length === api2.OBS_COLUMNS.length);
const pii = ["WDLTEST0000X1", "SAMPLE", "TESTCARD", "123 EXAMPLE", "SPRINGFIELD", "98101", "TEST000000000001", "01151990", "1990-01-15", "1990"];
expect("observation contains no personal values", pii.every(v => !ob.includes(v)), ob);
expect("observation keeps structure", /636045/.test(ob) && /DAQ;/.test(ob) && /2017-09-15/.test(ob) && /2026-03/.test(ob) && /,8,/.test(ob));
expect("observation issue date cut to month", !/2026-03-01/.test(ob));
expect("observation for non-barcode is null", api2.observation(api.check("hello", today), today, "paste") === null);
const cantObservation = api2.observation(api.check(unknownVersionRaw, today), today, "paste");
expect("observation preserves could-not-check verdict", /,could_not_check,/.test(cantObservation));
const lookObservation = api2.observation(api.check(api.SAMPLES.broken, today), today, "test");
expect("observation preserves look-closer verdict", /,look_closer,/.test(lookObservation));

// Design eras (open dataset) and evidence level
const eras = loadDesignEras(root);
const embedded = JSON.parse(fs.readFileSync(path.join(__dirname, "src", "data", "design_eras.json"), "utf8"));
expect("embedded design eras match data/design_eras.csv (run tools/embed-data.cjs)", JSON.stringify(embedded) === JSON.stringify(eras));
const ddbEmbedded = JSON.parse(fs.readFileSync(path.join(__dirname, "src", "data", "ddb_coverage.json"), "utf8"));
expect("embedded calibration references match sourced rows", JSON.stringify(ddbEmbedded) === JSON.stringify(DDB_DATA));
expect("only published calibration examples are exposed", DDB_DATA.length === 3 && DDB_DATA.every(r => /^official calibration sheet sample/i.test(r.evidence_kind)));
const api3 = new Function(core + inject + "; return { check, matchEra, evidenceLevel, SAMPLES };")();
const g3 = api3.check(api3.SAMPLES.good, today, eras);
expect("WA licence issued 2026-03: 2018 design expected", g3.facts.era.status === "match" && g3.facts.era.rows[0].design_name === "2018 design");
expect("pointer names the design and a source", /2018 design/.test(g3.facts.pointer) && /S-WADOL/.test(g3.facts.pointer));
expect("WA licence issued 2017-05: 2017 design", api3.matchEra(eras, "WA", true, new Date(Date.UTC(2017, 4, 1))).rows[0].design_name === "2017 design");
expect("WA licence issued 2015: gap", api3.matchEra(eras, "WA", true, new Date(Date.UTC(2015, 0, 1))).status === "gap");
expect("issuer with no rows: none", api3.matchEra(eras, "NY", true, new Date(Date.UTC(2026, 0, 1))).status === "none");
expect("evidence: good test card is B2 (design not confirmed by data)", api3.evidenceLevel(g3).level === "B2");
expect("evidence: known issuer with a failed rule stops at B1", api3.evidenceLevel(api3.check(caCard("10152025"), today, eras)).level === "B1");
expect("evidence: unknown version cannot claim B2 self-consistency", api3.evidenceLevel(api3.check(unknownVersionRaw, today, eras)).level === "B1");
expect("evidence: unknown issuer is B0", api3.evidenceLevel(api3.check(api3.SAMPLES.broken, today, eras)).level === "B0");
const fakeSigned = { parsed: g3.parsed, facts: g3.facts, checks: g3.checks.concat([{ level: "OK", what: "California signature: valid" }]) };
expect("evidence: verified signature and no look-closer is B4", api3.evidenceLevel(fakeSigned).level === "B4");
const withDdb = eras.map(e => e.issuer_abbr === "WA" && e.card_type === "driver_licence" && e.design_name === "2018 design" ? Object.assign({}, e, { ddb_card_revision: "2017-09-15" }) : e);
const s3 = api3.check(api3.SAMPLES.good, today, withDdb);
expect("evidence: design date matching a Published record is B3", api3.evidenceLevel(s3).level === "B3");
const wrongDdb = withDdb.map(e => e.ddb_card_revision === "2017-09-15" ? Object.assign({}, e, { ddb_card_revision: "2018-07-01" }) : e);
expect("design date not matching record: look closer", api3.check(api3.SAMPLES.good, today, wrongDdb).checks.some(c => c.level === "LOOK" && /Design date does not match/.test(c.what)));

// Parser quirks and boundary checks
expect("template text in DDB: look closer", has(api.check(api.SAMPLES.good.replace("DDB09152017", "DDBMMDDCCYY"), today), "LOOK", "Card revision date"));
const caMismatched = api.SAMPLES.canada.replace("DCGCAN", "DCGUSA");
expect("canada with mismatched DCG still parses CCYYMMDD", api.check(caMismatched, today).facts.dob === "1988-04-04");
const badOffset = api.SAMPLES.good.replace("DL00310251", "DL00319999");
expect("subfile offset exceeding length: look closer", has(api.check(badOffset, today), "LOOK", "Subfile DL"));

// REAL ID federal minimum (6 CFR 37.19(h),(i)): DDA-F cards must carry DDB and DCK.
const futureFed = api.check(api.SAMPLES.future, today);
expect("DDA F without DDB/DCK: federal minimum flagged", has(futureFed, "LOOK", "REAL ID barcode minimum"), JSON.stringify(futureFed.checks));
const fedMissingRow = futureFed.checks.find(c => c.what === "REAL ID barcode minimum");
expect("DDA F finding states scope and encoded-claim limitation", /DDA=F declares/.test(fedMissingRow.detail) && /machine-readable portion/.test(fedMissingRow.detail) && /not independent proof/.test(fedMissingRow.detail));
const compliant = api.SAMPLES.good.replace("DDAN", "DDAF") + "\nDCKTEST0000001";
const fedOk = api.check(compliant, today);
expect("DDA F with DDB and DCK: minimum OK", has(fedOk, "OK", "REAL ID barcode minimum"), JSON.stringify(fedOk.checks));
expect("DDA F success does not claim to verify physical card status", /not independent proof of card status/.test(fedOk.checks.find(c => c.what === "REAL ID barcode minimum").detail));
expect("DDA F with DDB and DCK: verdict PASS", api.verdict(fedOk) === "PASS");
expect("DDA N: no federal minimum row", !api.check(api.SAMPLES.good, today).checks.some(c => c.what === "REAL ID barcode minimum"));

console.log(failures ? failures + " failure(s)" : "all passed");
process.exit(failures ? 1 : 0);

// Pure AAMVA PDF417 header, subfile, date, and element parsing.

// Every element ID defined in AAMVA CDS 2010-2026 Annex D (ids/PDF417_RULES.md section 3). Used only to repair text.
export const KNOWN_IDS = [
  "DCA", "DCB", "DCD", "DBA", "DCS", "DAC", "DAD", "DBD", "DBB", "DBC", "DAY", "DAU", "DAG", "DAI", "DAJ", "DAK", "DAQ", "DCF", "DCG",
  "DDE", "DDF", "DDG", "DAH", "DAZ", "DCI", "DCJ", "DCK", "DBN", "DBG", "DBS", "DCU", "DCE", "DCL", "DCM", "DCN", "DCO", "DCP", "DCQ", "DCR",
  "DDA", "DDB", "DDC", "DDD", "DAW", "DAX", "DDH", "DDI", "DDJ", "DDK", "DDL", "DDM", "DDN", "DDO", "DDP", "SIG", "SCV"
];

export const NAMES = {
  DAQ: "ID number", DCS: "Family name", DAC: "First name", DAD: "Middle name", DBB: "Date of birth", DBD: "Issue date",
  DBA: "Expiry date", DDB: "Card revision date (design)", DDA: "Compliance type", DCF: "Document discriminator",
  DCK: "Inventory control number", DCG: "Country", DAJ: "Address state/province", DBC: "Sex", DDJ: "Under 21 until",
  DDI: "Under 19 until", DDH: "Under 18 until", DDD: "Limited duration", DDO: "Enhanced credential", SIG: "Digital signature", SCV: "Signature coverage"
};

export function pad(n) {
  return (n < 10 ? "0" : "") + n;
}

export function iso(d) {
  return d ? d.getUTCFullYear() + "-" + pad(d.getUTCMonth() + 1) + "-" + pad(d.getUTCDate()) : "?";
}

// Dates: MMDDCCYY for USA, CCYYMMDD for Canada (all editions, D.12.5).
export function parseDate(s, country) {
  if (!s || !/^\d{8}$/.test(s)) return null;
  let y, m, d;
  if (country === "CAN") {
    y = +s.slice(0, 4);
    m = +s.slice(4, 6);
    d = +s.slice(6, 8);
  } else {
    m = +s.slice(0, 2);
    d = +s.slice(2, 4);
    y = +s.slice(4, 8);
  }
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return dt;
}

export function yearsBetween(a, b) {
  let y = b.getUTCFullYear() - a.getUTCFullYear();
  if (b.getUTCMonth() < a.getUTCMonth() || (b.getUTCMonth() === a.getUTCMonth() && b.getUTCDate() < a.getUTCDate())) y--;
  return y;
}

export function addYears(d, n) {
  return new Date(Date.UTC(d.getUTCFullYear() + n, d.getUTCMonth(), d.getUTCDate()));
}

// Lenient parse: scanner apps differ in how they show control characters.
export function parseAAMVA(raw) {
  const res = { header: null, subfiles: [], el: {}, order: [], notes: [] };
  const txt = String(raw || "").replace(/\r\n?/g, "\n").replace(/\u001e/g, "\n");
  let i = txt.indexOf("ANSI ");
  if (i < 0) i = txt.indexOf("AAMVA");
  if (i < 0) {
    res.notes.push("No 'ANSI ' file type found.");
    return res;
  }
  const h = txt.slice(i);
  const m = /^(ANSI |AAMVA)(\d{6})(\d{2})(\d{2})(\d{2})/.exec(h);
  if (!m) {
    res.notes.push("Header after 'ANSI ' is not 6+2+2+2 digits.");
    return res;
  }
  res.header = { fileType: m[1], iin: m[2], version: m[3], jurVersion: m[4], entries: +m[5] };
  let p = m[0].length;
  for (let k = 0; k < res.header.entries; k++) {
    const sd = h.slice(p, p + 10);
    const sm = /^([A-Z]{2})(\d{4})(\d{4})$/.exec(sd);
    if (!sm) {
      res.notes.push("Subfile designator " + (k + 1) + " not readable.");
      break;
    }
    res.subfiles.push({ type: sm[1], offset: +sm[2], length: +sm[3] });
    p += 10;
  }
  let body = h.slice(p);
  const types = res.subfiles.map(s => s.type);
  // Repair: some scanner apps (e.g. a phone camera's copy text) turn the field separators into spaces.
  // If the body has almost no line breaks, split on whitespace that comes right before a known field name.
  const segs = body.split("\n").filter(s => s.trim()).length;
  if (segs < 3 && body.length > 60) {
    const zt = types.filter(t => t[0] === "Z").map(t => t + "[A-Z]");
    const re = new RegExp("[\\s\\u0000-\\u001f]+(?=(" + KNOWN_IDS.concat(zt).join("|") + ")[A-Z0-9 ])", "g");
    const seen = {};
    // Split only before a field name not seen yet, so a value such as "NORTH DAKOTA" is not cut at "DAK" twice.
    const fixed = body.replace(re, (sp, id) => {
      if (seen[id]) return sp;
      seen[id] = 1;
      return "\n";
    });
    if (fixed.split("\n").length >= segs + 3) {
      body = fixed;
      res.repaired = true;
      res.notes.push("Field separators were missing (common when copying from a camera app). Fields were split on the spaces before field names: check the values. A signature cannot be checked on repaired text.");
    }
  }
  body.split("\n").forEach(line => {
    line = line.replace(/^\s+/, "");
    if (!line) return;
    for (let t = 0; t < types.length; t++) {
      if (line.indexOf(types[t]) === 0 && /^[A-Z]{3}/.test(line.slice(2))) {
        if (types[t] !== "DL" && types[t] !== "ID" && line.slice(2, 3) !== "Z") continue;
        line = line.slice(2);
        break;
      }
    }
    const id = line.slice(0, 3);
    if (!/^[A-Z]{3}$/.test(id)) return;
    const v = line.slice(3).replace(/\s+$/, "");
    if (!(id in res.el)) {
      res.el[id] = v;
      res.order.push(id);
    }
  });
  return res;
}

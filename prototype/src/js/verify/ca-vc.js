// California ZCE (W3C Verifiable Credential Barcode) offline & live revocation checks.
// Zero DOM dependencies: directly testable in Node and usable in the browser.

import { caIsVc } from "../core/index.js";

export const CA_PROD = {
  mode: "prod",
  didUrl: "https://credentials.dmv.ca.gov/.well-known/did.json",
  date: "2026-11-25",
  sha256: "598ECE6C34569CEC625A9B2294F347005CEB822A8AB80B317907C5C2317DFE28"
};

// A textarea turns every carriage return into a newline; the signature covers the original bytes, so put the CRs back
// (after the header's control characters and at the end of each subfile, positions taken from the subfile designators).
export function caRestore(t) {
  const m = /ANSI \d{10}(\d{2})/.exec(t);
  if (!m) return t;
  const a = t.split("");
  const base = m.index - 4;
  const n = +m[1];
  if (a[m.index - 1] === "\n" && a[m.index - 2] === "\u001e") a[m.index - 1] = "\r";
  for (let k = 0; k < n; k++) {
    const d = /^[A-Z]{2}(\d{4})(\d{4})$/.exec(t.slice(m.index + 17 + 10 * k, m.index + 27 + 10 * k));
    const pos = d ? base + +d[1] + +d[2] - 1 : -1;
    if (pos > 0 && a[pos] === "\n") a[pos] = "\r";
  }
  return a.join("");
}

export function caApplies(res, iins) {
  const abbr = (res.facts && res.facts.issuerAbbr) ||
    (res.parsed && res.parsed.header && iins && iins[res.parsed.header.iin] && iins[res.parsed.header.iin][1]);
  return abbr === "CA" && !res.parsed.repaired && caIsVc(res.parsed.el && res.parsed.el.ZCE);
}

// Map the SDK's answer to check rows. Only an SDK "Invalid signature." counts as invalid; anything else is "could not check".
export function caRows(r, err, cfg) {
  const snap = "Key snapshot dated " + cfg.date + ".";
  const rows = [];
  const errs = r && r.error && r.error.cause && r.error.cause.errors;
  if (r && r.valid) {
    const vm = r.debug && r.debug.credential && r.debug.credential.proof && r.debug.credential.proof.verificationMethod;
    rows.push({
      level: "OK",
      what: "California signature: valid",
      detail: snap + " Signed with the California DMV key" + (vm ? " " + String(vm).replace(/^.*#/, "") : "") + ". Covers the data fields named in the barcode; the photo and the card print are not signed."
    });
  } else if (errs && errs.some(e => e && e.message === "Invalid signature.")) {
    rows.push({
      level: "LOOK",
      what: "California signature: invalid",
      detail: snap + " The signature does not match the barcode data. The data was changed, or the scanner app changed the text. Scan again with another app."
    });
  } else {
    const why = err
      ? (err.message || String(err))
      : r && r.error
        ? r.error.message + (r.error.cause && r.error.cause.message ? " (" + r.error.cause.message + ")" : "")
        : "No signature result.";
    rows.push({
      level: "CANT",
      what: "California signature: could not check",
      detail: snap + " " + why + ". The signing key may be newer than this page's key list, or the barcode text is incomplete."
    });
  }
  // Revocation row: live result when revocationChecked is set, otherwise note that it was not checked.
  // With verifyStatus:true the SDK returns r.valid===true only when BOTH the signature and the status
  // bitstring verify (bit 0 = not revoked). A revoked card and an unreachable/unverifiable status list
  // both give verified:false, so the failure wording must stay honest about both causes.
  if (cfg.revocationChecked) {
    if (r && r.valid) {
      rows.push({
        level: "OK",
        what: "Revocation",
        detail: "Live check (credentials.dmv.ca.gov): signature and status list verified; the card is not marked revoked at this time."
      });
    } else {
      rows.push({
        level: "LOOK",
        what: "Revocation",
        detail: "Live check: the card's status did not verify. Either its revocation bit is set (reported lost, stolen or cancelled) or the status service did not answer or its list did not verify. Do not accept on this check alone."
      });
    }
  } else {
    rows.push({ level: "INFO", what: "Revocation", detail: "Revocation not checked (offline)." });
  }
  return rows;
}

// Start a CA interaction log. Contains only: time, mode, URLs fetched with HTTP statuses,
// SDK error messages, and verification booleans. Never any barcode data or personal fields.
export function caNewLog(cfg) {
  return {
    time: new Date().toISOString(),
    mode: cfg.mode,
    fetches: [],
    verified: null,
    error: null,
    note: "no barcode data was sent; URLs are issuer status endpoints only"
  };
}

// verify = the SDK's verify function; did = did.json text; revocation = true to allow live status check.
// Resolves to check rows (with .log = interaction log); never rejects.
export async function caSigCheck(text, cfg, did, verify, revocation) {
  const realFetch = globalThis.fetch;
  let r = null;
  let err = null;
  const log = caNewLog(cfg);
  if (typeof verify !== "function") {
    log.error = "The signature library did not load";
    const rows0 = caRows(null, new Error(log.error), cfg);
    rows0.log = log;
    return rows0;
  }
  if (!revocation) {
    // Offline mode: intercept fetch and answer only the DID document from the embedded snapshot.
    // Everything else is blocked; no network contact is made.
    globalThis.fetch = function(input) {
      const u = String(input && input.url ? input.url : input);
      if (u === cfg.didUrl) {
        log.fetches.push({ url: u, status: 200, source: "embedded snapshot" });
        return Promise.resolve(new Response(did, { status: 200, headers: { "content-type": "application/json" } }));
      }
      log.fetches.push({ url: u, blocked: true });
      return Promise.reject(new Error("Blocked: no network access (" + u + ")"));
    };
  } else {
    // Live mode: pass fetch through to the network but log every request and status,
    // so a failure at the door can be saved and examined later. The SDK's own host
    // allowlist (credentials.dmv.ca.gov, api.credentials.dmv.ca.gov) applies.
    globalThis.fetch = function() {
      const u = String(arguments[0] && arguments[0].url ? arguments[0].url : arguments[0]);
      return realFetch.apply(this, arguments).then(res => {
        log.fetches.push({ url: u, status: res.status });
        return res;
      }, e => {
        log.fetches.push({ url: u, error: String((e && e.message) || e) });
        throw e;
      });
    };
  }
  try {
    r = await verify({ data: caRestore(text), mode: cfg.mode, requireVcb: true, verifyStatus: !!revocation, debug: true });
  } catch (e) {
    err = e;
  } finally {
    globalThis.fetch = realFetch;
  }
  log.verified = !!(r && r.valid);
  if (err) {
    log.error = err.message || String(err);
  } else if (r && r.error) {
    log.error = r.error.message + (r.error.cause && r.error.cause.errors
      ? " (" + r.error.cause.errors.map(e => e && e.message).join("; ") + ")"
      : "");
  }
  const rows = caRows(r, err, Object.assign({}, cfg, { revocationChecked: !!revocation }));
  rows.log = log;
  return rows;
}

// Replace the CORE placeholder row ("Present. Not verified") with the real result.
export function caMerge(res, rows) {
  res.checks = res.checks.filter(c => c.what !== "California signed barcode (ZCE)").concat(rows);
  if (rows && rows.log) res.caLog = rows.log;
}

// Plain-text report of the California API interaction. Structure only: URLs, HTTP statuses,
// SDK messages, booleans. Never names, dates, or any decoded card field.
export function caLogText(res) {
  const parts = [];
  function emit(tag, log) {
    parts.push("[" + tag + "] " + (log.time || "") + "  mode:" + (log.mode || "?"));
    (log.fetches || []).forEach(f => {
      parts.push(
        "  fetch: " + f.url + " -> " +
        (f.blocked ? "blocked (offline mode)" : (f.status !== undefined ? "HTTP " + f.status : "error: " + (f.error || "?"))) +
        (f.source ? "  (served from " + f.source + ")" : "")
      );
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

// MANUAL live probe of the revocation path. Not run by CI (needs network).
// Runs the SDK's UAT test vector with verifyStatus:true and logs every URL fetched.
// Usage: node tools/probe-live-status.js
const fs = require("fs"), path = require("path");
const sdk = fs.readFileSync(path.join(__dirname, "..", "src", "vendor", "ca-sdk.js"), "utf8");
globalThis.self = globalThis;
new Function(sdk)();
const verify = globalThis.cadmvVerify;
const V = require("../test-fixtures/ca-uat-vectors.js");

// Log every fetch URL, then pass through to the real network.
const realFetch = globalThis.fetch;
const hits = [];
globalThis.fetch = async function(input, opts){
  const u = String(input && input.url ? input.url : input);
  try {
    const r = await realFetch.apply(this, arguments);
    hits.push(u + " -> " + r.status);
    return r;
  } catch (e) {
    hits.push(u + " -> threw " + e.message);
    throw e;
  }
};

(async () => {
  for (const name of ["valid", "sigInvalid"]) {
    hits.length = 0;
    try {
      const r = await verify({ data: V[name], mode: "uat", requireVcb: true, verifyStatus: true, debug: true });
      console.log("== " + name + " ==");
      console.log("valid:", r.valid);
      console.log("error:", r.error && (r.error.message + (r.error.cause && r.error.cause.errors ? " causes: " + JSON.stringify(r.error.cause.errors.map(e=>e.message)) : "")));
      console.log("network:");
      hits.forEach(h => console.log("  " + h));
      const st = r.debug && (r.debug.statusResult || r.debug.verifyResult && r.debug.verifyResult.statusResult);
      if (st) console.log("statusResult:", JSON.stringify(st));
    } catch (e) {
      console.log("== " + name + " == THREW " + e.message);
      hits.forEach(h => console.log("  " + h));
    }
  }
})();

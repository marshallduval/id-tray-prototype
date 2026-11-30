// Decodes a made-up PDF417 image with the zxing-wasm bundled inside barcode-check.html.
// Fixture test-fixtures/sample-good.pgm (8-bit greyscale) was drawn once, outside this project, from SAMPLES.good. Made-up data only.
// Usage: node test-decoder.js
const fs = require("fs");
const path = require("path");
const app = fs.readFileSync(path.join(__dirname, "src", "js", "app.js"), "utf8");
const core = fs.readFileSync(path.join(__dirname, "src", "js", "core.js"), "utf8");
const between = (text, a, b) => text.slice(text.indexOf(a), text.indexOf(b, text.indexOf(a)));
const glue = between(app, "// DECODE-START", "// DECODE-END");
const zxJs = fs.readFileSync(path.join(__dirname, "src", "js", "zx.js"), "utf8");
const wasm = fs.readFileSync(path.join(__dirname, "src", "assets", "decoder.wasm.base64"), "utf8");

const { loadIssuers, loadAamvaVersions, loadIssuerSignatures } = require("./tools/embed-data.cjs");
const root = path.join(__dirname, "..");
const injectData = "; IINS = " + JSON.stringify(loadIssuers(root)) + "; EDITIONS = " + JSON.stringify(loadAamvaVersions(root)) +
  "; ISSUER_SIGS = " + JSON.stringify(loadIssuerSignatures(root)) + ";";
const { SAMPLES, check, verdict } = new Function(between(core, "// CORE-START", "// CORE-END") + injectData + "; return { SAMPLES, check, verdict };")();
const ZXingWASM = new Function(zxJs + "; return ZXingWASM;")();
const document = { getElementById: () => ({ textContent: wasm }) };
const { zxDecode, zxDecodeTilted } = new Function("ZXingWASM", "document", "atob", glue + "; return { zxDecode, zxDecodeTilted };")(ZXingWASM, document, atob);

let failures = 0;
function expect(name, cond) { if (!cond) { failures++; console.log("FAIL:", name); } else console.log("ok  :", name); }

const buf = fs.readFileSync(path.join(__dirname, "test-fixtures", "sample-good.pgm"));
const m = /^P5\n(\d+) (\d+)\n255\n/.exec(buf.subarray(0, 40).toString("latin1"));
const w = +m[1], h = +m[2], grey = buf.subarray(m[0].length);
const data = new Uint8ClampedArray(w * h * 4);
for (let i = 0; i < w * h; i++) { data[i*4] = data[i*4+1] = data[i*4+2] = grey[i]; data[i*4+3] = 255; }

(async () => {
  const text = await zxDecode({ data, width: w, height: h });
  expect("decoder returns text", typeof text === "string");
  expect("decoded text equals SAMPLES.good exactly (control characters kept)", text === SAMPLES.good);
  expect("decoded text passes the check", verdict(check(text, new Date(Date.UTC(2026, 10, 24)))) === "PASS");
  const blank = await zxDecode({ data: new Uint8ClampedArray(64 * 64 * 4).fill(255), width: 64, height: 64 });
  expect("blank image returns null", blank === null);

  // Rotated 90 degrees (tryRotate) and inverted light-on-dark (tryInvert).
  const rot = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const s = (y * w + x) * 4, d = (x * h + (h - 1 - y)) * 4;
    rot[d] = data[s]; rot[d+1] = data[s+1]; rot[d+2] = data[s+2]; rot[d+3] = 255;
  }
  expect("rotated 90 degrees still decodes", (await zxDecode({ data: rot, width: h, height: w })) === SAMPLES.good);
  const inv = data.map((v, i) => (i % 4 === 3 ? 255 : 255 - v));
  // Known limit (2026-11-25): zxing-cpp does not read this inverted PDF417 even with tryInvert.
  // ID barcodes are dark on light, so this is recorded, not required.
  const invText = await zxDecode({ data: inv, width: w, height: h });
  console.log("info:", "inverted image decodes:", invText === SAMPLES.good ? "yes" : "no (known limit)");

  // Tilted (hand-held angle), white background. Plain zxing fails past about 2-3 degrees;
  // the angle sweep (zxDecodeTilted) turns the image back.
  function tilted(deg){
    const a = deg * Math.PI / 180, cw = Math.ceil(w * 1.3), chh = Math.ceil(h * 1.8);
    const out = new Uint8ClampedArray(cw * chh * 4).fill(255);
    for (let y = 0; y < chh; y++) for (let x = 0; x < cw; x++) {
      const dx = x - cw / 2, dy = y - chh / 2;
      const sx = Math.round(Math.cos(a) * dx + Math.sin(a) * dy + w / 2), sy = Math.round(-Math.sin(a) * dx + Math.cos(a) * dy + h / 2);
      if (sx >= 0 && sx < w && sy >= 0 && sy < h) { const v = grey[sy * w + sx], d = (y * cw + x) * 4; out[d] = out[d+1] = out[d+2] = v; }
    }
    return { data: out, width: cw, height: chh };
  }
  expect("plain decode fails at 8 degrees (documents the limit)", (await zxDecode(tilted(8))) === null);
  for (const deg of [5, 8, -11, 16]) expect("angle sweep reads " + deg + " degrees", (await zxDecodeTilted(tilted(deg))) === SAMPLES.good);
  console.log(failures ? failures + " failure(s)" : "all passed");
  process.exit(failures ? 1 : 0);
})().catch(e => { console.log("ERROR", e); process.exit(1); });

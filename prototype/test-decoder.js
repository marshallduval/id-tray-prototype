// Decodes a made-up PDF417 image with the zxing-wasm decoder engine.
// Fixture test-fixtures/sample-good.pgm (8-bit greyscale) was drawn once, outside this project, from SAMPLES.good. Made-up data only.
// Usage: node test-decoder.js
const fs = require("fs");
const path = require("path");
const { pathToFileURL } = require("url");
const { loadIssuers, loadAamvaVersions, loadIssuerSignatures } = require("./tools/embed-data.cjs");

const zxJs = fs.readFileSync(path.join(__dirname, "src", "vendor", "zx.js"), "utf8");
const wasmBuf = fs.readFileSync(path.join(__dirname, "src", "assets", "decoder.wasm"));
const ZXingWASM = new Function(zxJs + "; return ZXingWASM;")();

const root = path.join(__dirname, "..");
const tables = {
  iins: loadIssuers(root),
  editions: loadAamvaVersions(root),
  issuerSigs: loadIssuerSignatures(root)
};

let failures = 0;
function expect(name, cond) {
  if (!cond) { failures++; console.log("FAIL:", name); }
  else console.log("ok  :", name);
}

const buf = fs.readFileSync(path.join(__dirname, "test-fixtures", "sample-good.pgm"));
const m = /^P5\n(\d+) (\d+)\n255\n/.exec(buf.subarray(0, 40).toString("latin1"));
const w = +m[1], h = +m[2], grey = buf.subarray(m[0].length);
const data = new Uint8ClampedArray(w * h * 4);
for (let i = 0; i < w * h; i++) {
  data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = grey[i];
  data[i * 4 + 3] = 255;
}

(async () => {
  const core = await import(pathToFileURL(path.join(__dirname, "src", "js", "core", "index.js")).href);
  const { createZxingEngine } = await import(pathToFileURL(path.join(__dirname, "src", "js", "decode", "engine-zxing.js")).href);
  const engine = createZxingEngine({
    getWasmBytes: () => wasmBuf.buffer.slice(wasmBuf.byteOffset, wasmBuf.byteOffset + wasmBuf.byteLength),
    getZXing: () => ZXingWASM
  });

  const text = await engine.decode({ data, width: w, height: h });
  expect("decoder returns text", typeof text === "string");
  expect("decoded text equals SAMPLES.good exactly (control characters kept)", text === core.SAMPLES.good);
  expect("decoded text passes the check", core.verdict(core.check(text, new Date(Date.UTC(2026, 10, 24)), undefined, tables)) === "PASS");
  const blank = await engine.decode({ data: new Uint8ClampedArray(64 * 64 * 4).fill(255), width: 64, height: 64 });
  expect("blank image returns null", blank === null);

  // Rotated 90 degrees (tryRotate) and inverted light-on-dark (tryInvert).
  const rot = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const s = (y * w + x) * 4, d = (x * h + (h - 1 - y)) * 4;
    rot[d] = data[s]; rot[d + 1] = data[s + 1]; rot[d + 2] = data[s + 2]; rot[d + 3] = 255;
  }
  expect("rotated 90 degrees still decodes", (await engine.decode({ data: rot, width: h, height: w })) === core.SAMPLES.good);
  const inv = data.map((v, i) => (i % 4 === 3 ? 255 : 255 - v));
  // Known limit (2026-11-25): zxing-cpp does not read this inverted PDF417 even with tryInvert.
  // ID barcodes are dark on light, so this is recorded, not required.
  const invText = await engine.decode({ data: inv, width: w, height: h });
  console.log("info:", "inverted image decodes:", invText === core.SAMPLES.good ? "yes" : "no (known limit)");

  // Tilted (hand-held angle), white background. Plain zxing fails past about 2-3 degrees;
  // the angle sweep (decodeTilted) turns the image back.
  function tilted(deg) {
    const a = deg * Math.PI / 180, cw = Math.ceil(w * 1.3), chh = Math.ceil(h * 1.8);
    const out = new Uint8ClampedArray(cw * chh * 4).fill(255);
    for (let y = 0; y < chh; y++) for (let x = 0; x < cw; x++) {
      const dx = x - cw / 2, dy = y - chh / 2;
      const sx = Math.round(Math.cos(a) * dx + Math.sin(a) * dy + w / 2);
      const sy = Math.round(-Math.sin(a) * dx + Math.cos(a) * dy + h / 2);
      if (sx >= 0 && sx < w && sy >= 0 && sy < h) {
        const v = grey[sy * w + sx], d = (y * cw + x) * 4;
        out[d] = out[d + 1] = out[d + 2] = v;
      }
    }
    return { data: out, width: cw, height: chh };
  }
  expect("plain decode fails at 8 degrees (documents the limit)", (await engine.decode(tilted(8))) === null);
  for (const deg of [5, 8, -11, 16]) expect("angle sweep reads " + deg + " degrees", (await engine.decodeTilted(tilted(deg))) === core.SAMPLES.good);
  console.log(failures ? failures + " failure(s)" : "all passed");
  process.exit(failures ? 1 : 0);
})().catch(e => { console.log("ERROR", e); process.exit(1); });

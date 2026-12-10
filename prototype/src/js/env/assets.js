// Dual-mode asset loader:
// - Single-file bundled mode (dist/barcode-check.html): reads inline <script> payloads (works on file://).
// - Separate-imports dev/hosted mode (src/index.html over http/https): fetches ./data/*.json,
//   ./assets/decoder.wasm, and lazy-loads ./vendor/ca-sdk.js on first need.

const DATA_MAP = {
  iins: { id: "issuers", path: "./data/issuers.json", fallback: {} },
  editions: { id: "aamva-versions", path: "./data/aamva_versions.json", fallback: {} },
  issuerSigs: { id: "issuer-signatures", path: "./data/issuer_signatures.json", fallback: [] },
  designEras: { id: "design-eras", path: "./data/design_eras.json", fallback: [] },
  ddbCoverage: { id: "ddb-coverage", path: "./data/ddb_coverage.json", fallback: [] },
  caDid: { id: "ca-did", path: "./data/ca-did.json", raw: true, fallback: "" }
};

function readInline(id) {
  const el = document.getElementById(id);
  const txt = el ? el.textContent.trim() : "";
  return txt || null;
}

function loadOneData(spec) {
  const inline = readInline(spec.id);
  if (inline) {
    if (spec.raw) return Promise.resolve(inline);
    try { return Promise.resolve(JSON.parse(inline)); } catch { return Promise.resolve(spec.fallback); }
  }
  return fetch(spec.path).then(r => {
    if (!r.ok) throw new Error("Failed to load " + spec.path + " (" + r.status + ")");
    return spec.raw ? r.text() : r.json();
  }).catch(() => spec.fallback);
}

export function loadReferenceData() {
  const keys = Object.keys(DATA_MAP);
  return Promise.all(keys.map(k => loadOneData(DATA_MAP[k]))).then(vals => {
    const out = {};
    keys.forEach((k, i) => { out[k] = vals[i]; });
    return out;
  });
}

export function loadWasmBytes() {
  const inline = readInline("zx-wasm");
  if (inline) {
    const bin = atob(inline.replace(/\s+/g, ""));
    const u = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    return Promise.resolve(u.buffer);
  }
  return fetch("./assets/decoder.wasm").then(r => {
    if (!r.ok) throw new Error("Failed to load decoder.wasm (" + r.status + ")");
    return r.arrayBuffer();
  });
}

let caLoadPromise = null;
export function loadCaSdk() {
  if (typeof globalThis.cadmvVerify === "function") return Promise.resolve(true);
  if (caLoadPromise) return caLoadPromise;

  const inline = readInline("ca-sdk");
  if (inline) {
    const s = document.createElement("script");
    s.textContent = inline;
    document.head.appendChild(s);
    return Promise.resolve(typeof globalThis.cadmvVerify === "function");
  }

  caLoadPromise = new Promise(resolve => {
    const s = document.createElement("script");
    s.src = "./vendor/ca-sdk.js";
    s.onload = () => resolve(typeof globalThis.cadmvVerify === "function");
    s.onerror = () => resolve(false);
    document.head.appendChild(s);
  });
  return caLoadPromise;
}

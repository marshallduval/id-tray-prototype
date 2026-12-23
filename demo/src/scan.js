// #/scan view: camera, photo, paste and made-up samples. Loaded on first visit to #/scan.
// Decoded text lives only in this module's memory and the result element, and is cleared on unmount.
import { createZxingEngine } from "./scan/js/decode/engine-zxing.js";
import { createCameraController } from "./scan/js/media/camera.js";
import { decodePhotoFile } from "./scan/js/media/photo.js";
import { SAMPLES } from "./scan/js/core/samples.js";
import { analyse, renderScanResult, renderScanShell, anonymousRecord } from "./scan-view.js";

const SAMPLE_LABELS = { good: "Washington licence", era: "Washington, older AAMVA edition", future: "Oregon licence", canada: "British Columbia licence", broken: "unknown IIN, broken fields" };

let zxLoad = null;
function loadZxRuntime() {
  if (globalThis.ZXingWASM) return Promise.resolve();
  if (!zxLoad) zxLoad = new Promise((ok, no) => {
    const s = document.createElement("script");
    s.src = "scan/vendor/zx.js";
    s.onload = ok; s.onerror = () => no(new Error("decoder runtime did not load"));
    document.head.appendChild(s);
  });
  return zxLoad;
}
const zxing = createZxingEngine({
  getWasmBytes: () => loadZxRuntime().then(() => fetch("scan/assets/decoder.wasm")).then(r => { if (!r.ok) throw new Error("decoder not available offline yet"); return r.arrayBuffer(); })
});

export async function mount(main, { loadJson, live }) {
  // Both files are loaded (and precached) before any decode, so a result makes no request.
  const [idx, guide] = await Promise.all([loadJson("data/scan-index.json"), loadJson("data/guide.json")]);
  const samples = Object.keys(SAMPLES).map(key => ({ key, label: SAMPLE_LABELS[key] || key }));
  main.innerHTML = renderScanShell(samples);
  const $ = id => document.getElementById(id);
  const result = $("scan-result"), status = $("scan-status"), text = $("scan-text");
  const say = (t, err) => { status.textContent = t; status.className = err ? "err" : "muted"; };

  let record = null;
  // Clipboard only; nothing is sent. Falls back to a hidden textarea where the clipboard API is not allowed.
  async function copyRecord() {
    if (!record) return;
    try { await navigator.clipboard.writeText(record); say("Copied the anonymous record. Nothing was sent."); }
    catch {
      const ta = document.createElement("textarea"); ta.value = record; ta.setAttribute("readonly", ""); document.body.appendChild(ta); ta.select();
      try { document.execCommand("copy"); say("Copied the anonymous record. Nothing was sent."); } catch { say("Could not copy. Select and copy it by hand.", true); }
      ta.remove();
    }
  }
  const controls = $("scan-controls"), heading = $("view-heading");
  // Result first (section 20.1 item 1): fold the controls away and bring the result to the top of the screen.
  function show(raw, source) {
    const a = analyse(raw, idx, guide);
    record = anonymousRecord(a, idx, source);
    result.innerHTML = renderScanResult(a, idx, guide);
    const ex = $("scan-export"); if (ex) ex.addEventListener("click", copyRecord);
    const more = document.querySelector(".scan-more"); if (more) more.open = false;
    const h = $("h-res");
    if (h) { (h.closest("section") || h).scrollIntoView({ block: "nearest" }); h.focus({ preventScroll: true }); }
    if (live) live.textContent = h ? h.textContent : "";
    for (const id of ["scan-clear", "scan-again"]) { const b = $(id); if (b) b.addEventListener("click", again); }
  }
  function wipe() { record = null; result.innerHTML = ""; text.value = ""; $("scan-sample").value = ""; say(""); controls.hidden = false; }
  function again() { wipe(); window.scrollTo(0, 0); $("scan-camera").focus({ preventScroll: true }); if (heading) heading.scrollIntoView({ block: "start" }); }

  const camera = createCameraController({
    videoEl: $("scan-video"), camEl: $("scan-cam"), scanBtn: $("scan-camera"), stopBtn: $("scan-stop"), torchBtn: $("scan-torch"),
    zoomLbl: $("scan-zoom-label"), zoomInput: $("scan-zoom"), getUseNative: () => true, zxingEngine: zxing,
    // The prototype's message about serving prototype/src does not apply here.
    onStatus: (t, err) => say(/secure page/.test(t) ? "The camera needs this page over https or on localhost. Paste text or read a photo instead." : t, err),
    onFound: raw => { say("Barcode read."); show(raw, "camera"); }
  });
  $("scan-camera").addEventListener("click", () => { loadZxRuntime().catch(() => {}); camera.start(); });
  $("scan-stop").addEventListener("click", () => camera.stop());
  $("scan-torch").addEventListener("click", () => camera.toggleTorch());
  $("scan-zoom").addEventListener("input", e => camera.setZoom(e.target.value));
  // The phone's own detector can return a barcode that is not the AAMVA text. Then the bundled decoder gets a turn.
  const looksAamva = s => /ANSI |AAMVA/.test(s || "");
  async function readPhoto(f) {
    let r = await decodePhotoFile(f, { useNative: true, zxingEngine: zxing });
    if (r && r.text && !looksAamva(r.text)) {
      try { const r2 = await decodePhotoFile(f, { useNative: false, zxingEngine: zxing }); if (r2 && looksAamva(r2.text)) r = r2; } catch { /* keep the first result */ }
    }
    return r;
  }
  const onPhoto = e => {
    const f = e.target.files && e.target.files[0]; e.target.value = "";
    if (!f) return;
    say("Reading the photo.");
    readPhoto(f).then(r => {
      if (r && r.text) { say("Barcode read from the photo."); show(r.text, "photo"); }
      else say("No barcode found in the photo. Try closer, flatter, with less glare.", true);
    }, err => say("Could not read the photo: " + (err && err.message ? err.message : err), true));
  };
  $("scan-photo").addEventListener("change", onPhoto);
  $("scan-photo-cam").addEventListener("change", onPhoto);
  $("scan-form").addEventListener("submit", e => { e.preventDefault(); if (text.value.trim()) show(text.value, "paste"); else say("Paste the barcode text first.", true); });
  $("scan-sample").addEventListener("change", e => { const k = e.target.value; if (SAMPLES[k]) { say("Made-up sample. Fictional data."); show(SAMPLES[k], "test"); } });
  const onHide = () => { if (document.hidden && camera.isActive()) { camera.stop(); say("Camera stopped because the page was hidden."); } };
  document.addEventListener("visibilitychange", onHide);

  return function unmount() {
    camera.stop();
    document.removeEventListener("visibilitychange", onHide);
    wipe();
  };
}

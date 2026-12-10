// Application entrypoint: connects asset loading, media capture, decoding, domain rules, CA verification, and UI rendering.

import { check, iso, SAMPLES } from "../core/index.js";
import { CA_PROD, caApplies, caRows, caSigCheck, caMerge, caLogText } from "../verify/ca-vc.js";
import { createZxingEngine } from "../decode/engine-zxing.js";
import { triggerHaptic, playScanBeep } from "../media/feedback.js";
import { createCameraController } from "../media/camera.js";
import { decodePhotoFile } from "../media/photo.js";
import { loadReferenceData, loadWasmBytes, loadCaSdk } from "../env/assets.js";
import { renderResult } from "./render.js";
import { createDevPanel } from "./dev-panel.js";
import { buildReport, downloadFile, makeTimestamp } from "./report.js";

const $ = id => document.getElementById(id);

function camMsg(t, err) {
  $("camMsg").textContent = t;
  $("camMsg").className = err ? "err" : "note";
}

function copyText(text, done) {
  if (navigator.clipboard && window.isSecureContext) {
    navigator.clipboard.writeText(text).then(done, () => {
      document.execCommand("copy");
      done();
    });
  } else {
    document.execCommand("copy");
    done();
  }
}

const dataPromise = loadReferenceData();
const zxingEngine = createZxingEngine({ getWasmBytes: loadWasmBytes });

let exactText = null;
let decodedFrom = "paste";
let showSeq = 0;
let caRevChecking = false;
const sessionLog = [];
const SESSION_TS = makeTimestamp(new Date(), true);

const dev = createDevPanel({
  devEl: $("dev"),
  devToggleBtn: $("devToggle"),
  devTodayInput: $("devToday"),
  skipCAInput: $("skipCA"),
  revCAInput: $("revCA"),
  showCtlInput: $("showCtl"),
  useNativeInput: $("useNative"),
  devRecheckBtn: $("devRecheck"),
  hasRawText: () => Boolean($("raw").value),
  onRecheck: () => show(),
  onEngineChange: native => {
    camera.stop();
    camera.resetEngine();
    camMsg(native ? "Android/Chrome native reader prioritized for next scan." : "Bundled open-source decoder selected.");
  }
});

const camera = createCameraController({
  videoEl: $("video"),
  camEl: $("cam"),
  scanBtn: $("scan"),
  stopBtn: $("stopScan"),
  torchBtn: $("torch"),
  zoomLbl: $("zoomLbl"),
  zoomInput: $("zoom"),
  getUseNative: dev.isUseNative,
  zxingEngine,
  onStatus: camMsg,
  onFound: (text, engine) => ingestData(text, { source: "camera", engine })
});

function draw(res, tables) {
  const today = dev.devToday() || undefined;
  const view = renderResult(res, { today, decodedFrom, showCtl: dev.isShowCtl(), tables });
  $("out").innerHTML = view.html;
  caRevChecking = false;

  if (view.hasObs) {
    $("obsCopy").onclick = () => {
      const t = $("obsText");
      t.select();
      copyText(t.value, () => camMsg("Observation copied. Nothing was sent."));
    };
  }
  if (view.hasRevBtn) {
    $("caRevBtn").onclick = () => caCheckRevocation(res, tables);
  }
  if (view.hasCaLog) {
    $("caLogCopy").onclick = () => {
      copyText(caLogText(res), () => camMsg("Report copied. Nothing else was sent."));
    };
  }

  sessionLog.push(buildReport(res, tables));
  $("dlReport").onclick = () => {
    downloadFile("id-check-report-" + makeTimestamp(new Date(), false) + ".json", JSON.stringify(buildReport(res, tables), null, 2), "application/json");
  };
  $("dlSession").onclick = () => {
    const jsonl = sessionLog.map(r => JSON.stringify(r)).join("\n") + "\n";
    downloadFile("id-check-log-" + SESSION_TS + ".jsonl", jsonl, "application/x-ndjson");
  };
}

function caCheckRevocation(res, tables) {
  if (caRevChecking) return;
  caRevChecking = true;
  const btn = $("caRevBtn");
  if (btn) {
    btn.disabled = true;
    btn.textContent = "Checking…";
  }
  caSigCheck(res.raw, CA_PROD, tables.caDid, globalThis.cadmvVerify, true).then(rows => {
    caRevChecking = false;
    const revRow = rows.find(r => r.what === "Revocation");
    if (revRow) {
      res.checks = res.checks.filter(c => c.what !== "Revocation").concat([revRow]);
    }
    if (rows.log) {
      res.caLog = res.caLog || {};
      res.caLog.live = rows.log;
    }
    draw(res, tables);
  });
}

async function show() {
  const tables = await dataPromise;
  const text = exactText || $("raw").value;
  const today = dev.devToday();
  const res = check(text, today || undefined, tables.designEras, tables);
  const seq = ++showSeq;
  res.raw = text;
  if (today) res.devDate = iso(today);
  draw(res, tables);

  // California VC Barcode present: load the SDK (first time only), check offline, replace the placeholder row.
  // The library is never loaded for any other card. Developers can skip it.
  if (caApplies(res, tables.iins) && !dev.isSkipCA()) {
    const loaded = await loadCaSdk();
    if (!loaded) {
      caMerge(res, caRows(null, new Error("The signature library did not load"), CA_PROD));
      draw(res, tables);
      return;
    }
    const rows = await caSigCheck(text, CA_PROD, tables.caDid, globalThis.cadmvVerify, false);
    if (seq === showSeq) {
      caMerge(res, rows);
      draw(res, tables);
      const sigValid = rows.some(r => r.level === "OK" && r.what === "California signature: valid");
      const revUnknown = rows.some(r => r.what === "Revocation" && r.level === "INFO");
      if (sigValid && revUnknown && dev.isAutoRevCA()) {
        caCheckRevocation(res, tables);
      }
    }
  }
}

function ingestData(text, meta) {
  if (!text) return;
  exactText = text;
  decodedFrom = (meta && meta.source) || "paste";
  $("raw").value = text;
  if (meta && meta.source === "camera") {
    camMsg("Barcode read (" + text.length + " characters via " + (meta.engine || "decoder") + "). Camera stopped.");
    triggerHaptic(60);
    playScanBeep();
  } else if (meta && meta.source === "photo") {
    camMsg("Barcode read from photo (" + text.length + " characters via " + (meta.engine || "decoder") + "). Photo discarded.");
    triggerHaptic(40);
    playScanBeep();
  }
  show();
}

$("go").onclick = () => show();
$("raw").addEventListener("input", () => { exactText = null; decodedFrom = "paste"; });
$("clear").onclick = () => {
  camera.stop();
  camMsg("");
  exactText = null;
  $("raw").value = "";
  $("out").innerHTML = "";
  $("sample").value = "";
  if ($("quickSample")) $("quickSample").value = "";
};
$("sample").onchange = function() {
  if (this.value) {
    if ($("quickSample")) $("quickSample").value = this.value;
    exactText = SAMPLES[this.value];
    decodedFrom = "test";
    $("raw").value = exactText;
    show();
  }
};
if ($("quickSample")) {
  $("quickSample").onchange = function() {
    if (this.value) {
      $("sample").value = this.value;
      $("sample").onchange();
    }
  };
}

$("scan").onclick = () => camera.start();
$("stopScan").onclick = () => { camera.stop(); camMsg("Camera stopped."); };
$("torch").onclick = camera.toggleTorch;
$("zoom").oninput = function() { camera.setZoom(this.value); };

$("photoBtn").onclick = () => $("photo").click();
$("photo").onchange = function() {
  const f = this.files && this.files[0];
  this.value = "";
  if (!f) return;
  if (typeof createImageBitmap !== "function") {
    camMsg("This browser cannot read photos here. Use camera or paste text in Developer options.", true);
    return;
  }
  camera.stop();
  camMsg("Reading photo...");
  decodePhotoFile(f, { useNative: dev.isUseNative(), zxingEngine }).then(res => {
    const text = res ? res.text : null;
    if (text) ingestData(text, { source: "photo", engine: res.engine });
    else camMsg("No barcode found in the photo. Try closer, flatter, with less glare.", true);
  }, e => {
    camMsg("Could not read the photo: " + (e && e.message ? e.message : e), true);
  });
};

document.addEventListener("visibilitychange", () => {
  if (document.hidden && camera.isActive()) {
    camera.stop();
    camMsg("Camera stopped because the page was hidden.");
  }
});
window.addEventListener("pagehide", camera.stop);

// Minimal test hook for browser automation (works identically in dev ESM mode and single-file IIFE build).
globalThis.__idTray = {
  show,
  caSigCheck,
  startCamera: opts => camera.start(opts),
  stopCamera: camera.stop
};

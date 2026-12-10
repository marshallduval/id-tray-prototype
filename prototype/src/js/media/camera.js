// Camera media acquisition, torch-first mobile flow, and frame-decoding loop.

import { TILTS, rotateImage } from "../decode/image-rotate.js";
import { probeNativePdf417 } from "../decode/engine-native.js";

export function createCameraController({
  videoEl, camEl, scanBtn, stopBtn, torchBtn, zoomLbl, zoomInput,
  getUseNative, zxingEngine, onStatus, onFound
}) {
  const cam = { stream: null, timer: null, busy: false, native: null, track: null, torchOn: false, torchError: false, tilt: 0 };
  const grab = document.createElement("canvas");

  function setTorch(enabled) {
    if (!cam.track) return Promise.resolve(false);
    return cam.track.applyConstraints({ advanced: [{ torch: enabled }] }).then(() => {
      cam.torchOn = enabled;
      cam.torchError = false;
      torchBtn.textContent = enabled ? "Turn torch off" : "Turn torch on";
      torchBtn.setAttribute("aria-pressed", enabled ? "true" : "false");
      return true;
    }).catch(() => {
      cam.torchError = true;
      cam.torchOn = !enabled;
      torchBtn.textContent = cam.torchOn ? "Turn torch off" : "Turn torch on";
      torchBtn.setAttribute("aria-pressed", cam.torchOn ? "true" : "false");
      return false;
    });
  }

  function stop() {
    if (cam.timer) clearInterval(cam.timer);
    cam.timer = null;
    cam.busy = false;
    if (cam.stream) cam.stream.getTracks().forEach(t => t.stop());
    cam.stream = null;
    cam.track = null;
    cam.torchOn = false;
    cam.torchError = false;
    videoEl.srcObject = null;
    camEl.hidden = true;
    stopBtn.hidden = true;
    torchBtn.hidden = true;
    zoomLbl.hidden = true;
    scanBtn.hidden = false;
    torchBtn.disabled = false;
    torchBtn.textContent = "Turn torch on";
    torchBtn.setAttribute("aria-pressed", "false");
  }

  function resetEngine() {
    cam.native = null;
  }

  function pickDecoder() {
    if (cam.native !== null) return Promise.resolve();
    cam.native = false;
    if (!getUseNative()) return zxingEngine.ready();
    return probeNativePdf417().then(det => {
      if (det) {
        cam.native = det;
        return Promise.resolve();
      }
      return zxingEngine.ready();
    });
  }

  function tick() {
    if (cam.busy || !cam.stream || videoEl.readyState < 2 || !videoEl.videoWidth) return;
    cam.busy = true;
    let p;
    if (cam.native) {
      p = cam.native.detect(videoEl).then(
        r => (r.length ? r[0].rawValue : null),
        () => { cam.native = false; return null; }
      );
    } else {
      const k = cam.tilt++;
      const crop = k % 2 === 1;
      const deg = TILTS[Math.floor(k / 2) % TILTS.length];
      const sx = crop ? videoEl.videoWidth * 0.1 : 0;
      const sy = crop ? videoEl.videoHeight * 0.2 : 0;
      const sw = crop ? videoEl.videoWidth * 0.8 : videoEl.videoWidth;
      const sh = crop ? videoEl.videoHeight * 0.6 : videoEl.videoHeight;
      const s = Math.min(1, 1920 / sw);
      grab.width = Math.round(sw * s);
      grab.height = Math.round(sh * s);
      const g = grab.getContext("2d", { willReadFrequently: true });
      g.drawImage(videoEl, sx, sy, sw, sh, 0, 0, grab.width, grab.height);
      const fr = g.getImageData(0, 0, grab.width, grab.height);
      p = zxingEngine.decode(deg ? rotateImage(fr, deg) : fr);
    }
    p.then(
      text => {
        cam.busy = false;
        if (text && cam.stream) {
          const engine = cam.native ? "Android native BarcodeDetector" : zxingEngine.name;
          stop();
          onFound(text, engine);
        }
      },
      e => {
        cam.busy = false;
        stop();
        onStatus("Decoder error: " + (e && e.message ? e.message : e), true);
      }
    );
  }

  function start(opts = {}) {
    if (!window.isSecureContext || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      onStatus(
        "The camera needs a secure page (https or localhost). Serve prototype/src with: python -m http.server 8000 --bind 127.0.0.1 and open http://localhost:8000/ (or build dist/barcode-check.html for offline file use). A phone cannot reach a laptop's localhost: use Chrome on the laptop, or serve over https. You can still paste text from a scanner app in Developer options.",
        true
      );
      return;
    }
    onStatus("Starting camera...");
    navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: "environment" }, width: { ideal: 1920, max: 2560 }, height: { ideal: 1080, max: 1440 } },
      audio: false
    }).then(stream => {
      cam.stream = stream;
      cam.track = stream.getVideoTracks()[0];
      videoEl.srcObject = stream;
      camEl.hidden = false;
      stopBtn.hidden = false;
      scanBtn.hidden = true;
      camEl.scrollIntoView({ behavior: "smooth", block: "start" });
      const caps = cam.track.getCapabilities ? cam.track.getCapabilities() : {};
      torchBtn.hidden = !caps.torch;
      if (caps.focusMode && caps.focusMode.indexOf("continuous") >= 0) {
        cam.track.applyConstraints({ advanced: [{ focusMode: "continuous" }] }).catch(() => {});
      }
      if (caps.zoom && caps.zoom.max > caps.zoom.min) {
        zoomInput.min = caps.zoom.min;
        zoomInput.max = Math.min(caps.zoom.max, 8);
        zoomInput.step = caps.zoom.step || 0.1;
        const cur = cam.track.getSettings ? cam.track.getSettings().zoom : null;
        zoomInput.value = cur || caps.zoom.min;
        zoomLbl.hidden = false;
      }
      return videoEl.play().then(() => {
        if (!caps.torch) return;
        torchBtn.disabled = true;
        return setTorch(true).then(() => { torchBtn.disabled = false; });
      });
    }).then(() => (opts.skipDecode ? Promise.resolve() : pickDecoder())).then(() => {
      onStatus(
        "Point camera at the barcode on the back of the card. Hold steady, fill the reticle, avoid glare." +
        (cam.torchError ? " Torch could not be enabled; scanning continues without it." : (cam.torchOn ? " Torch is on." : "")),
        cam.torchError
      );
      if (!opts.skipDecode) cam.timer = setInterval(tick, 160);
    }).catch(e => {
      stop();
      const n = e && e.name;
      onStatus(
        n === "NotAllowedError" || n === "SecurityError"
          ? "Camera permission was refused. Allow the camera for this page in the browser's site settings, then try again."
          : n === "NotFoundError" || n === "OverconstrainedError"
            ? "No camera found."
            : "Could not start the camera or the decoder: " + (e && e.message ? e.message : n),
        true
      );
    });
  }

  function toggleTorch() {
    if (!cam.track) return;
    const enabled = !cam.torchOn;
    torchBtn.disabled = true;
    setTorch(enabled).then(ok => {
      torchBtn.disabled = false;
      onStatus(
        ok
          ? ("Torch " + (enabled ? "on" : "off") + ". Point camera at the barcode on the back of the card.")
          : ("Torch could not be " + (enabled ? "enabled" : "disabled") + "; scanning continues."),
        !ok
      );
    });
  }

  function setZoom(val) {
    if (!cam.track) return;
    cam.track.applyConstraints({ advanced: [{ zoom: +val }] }).catch(() => {
      onStatus("Zoom not available.", true);
    });
  }

  function isActive() {
    return Boolean(cam.stream);
  }

  return { start, stop, resetEngine, toggleTorch, setZoom, isActive };
}

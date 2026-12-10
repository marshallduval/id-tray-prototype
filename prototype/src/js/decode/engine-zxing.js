// zxing-wasm PDF417 decoder engine with lazy WASM loading and multi-tilt sweep.

import { TILTS, rotateImage } from "./image-rotate.js";

export function createZxingEngine({ getWasmBytes, getZXing = () => globalThis.ZXingWASM }) {
  let readyPromise = null;

  function ready() {
    if (!readyPromise) {
      readyPromise = Promise.resolve(getWasmBytes()).then(buf => {
        const zx = getZXing();
        if (!zx) throw new Error("ZXingWASM runtime is not loaded");
        // wasmBinary: no runtime CDN fetch. locateFile returns the bare name so no remote URL is ever built.
        return zx.prepareZXingModule({
          overrides: { wasmBinary: buf, locateFile: f => f },
          fireImmediately: true
        });
      });
    }
    return readyPromise;
  }

  // ImageData-like { data, width, height } -> decoded text (string, unchanged) or null.
  function decode(img) {
    return ready().then(() => {
      const zx = getZXing();
      return zx.readBarcodes(img, {
        formats: ["PDF417"],
        textMode: "Plain",
        tryHarder: true,
        tryRotate: true,
        tryInvert: true,
        tryDownscale: true,
        binarizer: "LocalAverage",
        maxNumberOfSymbols: 1
      });
    }).then(r => (r.length ? r[0].text : null));
  }

  // Try every angle in turn (photo path). Returns text or null.
  function decodeTilted(img) {
    let i = 0;
    function next() {
      if (i >= TILTS.length) return Promise.resolve(null);
      const deg = TILTS[i++];
      return decode(deg ? rotateImage(img, deg) : img).then(t => t || next());
    }
    return next();
  }

  return { name: "bundled zxing-wasm", ready, decode, decodeTilted };
}

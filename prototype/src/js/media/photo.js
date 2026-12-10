// In-memory ImageBitmap photo decoding (native BarcodeDetector first, then bundled WASM tilt sweep).

import { probeNativePdf417 } from "../decode/engine-native.js";

export function decodePhotoFile(file, { useNative, zxingEngine }) {
  return createImageBitmap(file).then(bmp => {
    function fallbackWasm() {
      const s = Math.min(1, 2400 / Math.max(bmp.width, bmp.height));
      const c = document.createElement("canvas");
      c.width = Math.round(bmp.width * s);
      c.height = Math.round(bmp.height * s);
      const g = c.getContext("2d");
      g.drawImage(bmp, 0, 0, c.width, c.height);
      if (bmp.close) bmp.close();
      const img = g.getImageData(0, 0, c.width, c.height);
      c.width = c.height = 0;
      return zxingEngine.decodeTilted(img).then(text => ({ text, engine: zxingEngine.name }));
    }

    if (!useNative) return fallbackWasm();
    return probeNativePdf417().then(det => {
      if (!det) return fallbackWasm();
      return det.detect(bmp).then(barcodes => {
        if (barcodes && barcodes.length && barcodes[0].rawValue) {
          if (bmp.close) bmp.close();
          return { text: barcodes[0].rawValue, engine: "Android native BarcodeDetector" };
        }
        return fallbackWasm();
      }).catch(() => fallbackWasm());
    });
  });
}

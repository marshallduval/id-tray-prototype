// Android / Chrome hardware-accelerated BarcodeDetector wrapper for PDF417.

export function probeNativePdf417() {
  if (typeof BarcodeDetector === "undefined" || !BarcodeDetector.getSupportedFormats) {
    return Promise.resolve(null);
  }
  return BarcodeDetector.getSupportedFormats().then(
    formats => (formats && formats.indexOf("pdf417") >= 0 ? new BarcodeDetector({ formats: ["pdf417"] }) : null),
    () => null
  );
}

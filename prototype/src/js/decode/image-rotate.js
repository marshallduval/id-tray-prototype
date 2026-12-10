// Small-angle image rotation helper for hand-held PDF417 tilts.
// zxing-cpp reads PDF417 only up to about 2-3 degrees of tilt in our tests (2026-11-25).

export const TILTS = [0, -3, 3, -6, 6, -9, 9, -12, 12, -15, 15, -18, 18];

export function rotateImage(img, deg) {
  const a = deg * Math.PI / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  const w = img.width;
  const h = img.height;
  const out = new Uint8ClampedArray(w * h * 4).fill(255);
  const d = img.data;
  const cx = w / 2;
  const cy = h / 2;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = x - cx;
      const dy = y - cy;
      const sx = Math.round(c * dx + s * dy + cx);
      const sy = Math.round(-s * dx + c * dy + cy);
      if (sx >= 0 && sx < w && sy >= 0 && sy < h) {
        const i = (sy * w + sx) * 4;
        const o = (y * w + x) * 4;
        out[o] = d[i];
        out[o + 1] = d[i + 1];
        out[o + 2] = d[i + 2];
      }
    }
  }
  return { data: out, width: w, height: h };
}

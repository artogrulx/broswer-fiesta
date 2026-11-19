'use strict';
// Runs inside a browser page: decode the test-pattern header from a canvas or an image.
// Exported as a string so tests can pass it to page.evaluate / addInitScript.
module.exports.readPattern = function readPattern(source) {
  // source: HTMLCanvasElement | ImageBitmap | HTMLImageElement
  const w = source.width, h = source.height;
  const cv = document.createElement('canvas'); cv.width = w; cv.height = 40;
  const g = cv.getContext('2d', { willReadFrequently: true }); g.drawImage(source, 0, 0);
  const px = g.getImageData(0, 0, w, 40).data, B = 20, X0 = 10, Y = 20;
  const lum = i => { const x = Math.round(X0 + i * B + B / 2), o = (Y * w + x) * 4; return (px[o] + px[o + 1] + px[o + 2]) / 3; };
  const white = lum(0), black = lum(1);
  if (!(white > 180 && black < 75)) return null; // header not present
  const mid = (white + black) / 2; let n = 0, ts = 0;
  for (let i = 0; i < 16; i++) n = n * 2 + (lum(2 + i) > mid ? 1 : 0);
  for (let i = 0; i < 32; i++) ts = ts * 2 + (lum(18 + i) > mid ? 1 : 0);
  return { n, ts, width: w, height: h };
};

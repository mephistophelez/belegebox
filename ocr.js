// ocr.js – Tesseract.js OCR-Wrapper
'use strict';

let worker = null;
let aktiverFortschritt = null;

async function initOCR() {
  if (worker) return;
  worker = await Tesseract.createWorker(['deu', 'eng'], 1, {
    logger: m => {
      if (aktiverFortschritt) aktiverFortschritt(m.status, m.progress ?? 0);
    }
  });
}

/**
 * Erkennt Text in einem Bild.
 * @param {Blob|File|HTMLImageElement|HTMLCanvasElement} bildQuelle
 * @param {function(string, number): void} [onFortschritt]
 * @returns {Promise<string>}
 */
async function erkennText(bildQuelle, onFortschritt) {
  aktiverFortschritt = onFortschritt ?? null;
  await initOCR();
  const { data: { text } } = await worker.recognize(bildQuelle);
  return text;
}

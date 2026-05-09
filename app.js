// app.js – BelegBox PWA (IndexedDB-Version)
'use strict';

// ──────────────── Konstanten ────────────────
const MAX_PX    = 2048;
const MAX_BYTES = 20 * 1024 * 1024; // 20 MB
const DB_NAME   = 'belegbox';
const DB_VER    = 1;
const STORE     = 'belege';

// ──────────────── State ────────────────
let db            = null;
let kameraStream  = null;
let aktuellesBild = null; // Blob

const $ = id => document.getElementById(id);

// ──────────────── Init ────────────────
document.addEventListener('DOMContentLoaded', async () => {
  // Service Worker registrieren
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }

  db = await dbOeffnen();

  $('btn-kamera').onclick      = kameraStarten;
  $('btn-kamera-stop').onclick = kameraBeenden;
  $('btn-aufnahme').onclick    = fotoAufnehmen;
  $('datei-input').onchange    = dateiWaehlen;
  $('btn-speichern').onclick   = belegSpeichern;
  $('btn-verwerfen').onclick   = vorschauVerwerfen;
  $('suche').oninput           = listeAktualisieren;
  $('btn-export').onclick      = exportJSON;
  $('lightbox-close').onclick  = lightboxSchliessen;
  $('lightbox-bg').onclick     = lightboxSchliessen;

  await listeAktualisieren();
});

// ──────────────── IndexedDB ────────────────
function dbOeffnen() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VER);
    req.onupgradeneeded = e => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const store = db.createObjectStore(STORE, { keyPath: 'id', autoIncrement: true });
        store.createIndex('datum', 'datum', { unique: false });
      }
    };
    req.onsuccess = e => resolve(e.target.result);
    req.onerror   = e => reject(e.target.error);
  });
}

function dbAlle() {
  return new Promise((resolve, reject) => {
    const tx  = db.transaction(STORE, 'readonly');
    const req = tx.objectStore(STORE).getAll();
    req.onsuccess = e => resolve(e.target.result.reverse()); // neueste zuerst
    req.onerror   = e => reject(e.target.error);
  });
}

function dbSpeichern(eintrag) {
  return new Promise((resolve, reject) => {
    const tx  = db.transaction(STORE, 'readwrite');
    const req = tx.objectStore(STORE).add(eintrag);
    req.onsuccess = e => resolve(e.target.result);
    req.onerror   = e => reject(e.target.error);
  });
}

function dbLoeschen(id) {
  return new Promise((resolve, reject) => {
    const tx  = db.transaction(STORE, 'readwrite');
    const req = tx.objectStore(STORE).delete(id);
    req.onsuccess = () => resolve();
    req.onerror   = e => reject(e.target.error);
  });
}

// ──────────────── Kamera ────────────────
async function kameraStarten() {
  try {
    kameraStream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 } },
      audio: false
    });
    $('kamera-video').srcObject = kameraStream;
    $('kamera-bereich').hidden  = false;
    $('vorschau-bereich').hidden = true;
  } catch (e) {
    zeigeStatus('Kamera nicht verfügbar: ' + e.message, 'fehler');
  }
}

function kameraBeenden() {
  if (kameraStream) {
    kameraStream.getTracks().forEach(t => t.stop());
    kameraStream = null;
  }
  $('kamera-bereich').hidden = true;
}

function fotoAufnehmen() {
  bildZuBlob($('kamera-video')).then(blob => {
    aktuellesBild = blob;
    zeigeVorschau(blob);
    kameraBeenden();
  });
}

// ──────────────── Datei-Upload ────────────────
function dateiWaehlen(e) {
  const datei = e.target.files[0];
  if (!datei) return;
  e.target.value = '';

  if (!datei.type.startsWith('image/')) {
    zeigeStatus('Ungültiger Dateityp – nur Bilder erlaubt.', 'fehler');
    return;
  }
  if (datei.size > MAX_BYTES) {
    zeigeStatus('Datei zu groß – maximal 20 MB erlaubt.', 'fehler');
    return;
  }

  const img = new Image();
  const url = URL.createObjectURL(datei);
  img.onload = () => {
    URL.revokeObjectURL(url);
    bildZuBlob(img).then(blob => {
      aktuellesBild = blob;
      zeigeVorschau(blob);
    });
  };
  img.onerror = () => {
    URL.revokeObjectURL(url);
    zeigeStatus('Bild konnte nicht gelesen werden.', 'fehler');
  };
  img.src = url;
}

// ──────────────── Bildverarbeitung ────────────────
function bildZuBlob(quelle) {
  const canvas = $('canvas');
  const w = quelle.naturalWidth  ?? quelle.videoWidth;
  const h = quelle.naturalHeight ?? quelle.videoHeight;

  let sw = w, sh = h;
  if (w > MAX_PX || h > MAX_PX) {
    const s = MAX_PX / Math.max(w, h);
    sw = Math.round(w * s);
    sh = Math.round(h * s);
  }

  canvas.width  = sw;
  canvas.height = sh;
  canvas.getContext('2d').drawImage(quelle, 0, 0, sw, sh);

  return new Promise((res, rej) =>
    canvas.toBlob(b => b ? res(b) : rej(new Error('Canvas-Konvertierung fehlgeschlagen')), 'image/jpeg', 0.88)
  );
}

function zeigeVorschau(blob) {
  const url = URL.createObjectURL(blob);
  $('vorschau-bild').src       = url;
  $('vorschau-bereich').hidden = false;
}

function vorschauVerwerfen() {
  const img = $('vorschau-bild');
  if (img.src.startsWith('blob:')) URL.revokeObjectURL(img.src);
  img.src                      = '';
  $('vorschau-bereich').hidden = true;
  aktuellesBild = null;
}

// ──────────────── Beleg speichern ────────────────
async function belegSpeichern() {
  if (!aktuellesBild) return;

  $('btn-speichern').disabled = true;
  zeigeStatus('Starte OCR…');

  // Blob → Base64 für IndexedDB
  const base64 = await blobZuBase64(aktuellesBild);

  let ocrText = '';
  try {
    ocrText = await erkennText(aktuellesBild, (status, progress) => {
      const meldungen = {
        'loading tesseract core':      'Tesseract wird geladen…',
        'loading language traineddata':'Sprachdaten laden… (einmalig ~25 MB)',
        'initializing api':            'Initialisierung…',
        'recognizing text':            `OCR läuft… ${Math.round(progress * 100)} %`
      };
      zeigeStatus(meldungen[status] ?? status);
    });
  } catch {
    zeigeStatus('OCR fehlgeschlagen – Beleg wird ohne Text gespeichert.', 'fehler');
  }

  try {
    await dbSpeichern({
      datum:  heuteDatum(),
      ts:     Date.now(),
      foto:   base64,
      mime:   'image/jpeg',
      text:   ocrText.trim()
    });

    vorschauVerwerfen();
    await listeAktualisieren();
    zeigeStatus('Beleg gespeichert ✓', 'erfolg');
  } catch (e) {
    zeigeStatus('Fehler beim Speichern: ' + e.message, 'fehler');
  } finally {
    $('btn-speichern').disabled = false;
  }
}

// ──────────────── Liste ────────────────
async function listeAktualisieren() {
  let alle;
  try { alle = await dbAlle(); }
  catch { alle = []; }

  const query = ($('suche').value ?? '').toLowerCase().trim();

  const sichtbar = query
    ? alle.filter(b =>
        (b.text ?? '').toLowerCase().includes(query) ||
        (b.datum ?? '').includes(query)
      )
    : alle;

  const n = sichtbar.length;
  $('anzahl').textContent        = `(${n})`;
  $('anzahl-header').textContent = `${alle.length} Belege`;

  const container = $('belege-liste');
  container.innerHTML = '';

  if (sichtbar.length === 0) {
    const p = document.createElement('p');
    p.className   = 'leer-hinweis';
    p.textContent = alle.length === 0
      ? 'Noch keine Belege – füge deinen ersten hinzu!'
      : 'Keine Treffer.';
    container.appendChild(p);
    return;
  }

  sichtbar.forEach(b => container.appendChild(erstelleKarte(b)));
}

function erstelleKarte(beleg) {
  const div = document.createElement('div');
  div.className = 'beleg-karte';
  div.setAttribute('role', 'listitem');

  const img     = document.createElement('img');
  img.className = 'beleg-thumb';
  img.alt       = `Beleg ${beleg.datum}`;
  img.src       = beleg.foto; // base64 data-URL
  img.onclick   = () => lightboxOeffnen(beleg.foto);

  const info = document.createElement('div');
  info.className = 'beleg-info';

  const datum = document.createElement('div');
  datum.className   = 'beleg-datum';
  const zeit = beleg.ts ? new Date(beleg.ts).toLocaleTimeString('de-AT', { hour: '2-digit', minute: '2-digit' }) : '';
  datum.textContent = `${beleg.datum}${zeit ? '  ·  ' + zeit : ''}`;

  const text = document.createElement('div');
  text.className   = 'beleg-text';
  text.textContent = beleg.text || '(kein Text erkannt)';

  info.append(datum, text);

  const del = document.createElement('button');
  del.className   = 'beleg-del';
  del.textContent = '🗑';
  del.title       = 'Beleg löschen';
  del.onclick     = async e => {
    e.stopPropagation();
    if (!confirm('Beleg wirklich löschen?')) return;
    await dbLoeschen(beleg.id);
    await listeAktualisieren();
  };

  div.append(img, info, del);
  return div;
}

// ──────────────── Lightbox ────────────────
function lightboxOeffnen(src) {
  $('lightbox-img').src = src;
  $('lightbox').classList.add('offen');
  document.body.style.overflow = 'hidden';
}

function lightboxSchliessen() {
  $('lightbox').classList.remove('offen');
  $('lightbox-img').src = '';
  document.body.style.overflow = '';
}

// ──────────────── Export ────────────────
async function exportJSON() {
  try {
    const alle = await dbAlle();
    // Fotos aus Export weglassen (zu groß) – nur Metadaten
    const data = alle.map(({ id, datum, ts, text }) => ({ id, datum, ts, text }));
    const blob = new Blob([JSON.stringify({ exportiert: new Date().toISOString(), belege: data }, null, 2)], { type: 'application/json' });
    const url  = URL.createObjectURL(blob);
    const a    = document.createElement('a');
    a.href     = url;
    a.download = `belegbox-export-${heuteDatum()}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  } catch (e) {
    zeigeStatus('Export fehlgeschlagen: ' + e.message, 'fehler');
  }
}

// ──────────────── Hilfsfunktionen ────────────────
function heuteDatum() {
  return new Date().toISOString().slice(0, 10);
}

function blobZuBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload  = () => resolve(reader.result); // data:image/jpeg;base64,...
    reader.onerror = () => reject(new Error('FileReader-Fehler'));
    reader.readAsDataURL(blob);
  });
}

function zeigeStatus(text, typ = '') {
  const el = $('status');
  el.textContent = text;
  el.className   = typ;
  if (typ === 'erfolg') {
    setTimeout(() => { el.textContent = ''; el.className = ''; }, 3000);
  }
}

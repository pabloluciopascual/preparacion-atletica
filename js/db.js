// Acceso a IndexedDB. Todas las escrituras que deben ser atómicas se hacen en
// una sola transacción: o se aplican completas o no se aplica nada.

import { DB_NAME, SCHEMA_VERSION } from './config.js';
import { ALL_STORES, DATA_STORES, DB_UPGRADES, DATA_MIGRATIONS, keyPathOf } from './schema.js';

let dbPromise = null;
let onVersionChange = () => {};

export function setVersionChangeHandler(fn) { onVersionChange = fn; }

export function newId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map(x => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export const nowISO = () => new Date().toISOString();

function reqP(req) {
  return new Promise((res, rej) => {
    req.onsuccess = () => res(req.result);
    req.onerror = () => rej(req.error);
  });
}

function txDone(tx) {
  return new Promise((res, rej) => {
    tx.oncomplete = () => res();
    tx.onabort = () => rej(tx.error || new Error('Transacción cancelada'));
    tx.onerror = () => { /* se gestiona en onabort */ };
  });
}

// Migra los registros existentes dentro de la transacción de actualización.
function runLocalDataMigration(tx, version) {
  const fn = DATA_MIGRATIONS[version];
  if (!fn) return;
  const data = {};
  let pending = DATA_STORES.length;
  for (const s of DATA_STORES) {
    if (!tx.objectStoreNames.contains(s)) { data[s] = []; if (--pending === 0) write(); continue; }
    const r = tx.objectStore(s).getAll();
    r.onsuccess = () => { data[s] = r.result; if (--pending === 0) write(); };
  }
  function write() {
    const out = fn(data);
    for (const s of DATA_STORES) {
      if (!tx.objectStoreNames.contains(s)) continue;
      const os = tx.objectStore(s);
      os.clear();
      for (const rec of out[s] || []) os.put(rec);
    }
  }
}

export class NewerDataError extends Error {
  constructor(found) {
    super(`Los datos guardados usan el formato ${found}, más nuevo que el de esta versión de la app (${SCHEMA_VERSION}). No se ha modificado nada. Actualiza la app o pide una versión corregida.`);
    this.name = 'NewerDataError';
  }
}

async function existingVersion() {
  try {
    const list = await indexedDB.databases?.();
    if (!list) return null;               // navegador sin esta función
    return list.find(d => d.name === DB_NAME)?.version ?? 0;
  } catch { return null; }
}

// Antes de migrar a un formato nuevo, guarda una copia interna con los datos
// tal como estaban (abriendo la base en su versión actual, sin modificarla).
async function snapshotBeforeMigration(fromVersion) {
  const db = await new Promise((res, rej) => {
    const r = indexedDB.open(DB_NAME, fromVersion);
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
    r.onupgradeneeded = () => { r.transaction.abort(); };
  });
  try {
    const stores = DATA_STORES.filter(s => db.objectStoreNames.contains(s));
    if (!db.objectStoreNames.contains('snapshots')) return;
    const rtx = db.transaction(stores);
    const data = Object.fromEntries(await Promise.all(stores.map(async s => [s, await reqP(rtx.objectStore(s).getAll())])));
    const exportedAt = nowISO();
    const counts = countData(data);
    const payload = { app: 'preparacion-atletica', schemaVersion: fromVersion, appVersion: 'anterior', exportedAt, counts, data };
    const wtx = db.transaction('snapshots', 'readwrite');
    wtx.objectStore('snapshots').put({ id: newId(), createdAt: exportedAt, reason: `Antes de actualizar el formato de datos (${fromVersion} → ${SCHEMA_VERSION})`, auto: false, schemaVersion: fromVersion, appVersion: 'anterior', counts, payload });
    await txDone(wtx);
  } finally { db.close(); }
}

export function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = (async () => {
    const found = await existingVersion();
    if (found != null && found > SCHEMA_VERSION) throw new NewerDataError(found);
    if (found != null && found > 0 && found < SCHEMA_VERSION) await snapshotBeforeMigration(found);
    return openCurrent();
  })().catch(e => { dbPromise = null; throw e; });
  return dbPromise;
}

function openCurrent() {
  return new Promise((resolve, reject) => {
    if (!('indexedDB' in self)) { reject(new Error('Este navegador no permite guardar datos (IndexedDB no disponible).')); return; }
    const req = indexedDB.open(DB_NAME, SCHEMA_VERSION);
    req.onupgradeneeded = (e) => {
      const db = req.result;
      const tx = req.transaction;
      for (let v = e.oldVersion + 1; v <= SCHEMA_VERSION; v++) {
        DB_UPGRADES[v]?.(db, tx);
        if (e.oldVersion > 0) runLocalDataMigration(tx, v);
      }
    };
    req.onblocked = () => reject(new Error('Hay otra pestaña de la app abierta con una versión anterior. Ciérrala y recarga.'));
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => { db.close(); dbPromise = null; onVersionChange(); };
      resolve(db);
    };
    req.onerror = () => {
      const err = req.error;
      // Navegadores sin indexedDB.databases(): la protección llega por aquí.
      if (err?.name === 'VersionError') reject(new NewerDataError('desconocido (más nuevo)'));
      else reject(err);
    };
  });
}

export async function getAll(store) {
  const db = await openDB();
  return reqP(db.transaction(store).objectStore(store).getAll());
}

export async function getByIndex(store, index, value) {
  const db = await openDB();
  return reqP(db.transaction(store).objectStore(store).index(index).getAll(value));
}

// Escribe varios registros en varios almacenes en una única transacción.
// writes: [{ store, record }] ; deletes: [{ store, key }]
export async function writeMany(writes, deletes = []) {
  const stores = [...new Set([...writes.map(w => w.store), ...deletes.map(d => d.store)])];
  if (!stores.length) return;
  const db = await openDB();
  const tx = db.transaction(stores, 'readwrite');
  const done = txDone(tx);
  for (const d of deletes) tx.objectStore(d.store).delete(d.key);
  for (const w of writes) tx.objectStore(w.store).put(w.record);
  await done;
}

export async function get(store, key) {
  const db = await openDB();
  return reqP(db.transaction(store).objectStore(store).get(key));
}

export async function put(store, record) {
  const db = await openDB();
  const tx = db.transaction(store, 'readwrite');
  tx.objectStore(store).put(record);
  await txDone(tx);
  return record;
}

export async function del(store, key) {
  const db = await openDB();
  const tx = db.transaction(store, 'readwrite');
  tx.objectStore(store).delete(key);
  await txDone(tx);
}

export async function getMeta(key, fallback = null) {
  const r = await get('meta', key);
  return r ? r.value : fallback;
}

export async function setMeta(key, value) {
  return put('meta', { key, value, updatedAt: nowISO() });
}

// Lee todos los almacenes exportables en una única transacción (instantánea coherente).
export async function readAllData() {
  const db = await openDB();
  const tx = db.transaction(DATA_STORES);
  const entries = await Promise.all(DATA_STORES.map(async s => [s, await reqP(tx.objectStore(s).getAll())]));
  return Object.fromEntries(entries);
}

export function countData(data) {
  return Object.fromEntries(DATA_STORES.map(s => [s, (data[s] || []).length]));
}

// Compara el contenido de un archivo con la base local sin modificar nada.
export async function previewImport(data) {
  const local = await readAllData();
  const result = {};
  for (const s of DATA_STORES) {
    const kp = keyPathOf(s);
    const localMap = new Map(local[s].map(r => [r[kp], r]));
    let nuevos = 0, iguales = 0, distintos = 0;
    for (const rec of data[s] || []) {
      const cur = localMap.get(rec[kp]);
      if (!cur) nuevos++;
      else if (stableStringify(cur) === stableStringify(rec)) iguales++;
      else distintos++;
    }
    result[s] = { archivo: (data[s] || []).length, local: local[s].length, nuevos, iguales, distintos };
  }
  return result;
}

// mode 'merge': añade solo registros cuyo id no existe; los existentes se conservan.
// mode 'replace': deja la base exactamente como el archivo.
// Una sola transacción: si algo falla, no cambia nada.
export async function applyImport(data, mode) {
  const db = await openDB();
  const tx = db.transaction(DATA_STORES, 'readwrite');
  const done = txDone(tx);
  const stats = {};
  for (const s of DATA_STORES) {
    const os = tx.objectStore(s);
    const recs = data[s] || [];
    stats[s] = 0;
    if (mode === 'replace') {
      os.clear();
      for (const r of recs) { os.put(r); stats[s]++; }
    } else {
      for (const r of recs) {
        const k = r[keyPathOf(s)];
        const g = os.getKey(k);
        g.onsuccess = () => { if (g.result === undefined) { os.add(r); stats[s]++; } };
      }
    }
  }
  await done;
  return stats;
}

// Borra todos los datos del usuario (no las copias internas).
export async function clearAllData() {
  const db = await openDB();
  const tx = db.transaction(DATA_STORES, 'readwrite');
  for (const s of DATA_STORES) tx.objectStore(s).clear();
  await txDone(tx);
}

// --- Copias internas -------------------------------------------------------

export async function listSnapshots() {
  const all = await getAll('snapshots');
  return all.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function addSnapshot(snapshot, keepAuto = 5) {
  await put('snapshots', snapshot);
  // Conserva solo las copias automáticas más recientes.
  const autos = (await listSnapshots()).filter(s => s.auto);
  for (const old of autos.slice(keepAuto)) await del('snapshots', old.id);
}

export function stableStringify(v) {
  if (Array.isArray(v)) return '[' + v.map(stableStringify).join(',') + ']';
  if (v && typeof v === 'object') {
    return '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + stableStringify(v[k])).join(',') + '}';
  }
  return JSON.stringify(v);
}

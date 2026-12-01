// Exportación, validación de importaciones y copias internas.

import { APP_ID, APP_VERSION, SCHEMA_VERSION } from './config.js';
import { DATA_STORES, keyPathOf, migrateData } from './schema.js';
import { readAllData, countData, addSnapshot, newId, nowISO, setMeta } from './db.js';

export async function buildExport() {
  const data = await readAllData();
  return {
    app: APP_ID,
    schemaVersion: SCHEMA_VERSION,
    appVersion: APP_VERSION,
    exportedAt: nowISO(),
    counts: countData(data),
    data,
  };
}

export function exportFileName(date = new Date()) {
  const p = n => String(n).padStart(2, '0');
  return `preparacion-atletica-copia-${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}.json`;
}

export function exportToBlob(obj) {
  return new Blob([JSON.stringify(obj, null, 1)], { type: 'application/json' });
}

export async function markExported() {
  await setMeta('lastExportAt', nowISO());
}

// Devuelve { ok, error?, payload?, warnings[] }. No toca la base de datos.
export function validateImport(text) {
  const warnings = [];
  let obj;
  try { obj = JSON.parse(text); }
  catch { return { ok: false, error: 'El archivo no es un JSON válido.' }; }

  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return { ok: false, error: 'El archivo no tiene el formato de una copia.' };
  if (obj.format === 'preparacion-atletica.templates') return { ok: false, error: 'Este archivo es de rutinas, no una copia de seguridad. Impórtalo desde Entrenar o Ajustes → Rutinas.' };
  if (obj.app !== APP_ID) return { ok: false, error: 'Este archivo no es una copia de esta aplicación.' };
  const v = obj.schemaVersion;
  if (!Number.isInteger(v) || v < 1) return { ok: false, error: 'La copia no indica una versión de formato válida.' };
  if (v > SCHEMA_VERSION) return { ok: false, error: `La copia se creó con una versión más nueva de la app (formato ${v}). Actualiza la app antes de importarla.` };
  if (!obj.data || typeof obj.data !== 'object') return { ok: false, error: 'La copia no contiene datos.' };

  const data = {};
  for (const s of DATA_STORES) {
    const arr = obj.data[s];
    if (arr === undefined) { data[s] = []; continue; }
    if (!Array.isArray(arr)) return { ok: false, error: `Datos corruptos en «${s}».` };
    const kp = keyPathOf(s);
    const seen = new Set();
    for (const rec of arr) {
      if (!rec || typeof rec !== 'object' || typeof rec[kp] !== 'string' || !rec[kp]) {
        return { ok: false, error: `Hay un registro sin identificador en «${s}».` };
      }
      if (seen.has(rec[kp])) return { ok: false, error: `Hay registros duplicados en «${s}».` };
      seen.add(rec[kp]);
    }
    data[s] = arr;
  }
  for (const k of Object.keys(obj.data)) {
    if (!DATA_STORES.includes(k)) warnings.push(`Se ignorará la sección desconocida «${k}».`);
  }

  let migrated;
  try { migrated = migrateData(structuredClone(data), v); }
  catch (e) { return { ok: false, error: 'No se pudo convertir la copia al formato actual: ' + e.message }; }

  return { ok: true, payload: { ...obj, data: migrated, originalSchemaVersion: v }, warnings };
}

// Copia interna dentro del propio dispositivo (protege de errores al importar
// o borrar; NO protege de perder el móvil o de que se borren los datos de la app).
export async function createSnapshot(reason, auto = true) {
  const exp = await buildExport();
  const snap = {
    id: newId(),
    createdAt: exp.exportedAt,
    reason,
    auto,
    schemaVersion: exp.schemaVersion,
    appVersion: exp.appVersion,
    counts: exp.counts,
    payload: exp,
  };
  await addSnapshot(snap);
  return snap;
}

export function totalRecords(counts, { includeMeta = false } = {}) {
  return Object.entries(counts).reduce((a, [k, n]) => a + (includeMeta || k !== 'meta' ? n : 0), 0);
}

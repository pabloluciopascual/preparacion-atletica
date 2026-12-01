// Definición de almacenes y migraciones del formato de datos.
//
// Reglas para mantener compatibilidad con registros antiguos:
//  1. Nunca borrar ni renombrar un almacén o campo sin una migración que
//     traslade los datos.
//  2. Cada versión nueva añade una entrada en DB_UPGRADES (estructura de
//     IndexedDB) y en DATA_MIGRATIONS (transformación de los registros, que se
//     usa tanto al actualizar la base local como al importar copias antiguas).
//  3. Las migraciones solo avanzan (v1 -> v2 -> v3...).

import { SCHEMA_VERSION } from './config.js';

// Almacenes con datos del usuario que se exportan e importan.
// keyPath 'id' en todos salvo meta ('key').
export const DATA_STORES = [
  'meta',            // estado del plan, fechas de copia, preferencias
  'exercises',       // catálogo de ejercicios (id estable)
  'templates',       // identidad de cada plantilla (A, B, C, casa, importadas...)
  'templateVersions',// versiones inmutables de cada plantilla
  'sessions',        // sesiones de entrenamiento
  'sets',            // series registradas
  'cardioIntervals', // intervalos de cardio (fase 2)
  'wellness',        // sueño, energía, molestias (opcional)
  'sportActivities', // surf, running, bici, otros deportes
  'assessments',     // pruebas de rendimiento (fase 3)
];

// Copias internas automáticas. No se exportan (serían copias de copias).
export const INTERNAL_STORES = ['snapshots'];

export const ALL_STORES = [...DATA_STORES, ...INTERNAL_STORES];

export function keyPathOf(store) {
  return store === 'meta' ? 'key' : 'id';
}

// Cambios de estructura de IndexedDB por versión.
// Se ejecutan dentro de onupgradeneeded, en orden, desde oldVersion+1.
export const DB_UPGRADES = {
  1(db) {
    db.createObjectStore('meta', { keyPath: 'key' });

    const ex = db.createObjectStore('exercises', { keyPath: 'id' });
    ex.createIndex('name', 'name');

    db.createObjectStore('templates', { keyPath: 'id' });

    const tv = db.createObjectStore('templateVersions', { keyPath: 'id' });
    tv.createIndex('templateId', 'templateId');

    const se = db.createObjectStore('sessions', { keyPath: 'id' });
    se.createIndex('date', 'date');
    se.createIndex('status', 'status');

    const st = db.createObjectStore('sets', { keyPath: 'id' });
    st.createIndex('sessionId', 'sessionId');
    st.createIndex('exerciseId', 'exerciseId');

    const ci = db.createObjectStore('cardioIntervals', { keyPath: 'id' });
    ci.createIndex('sessionId', 'sessionId');

    for (const s of ['wellness', 'sportActivities', 'assessments']) {
      const os = db.createObjectStore(s, { keyPath: 'id' });
      os.createIndex('date', 'date');
    }

    const sn = db.createObjectStore('snapshots', { keyPath: 'id' });
    sn.createIndex('createdAt', 'createdAt');
  },
};

// Transformaciones de registros. Reciben { store: [registros] } de la versión
// n-1 y devuelven la estructura de la versión n.
// Ejemplo futuro:
//   2(data) { data.sets = data.sets.map(s => ({ ...s, tempo: s.tempo ?? null })); return data; }
export const DATA_MIGRATIONS = {};

export function migrateData(data, fromVersion) {
  let out = data;
  for (let v = fromVersion + 1; v <= SCHEMA_VERSION; v++) {
    const fn = DATA_MIGRATIONS[v];
    if (fn) out = fn(out);
  }
  return out;
}

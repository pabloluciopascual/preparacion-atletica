// Formato de archivos de rutinas (plantillas) y su importación.
// Documentación completa: docs/FORMATO-PLANTILLAS.md
//
// Dos ejes independientes:
//  - Cómo se MIDE un ejercicio: lista de campos (load, reps, time, distance...).
//  - Cómo se ORGANIZA un bloque: sets (series), emom, intervals, circuit.

import { getAll, writeMany, nowISO, stableStringify } from './db.js';

export const TEMPLATE_FORMAT = 'preparacion-atletica.templates';
export const TEMPLATE_FORMAT_VERSION = 1;

// Campos que se pueden registrar. step = incremento de los botones + y −.
export const FIELD_DEFS = {
  load:     { label: 'kg',     step: 2.5, min: -200, max: 500 },
  reps:     { label: 'reps',   step: 1,   min: 0, max: 1000, int: true },
  time:     { label: 'tiempo', step: 5,   min: 0, max: 86400, int: true, isTime: true },
  distance: { label: 'm',      step: 5,   min: 0, max: 100000 },
  height:   { label: 'cm',     step: 1,   min: 0, max: 300 },
  watts:    { label: 'W',      step: 5,   min: 0, max: 3000, int: true },
  rpm:      { label: 'rpm',    step: 1,   min: 0, max: 300, int: true },
  hr:       { label: 'ppm',    step: 1,   min: 0, max: 250, int: true },
  calories: { label: 'kcal',   step: 1,   min: 0, max: 5000, int: true },
  rpe:      { label: 'RPE',    step: 0.5, min: 0, max: 10 },
};
export const FIELD_KEYS = Object.keys(FIELD_DEFS);

// Qué significa el número de kg.
export const LOAD_TYPES = {
  total:      'kg totales',
  perHand:    'kg por mano',
  added:      'kg añadidos (+ lastre / − asistencia)',
  bodyweight: 'peso corporal',
};

// Incrementos por defecto según el material (el archivo puede sustituirlos).
export const EQUIPMENT = {
  barbell:    { label: 'Barra',          load: { step: 2.5 } },
  trapbar:    { label: 'Trap bar',       load: { step: 2.5 } },
  landmine:   { label: 'Landmine',       load: { step: 2.5 } },
  dumbbell:   { label: 'Mancuernas',     load: { step: 2 } },
  kettlebell: { label: 'Kettlebell',     load: { options: [4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24, 28, 32] } },
  medball:    { label: 'Balón medicinal',load: { options: [1, 2, 3, 4, 5, 6, 8, 10] } },
  cable:      { label: 'Polea',          load: { step: 2.5 } },
  machine:    { label: 'Máquina',        load: { step: 2.5 } },
  plate:      { label: 'Disco',          load: { options: [1.25, 2.5, 5, 10, 15, 20, 25] } },
  bodyweight: { label: 'Peso corporal',  load: { step: 2.5 } },
  band:       { label: 'Goma' },
  trx:        { label: 'TRX' },
  box:        { label: 'Cajón' },
  airbike:    { label: 'Air Bike' },
  bike:       { label: 'Bicicleta' },
  rower:      { label: 'Remo ergómetro' },
  none:       { label: 'Sin material' },
  other:      { label: 'Otro',           load: { step: 1 } },
};

export const CATEGORIES = {
  strength: 'Fuerza', power: 'Potencia', mobility: 'Movilidad', isometric: 'Isométrico',
  carry: 'Desplazamiento', cardio: 'Cardio', coordination: 'Coordinación', warmup: 'Calentamiento', other: 'Otro',
};

export const BLOCK_TYPES = { sets: 'Series', emom: 'EMOM', intervals: 'Intervalos', circuit: 'Circuito' };

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const isNum = v => typeof v === 'number' && Number.isFinite(v);
const isStr = v => typeof v === 'string' && v.trim().length > 0;

// Un valor objetivo: número, o rango [min, max].
function normTarget(v, path, errors) {
  if (v == null) return null;
  if (isNum(v)) return v;
  if (Array.isArray(v) && v.length === 2 && isNum(v[0]) && isNum(v[1]) && v[0] <= v[1]) return [v[0], v[1]];
  errors.push(`${path}: debe ser un número o un rango [mínimo, máximo].`);
  return null;
}

function normFields(v, path, errors) {
  if (v == null) return null;
  if (!Array.isArray(v)) { errors.push(`${path}: debe ser una lista de campos.`); return null; }
  const bad = v.filter(f => !FIELD_KEYS.includes(f));
  if (bad.length) errors.push(`${path}: campos desconocidos ${bad.map(b => `«${b}»`).join(', ')}. Válidos: ${FIELD_KEYS.join(', ')}.`);
  return [...new Set(v.filter(f => FIELD_KEYS.includes(f)))];
}

function normLoad(v, path, errors) {
  if (v == null) return null;
  if (typeof v !== 'object') { errors.push(`${path}: formato no válido.`); return null; }
  if (v.options != null) {
    const o = v.options;
    if (!Array.isArray(o) || !o.length || !o.every(isNum)) { errors.push(`${path}.options: debe ser una lista de números.`); return null; }
    return { options: [...new Set(o)].sort((a, b) => a - b) };
  }
  if (v.step != null) {
    if (!isNum(v.step) || v.step <= 0) { errors.push(`${path}.step: debe ser un número mayor que 0.`); return null; }
    return { step: v.step };
  }
  errors.push(`${path}: indica "step" o "options".`);
  return null;
}

function normExercise(e, i, errors, warnings) {
  const p = `exercises[${i}]`;
  if (!e || typeof e !== 'object') { errors.push(`${p}: no es un objeto.`); return null; }
  if (!isStr(e.id) || !SLUG.test(e.id)) errors.push(`${p}.id: obligatorio, en minúsculas, números y guiones (ej. "trap-bar-deadlift").`);
  if (!isStr(e.name)) errors.push(`${p}.name: obligatorio.`);
  const fields = normFields(e.fields, `${p}.fields`, errors);
  if (fields == null) errors.push(`${p}.fields: obligatorio (puede ser [] para ejercicios que solo se marcan como hechos).`);
  const optionalFields = normFields(e.optionalFields, `${p}.optionalFields`, errors) || [];
  if (e.loadType != null && !(e.loadType in LOAD_TYPES)) errors.push(`${p}.loadType: valores válidos ${Object.keys(LOAD_TYPES).join(', ')}.`);
  let equipment = e.equipment ?? 'other';
  if (!(equipment in EQUIPMENT)) { warnings.push(`${p}: material «${equipment}» desconocido; se usará «other».`); equipment = 'other'; }
  let category = e.category ?? 'other';
  if (!(category in CATEGORIES)) { warnings.push(`${p}: categoría «${category}» desconocida; se usará «other».`); category = 'other'; }
  if (e.unilateral != null && typeof e.unilateral !== 'boolean') errors.push(`${p}.unilateral: debe ser true o false.`);
  const load = normLoad(e.load, `${p}.load`, errors);
  return {
    id: e.id, name: e.name?.trim?.() ?? e.name, nameEn: isStr(e.nameEn) ? e.nameEn : null,
    category, equipment, fields: fields || [], optionalFields: optionalFields.filter(f => !(fields || []).includes(f)),
    unilateral: e.unilateral === true,
    loadType: (fields || []).includes('load') ? (e.loadType ?? 'total') : null,
    load, notes: isStr(e.notes) ? e.notes : null,
  };
}

function normItem(it, path, exerciseIds, errors) {
  if (!it || typeof it !== 'object') { errors.push(`${path}: no es un objeto.`); return null; }
  if (!isStr(it.exercise)) errors.push(`${path}.exercise: obligatorio (id del ejercicio).`);
  else if (!exerciseIds.has(it.exercise)) errors.push(`${path}.exercise: el ejercicio «${it.exercise}» no está en el archivo ni en la app.`);
  const sets = it.sets ?? 1;
  if (!Number.isInteger(sets) || sets < 1 || sets > 50) errors.push(`${path}.sets: número entero entre 1 y 50.`);
  const target = {};
  if (it.target != null) {
    if (typeof it.target !== 'object' || Array.isArray(it.target)) errors.push(`${path}.target: debe ser un objeto.`);
    else for (const [k, v] of Object.entries(it.target)) {
      if (![...FIELD_KEYS, 'rir'].includes(k)) { errors.push(`${path}.target.${k}: campo desconocido.`); continue; }
      target[k] = normTarget(v, `${path}.target.${k}`, errors);
    }
  }
  return {
    exerciseId: it.exercise, sets,
    target,
    restSec: normTarget(it.restSec, `${path}.restSec`, errors),
    fields: normFields(it.fields, `${path}.fields`, errors),
    optional: it.optional === true,
    notes: isStr(it.notes) ? it.notes : null,
  };
}

function normTemplate(t, i, exerciseIds, errors) {
  const p = `templates[${i}]`;
  if (!t || typeof t !== 'object') { errors.push(`${p}: no es un objeto.`); return null; }
  if (!isStr(t.id) || !SLUG.test(t.id)) errors.push(`${p}.id: obligatorio, en minúsculas, números y guiones (ej. "sesion-a").`);
  if (!isStr(t.name)) errors.push(`${p}.name: obligatorio.`);
  if (!Array.isArray(t.blocks) || !t.blocks.length) { errors.push(`${p}.blocks: obligatorio, al menos un bloque.`); return null; }
  const blockIds = new Set();
  const blocks = t.blocks.map((b, j) => {
    const bp = `${p}.blocks[${j}]`;
    if (!b || typeof b !== 'object') { errors.push(`${bp}: no es un objeto.`); return null; }
    const type = b.type ?? 'sets';
    if (!(type in BLOCK_TYPES)) errors.push(`${bp}.type: valores válidos ${Object.keys(BLOCK_TYPES).join(', ')}.`);
    let id = isStr(b.id) ? b.id : `b${j + 1}`;
    if (blockIds.has(id)) errors.push(`${bp}.id: repetido («${id}»).`);
    blockIds.add(id);
    if (!Array.isArray(b.items) || !b.items.length) errors.push(`${bp}.items: obligatorio, al menos un ejercicio.`);
    const items = (b.items || []).map((it, k) => normItem(it, `${bp}.items[${k}]`, exerciseIds, errors)).filter(Boolean)
      .map((it, k) => ({ id: `${id}/${k + 1}`, ...it }));
    const num = (key) => { const v = b[key]; if (v == null) return null; if (!isNum(v) || v < 0) { errors.push(`${bp}.${key}: número no válido.`); return null; } return v; };
    return {
      id, name: isStr(b.name) ? b.name : BLOCK_TYPES[type] || 'Bloque', type,
      rounds: num('rounds'), intervalSec: num('intervalSec'), workSec: num('workSec'), restSec: num('restSec'), durationMin: num('durationMin'),
      optional: b.optional === true, notes: isStr(b.notes) ? b.notes : null, items,
    };
  }).filter(Boolean);
  return { id: t.id, name: t.name?.trim?.() ?? t.name, description: isStr(t.description) ? t.description : null, notes: isStr(t.notes) ? t.notes : null, blocks };
}

// Conversión de formatos antiguos del archivo de rutinas (cuando exista v2, v3...).
const FILE_MIGRATIONS = {};

// Valida el texto de un archivo de rutinas. No toca la base de datos.
// existingExerciseIds: ids ya guardados en la app (permiten referenciar sin redefinir).
export function validateTemplateFile(text, existingExerciseIds = []) {
  const errors = [], warnings = [];
  let obj;
  try { obj = JSON.parse(text); } catch { return { ok: false, errors: ['El archivo no es un JSON válido.'], warnings }; }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return { ok: false, errors: ['El archivo no tiene el formato de rutinas.'], warnings };
  if (obj.app === 'preparacion-atletica' && obj.data) return { ok: false, errors: ['Este archivo es una copia de seguridad. Impórtalo desde Ajustes → Copias de seguridad.'], warnings };
  if (obj.format !== TEMPLATE_FORMAT) return { ok: false, errors: [`Falta "format": "${TEMPLATE_FORMAT}".`], warnings };
  const v = obj.formatVersion;
  if (!Number.isInteger(v) || v < 1) return { ok: false, errors: ['Falta "formatVersion" (número entero).'], warnings };
  if (v > TEMPLATE_FORMAT_VERSION) return { ok: false, errors: [`El archivo usa la versión ${v} del formato, más nueva que la de esta app (${TEMPLATE_FORMAT_VERSION}). Actualiza la app.`], warnings };
  for (let x = v + 1; x <= TEMPLATE_FORMAT_VERSION; x++) obj = FILE_MIGRATIONS[x]?.(obj) ?? obj;

  const rawEx = obj.exercises ?? [];
  const rawTpl = obj.templates ?? [];
  if (!Array.isArray(rawEx)) errors.push('"exercises" debe ser una lista.');
  if (!Array.isArray(rawTpl)) errors.push('"templates" debe ser una lista.');
  if (errors.length) return { ok: false, errors, warnings };
  if (!rawEx.length && !rawTpl.length) return { ok: false, errors: ['El archivo no contiene ejercicios ni plantillas.'], warnings };

  const exercises = rawEx.map((e, i) => normExercise(e, i, errors, warnings)).filter(Boolean);
  const dupEx = exercises.map(e => e.id).filter((id, i, a) => a.indexOf(id) !== i);
  if (dupEx.length) errors.push(`Ejercicios con id repetido: ${[...new Set(dupEx)].join(', ')}.`);
  const exerciseIds = new Set([...existingExerciseIds, ...exercises.map(e => e.id)]);

  const templates = rawTpl.map((t, i) => normTemplate(t, i, exerciseIds, errors)).filter(Boolean);
  const dupT = templates.map(t => t.id).filter((id, i, a) => a.indexOf(id) !== i);
  if (dupT.length) errors.push(`Plantillas con id repetido: ${[...new Set(dupT)].join(', ')}.`);

  if (errors.length) return { ok: false, errors: errors.slice(0, 12), moreErrors: Math.max(0, errors.length - 12), warnings };
  return { ok: true, data: { exercises, templates, formatVersion: v }, warnings };
}

const tplContent = t => stableStringify({ name: t.name, description: t.description, notes: t.notes, blocks: t.blocks });
const exContent = e => { const { createdAt, updatedAt, source, ...rest } = e; return stableStringify(rest); };

export async function previewTemplateImport(data) {
  const [exs, tpls, versions] = await Promise.all([getAll('exercises'), getAll('templates'), getAll('templateVersions')]);
  const exMap = new Map(exs.map(e => [e.id, e]));
  const tMap = new Map(tpls.map(t => [t.id, t]));
  const vMap = new Map(versions.map(v => [v.id, v]));
  const exercises = data.exercises.map(e => {
    const cur = exMap.get(e.id);
    return { item: e, status: !cur ? 'new' : exContent(cur) === exContent(e) ? 'same' : 'updated' };
  });
  const templates = data.templates.map(t => {
    const cur = tMap.get(t.id);
    if (!cur) return { item: t, status: 'new', version: 1 };
    const curV = vMap.get(cur.currentVersionId);
    if (curV && tplContent(curV) === tplContent(t)) return { item: t, status: 'same', version: cur.currentVersion };
    return { item: t, status: 'newVersion', version: cur.currentVersion + 1 };
  });
  return { exercises, templates };
}

// Aplica la importación en una sola transacción. Nunca borra versiones ni historial.
export async function applyTemplateImport(preview, formatVersion) {
  const at = nowISO();
  const existing = new Map((await getAll('templates')).map(t => [t.id, t]));
  const exAll = new Map((await getAll('exercises')).map(e => [e.id, e]));
  const writes = [];
  for (const { item, status } of preview.exercises) {
    if (status === 'same') continue;
    const prev = exAll.get(item.id);
    writes.push({ store: 'exercises', record: { ...item, createdAt: prev?.createdAt ?? at, updatedAt: at, source: 'import' } });
  }
  for (const { item, status, version } of preview.templates) {
    if (status === 'same') continue;
    const vid = `${item.id}@${version}`;
    const { id: templateId, ...content } = item;
    writes.push({ store: 'templateVersions', record: { ...content, id: vid, templateId, version, importedAt: at, fileFormatVersion: formatVersion, createdAt: at, updatedAt: at } });
    const prev = existing.get(templateId);
    writes.push({ store: 'templates', record: { id: templateId, name: item.name, currentVersion: version, currentVersionId: vid, archived: false, createdAt: prev?.createdAt ?? at, updatedAt: at } });
  }
  await writeMany(writes);
  return writes.length;
}

export function formatTarget(v, field) {
  if (v == null) return null;
  const f = x => field === 'time' ? formatTime(x) : formatNum(x);
  return Array.isArray(v) ? `${f(v[0])}–${f(v[1])}` : f(v);
}

export function formatNum(n) {
  if (n == null || Number.isNaN(n)) return '—';
  return (Math.round(n * 100) / 100).toLocaleString('es-ES', { maximumFractionDigits: 2 });
}

export function formatTime(sec) {
  if (sec == null) return '—';
  const s = Math.round(sec);
  const m = Math.floor(s / 60), r = s % 60;
  return m ? `${m}:${String(r).padStart(2, '0')}` : `${r} s`;
}

export function loadConfig(ex) {
  return ex.load || EQUIPMENT[ex.equipment]?.load || { step: 2.5 };
}

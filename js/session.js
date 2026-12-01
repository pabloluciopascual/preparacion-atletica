// Sesiones y series. Cada serie confirmada se guarda en el acto (una transacción).
//
// Tres capas que nunca se mezclan:
//  1. Lo planificado:  session.plan (copia de la plantilla al empezar; no cambia).
//  2. Lo ajustado:     session.adjust, session.omits, session.subs y session.log
//                      (cambios hechos durante la sesión; nunca tocan la plantilla).
//  3. Lo realizado:    registros SetLog.
//
// Session: { id, date, startedAt, endedAt, status: 'in_progress'|'complete'|'discarded',
//   templateId, templateVersionId, templateVersion, templateName, planStateAtStart,
//   plan: { blocks },
//   adjust: { [itemId]: { sets?, restSec?, seg: { [segId]: { target: {}, perSet: { [n]: {} } } } } },
//   omits:  { [itemId]: { reason, note, at } }                 (series pendientes omitidas)
//   subs:   { [itemId]: { exerciseId, originalExerciseId, reason, note, at } }  (sustitución activa)
//   log:    [{ at, itemId, type, detail }]                     (todos los cambios, para análisis)
//   rest:   estado del cronómetro de descanso en curso, o null
//   extraSets (v0.2, se sigue leyendo), rpe, notes, lastSetAt }
//   Una sesión libre (futuro) es una sesión con templateId null y plan.blocks [].
//
// Hueco (slot) = un ejercicio de la plantilla (item). Dentro de un hueco puede haber
// segmentos: el ejercicio original (segId = item.id) y cada sustituto
// (segId = `${item.id}>${exerciseId}`). Las series de cada segmento se numeran desde 1.
//
// SetLog: { id, sessionId, exerciseId, itemId (= segId), blockId, setNumber,
//   side: null|'both'|'L'|'R', values: { load, reps, time, ... } (null = sin dato; 0 es real),
//   loadType, rir, note, restAfterSec, restExact, restPlannedSec, completedAt, createdAt, updatedAt }

import { get, getAll, getByIndex, put, writeMany, newId, nowISO, getMeta } from './db.js';

export const OMIT_REASONS = {
  pain: 'Molestia o dolor',
  time: 'Falta de tiempo',
  equipment: 'Material ocupado o no disponible',
  fatigue: 'Fatiga excesiva',
  technique: 'Dificultad técnica',
  other: 'Otro motivo',
};

// Avisa al resto de la app (cronómetro global, aviso de sesión en curso) de un cambio.
function notify() { try { window.dispatchEvent(new Event('pfa-session-changed')); } catch {} }

export function localDate(d = new Date()) {
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export async function activeSession() {
  const list = await getByIndex('sessions', 'status', 'in_progress');
  return list.sort((a, b) => (b.startedAt || '').localeCompare(a.startedAt || ''))[0] || null;
}

export async function startFromTemplate(templateId) {
  const tpl = await get('templates', templateId);
  if (!tpl) throw new Error('La plantilla no existe.');
  const version = await get('templateVersions', tpl.currentVersionId);
  const plan = await getMeta('planState', { status: 'paused' });
  const at = nowISO();
  const session = {
    id: newId(), date: localDate(), startedAt: at, endedAt: null, status: 'in_progress',
    templateId, templateVersionId: version.id, templateVersion: version.version, templateName: version.name,
    planStateAtStart: plan.status,
    plan: { blocks: structuredClone(version.blocks) },
    adjust: {}, omits: {}, subs: {}, log: [], rest: null,
    extraSets: {}, rpe: null, notes: null, createdAt: at, updatedAt: at,
  };
  await put('sessions', session);
  notify();
  return session;
}

// Lee la sesión guardada, aplica el cambio y la guarda (evita pisar cambios recientes).
export async function mutateSession(id, fn) {
  const s = await get('sessions', id);
  if (!s) throw new Error('La sesión no existe.');
  const out = fn(s) || s;
  out.updatedAt = nowISO();
  await put('sessions', out);
  notify();
  return out;
}

export async function updateSession(session, patch) {
  return mutateSession(session.id, s => Object.assign(s, patch));
}

function logChange(s, itemId, type, detail = null) {
  (s.log ||= []).push({ at: nowISO(), itemId, type, detail });
}

export async function setsOf(sessionId) {
  const sets = await getByIndex('sets', 'sessionId', sessionId);
  return sets.sort((a, b) => a.setNumber - b.setNumber || sideOrder(a.side) - sideOrder(b.side));
}

const sideOrder = s => ({ both: 0, L: 1, R: 2 }[s] ?? 0);

export const slotOf = segId => String(segId).split('>')[0];
export const subSegId = (itemId, exerciseId) => `${itemId}>${exerciseId}`;

// ---------------------------------------------------------------------------
// Modelo de un hueco: segmentos, series previstas, pendientes, omisión.
// ---------------------------------------------------------------------------

export function slotTotal(session, item) {
  const a = session.adjust?.[item.id];
  return a?.sets ?? (item.sets + (session.extraSets?.[item.id] || 0));
}

export function effectiveRest(session, item) {
  const a = session.adjust?.[item.id];
  return a && 'restSec' in a ? a.restSec : (item.restSec ?? null);
}

function groupBySet(sets) {
  const m = new Map();
  for (const s of sets) { if (!m.has(s.setNumber)) m.set(s.setNumber, []); m.get(s.setNumber).push(s); }
  return m;
}

// sets: todas las series de la sesión.
export function slotModel(session, item, sets) {
  const T = slotTotal(session, item);
  const sub = session.subs?.[item.id] || null;
  const mine = sets.filter(s => slotOf(s.itemId) === item.id);
  const segIds = [item.id];
  for (const s of mine) if (!segIds.includes(s.itemId)) segIds.push(s.itemId);
  const activeId = sub ? subSegId(item.id, sub.exerciseId) : item.id;
  if (!segIds.includes(activeId)) segIds.push(activeId);
  const segs = segIds.map(id => {
    const done = groupBySet(mine.filter(s => s.itemId === id));
    return { segId: id, exerciseId: id === item.id ? item.exerciseId : id.split('>')[1], isSub: id !== item.id, active: id === activeId, done };
  });
  const doneOthers = segs.filter(s => !s.active).reduce((a, s) => a + s.done.size, 0);
  const omitted = !!session.omits?.[item.id];
  for (const s of segs) {
    if (!s.active) { s.planned = s.done.size; continue; }
    s.planned = Math.max(s.done.size, T - doneOthers);
    s.pending = null;
    if (!omitted) for (let n = 1; n <= s.planned; n++) if (!s.done.has(n)) { s.pending = n; break; }
    s.omittedCount = omitted ? Math.max(0, s.planned - s.done.size) : 0;
  }
  // Solo se muestran segmentos con series o el activo.
  const visible = segs.filter(s => s.active || s.done.size);
  const active = segs.find(s => s.active);
  const doneTotal = segs.reduce((a, s) => a + s.done.size, 0);
  return { T, sub, omitted, omit: session.omits?.[item.id] || null, segs: visible, active, doneTotal,
    plannedTotal: omitted ? doneTotal : Math.max(T, doneTotal) };
}

// Lo previsto para una serie de un segmento: plantilla (compatible con el ejercicio),
// después el ajuste para todas las pendientes, después el ajuste de esa serie.
export function segmentTarget(session, item, seg, fields, n) {
  const base = {};
  for (const [k, v] of Object.entries(item.target || {})) {
    if (k === 'rir' || fields.includes(k)) {
      if (seg.isSub && k === 'load') continue; // la carga del original no se hereda
      base[k] = v;
    }
  }
  const a = session.adjust?.[item.id]?.seg?.[seg.segId] || {};
  const forced = { ...(a.target || {}), ...(a.perSet?.[n] || {}) };
  return { target: { ...base, ...forced }, forced, base };
}

export function isAdjusted(session, item) {
  const a = session.adjust?.[item.id];
  if (!a) return false;
  if ('sets' in a || 'restSec' in a) return true;
  return Object.values(a.seg || {}).some(x => Object.keys(x.target || {}).length || Object.keys(x.perSet || {}).length);
}

// ---------------------------------------------------------------------------
// Cambios durante la sesión
// ---------------------------------------------------------------------------

export async function applyAdjust(sessionId, item, segId, { sets, restSec, values, scope }) {
  return mutateSession(sessionId, s => {
    s.adjust ||= {};
    const a = s.adjust[item.id] ||= {};
    const changes = {};
    if (sets !== undefined && sets !== slotTotal(s, item)) { a.sets = sets; changes.sets = sets; }
    if (restSec !== undefined) {
      const cur = effectiveRest(s, item);
      if (JSON.stringify(cur) !== JSON.stringify(restSec)) { a.restSec = restSec; changes.restSec = restSec; }
    }
    if (values && Object.keys(values).length) {
      a.seg ||= {};
      const sg = a.seg[segId] ||= {};
      if (scope === 'all') {
        sg.target = { ...(sg.target || {}), ...values };
        // Un ajuste general sustituye a los ajustes por serie de esos campos.
        for (const n of Object.keys(sg.perSet || {})) for (const k of Object.keys(values)) delete sg.perSet[n][k];
      } else {
        sg.perSet ||= {};
        sg.perSet[scope] = { ...(sg.perSet[scope] || {}), ...values };
      }
      changes.values = values; changes.scope = scope; changes.segId = segId;
    }
    if (Object.keys(changes).length) logChange(s, item.id, 'adjust', changes);
  });
}

export async function resetAdjust(sessionId, item) {
  return mutateSession(sessionId, s => {
    if (s.adjust?.[item.id]) { delete s.adjust[item.id]; logChange(s, item.id, 'reset'); }
    if (s.extraSets?.[item.id]) delete s.extraSets[item.id];
  });
}

export async function addSet(sessionId, item) {
  return mutateSession(sessionId, s => {
    s.adjust ||= {};
    const a = s.adjust[item.id] ||= {};
    a.sets = slotTotal(s, item) + 1;
    logChange(s, item.id, 'adjust', { sets: a.sets });
  });
}

export async function omitItem(sessionId, item, { reason, note }) {
  return mutateSession(sessionId, s => {
    (s.omits ||= {})[item.id] = { reason, note: note || null, at: nowISO() };
    logChange(s, item.id, 'omit', { reason, note: note || null });
  });
}

export async function restoreItem(sessionId, item) {
  return mutateSession(sessionId, s => {
    if (s.omits?.[item.id]) { delete s.omits[item.id]; logChange(s, item.id, 'unomit'); }
  });
}

export async function substituteItem(sessionId, item, { exerciseId, reason, note, sets, values, restSec }) {
  return mutateSession(sessionId, s => {
    const prev = s.subs?.[item.id];
    (s.subs ||= {})[item.id] = { exerciseId, originalExerciseId: item.exerciseId, reason, note: note || null, at: nowISO() };
    if (s.omits?.[item.id]) delete s.omits[item.id];
    logChange(s, item.id, 'substitute', { exerciseId, from: prev?.exerciseId || item.exerciseId, reason, note: note || null });
    const a = (s.adjust ||= {})[item.id] ||= {};
    if (sets !== undefined) a.sets = sets;
    if (restSec !== undefined) a.restSec = restSec;
    if (values && Object.keys(values).length) {
      a.seg ||= {};
      const sg = a.seg[subSegId(item.id, exerciseId)] ||= {};
      sg.target = { ...(sg.target || {}), ...values };
    }
  });
}

export async function undoSubstitution(sessionId, item) {
  return mutateSession(sessionId, s => {
    const cur = s.subs?.[item.id];
    if (!cur) return;
    delete s.subs[item.id];
    logChange(s, item.id, 'unsubstitute', { exerciseId: cur.exerciseId });
  });
}

// La última sustitución de este hueco en una sesión anterior de la misma rutina.
export async function lastSubstitutionFor(session, item) {
  if (!session.templateId) return null;
  const all = (await getAll('sessions')).filter(x => x.id !== session.id && x.templateId === session.templateId && x.status !== 'discarded' && x.subs?.[item.id]);
  if (!all.length) return null;
  const last = all.sort((a, b) => (b.startedAt || '').localeCompare(a.startedAt || ''))[0];
  return { session: last, ...last.subs[item.id] };
}

// ---------------------------------------------------------------------------
// Series
// ---------------------------------------------------------------------------

// Guarda una serie (1 registro, o 2 si los lados son distintos) sustituyendo
// lo que hubiera en esa misma serie. Atómico.
export async function saveSet({ session, segId, exercise, setNumber, entries, rir = null, note = null, restPlannedSec }) {
  const all = await getByIndex('sets', 'sessionId', session.id);
  const existing = all.filter(s => s.itemId === segId && s.setNumber === setNumber);
  const at = nowISO();
  const writes = entries.map(e => {
    const prev = existing.find(x => x.side === e.side);
    return { store: 'sets', record: {
      ...(prev || {}),
      id: prev?.id ?? newId(), sessionId: session.id, exerciseId: exercise.id, itemId: segId,
      blockId: slotOf(segId).split('/')[0], setNumber, side: e.side, values: e.values,
      loadType: exercise.loadType ?? null, rir, note,
      restPlannedSec: restPlannedSec !== undefined ? restPlannedSec : (prev?.restPlannedSec ?? null),
      completedAt: prev?.completedAt ?? at, createdAt: prev?.createdAt ?? at, updatedAt: at,
    } };
  });
  const keep = new Set(writes.map(w => w.record.id));
  const deletes = existing.filter(x => !keep.has(x.id)).map(x => ({ store: 'sets', key: x.id }));
  const fresh = await get('sessions', session.id);
  const isNew = !existing.length;
  writes.push({ store: 'sessions', record: { ...fresh, updatedAt: at, lastSetAt: isNew ? at : fresh.lastSetAt } });
  await writeMany(writes, deletes);
  notify();
}

export async function unconfirmSet(session, segId, setNumber) {
  const existing = (await getByIndex('sets', 'sessionId', session.id)).filter(s => s.itemId === segId && s.setNumber === setNumber);
  await writeMany([], existing.map(x => ({ store: 'sets', key: x.id })));
}

// ---------------------------------------------------------------------------
// Descanso
// rest: { segId, setNumber, realStart, cdStart, pausedAt, pausedMs, offsetSec, min, max, signaledMin, signaledMax }
// El descanso real es tiempo de reloj desde que se confirmó la serie (la pausa solo
// detiene la cuenta atrás). Se guarda en la serie que lo originó:
//  - restExact: true  si se pulsó «Terminar descanso»;
//  - restExact: false si terminó al confirmar la siguiente serie (incluye su ejecución).
// ---------------------------------------------------------------------------

export function restRange(restSec) {
  if (restSec == null) return null;
  return Array.isArray(restSec) ? { min: restSec[0], max: restSec[1] > restSec[0] ? restSec[1] : null } : { min: restSec, max: null };
}

export async function startRest(sessionId, { segId, setNumber, restSec }) {
  const r = restRange(restSec);
  if (!r) return null;
  const now = Date.now();
  return mutateSession(sessionId, s => {
    s.rest = { segId, setNumber, realStart: now, cdStart: now, pausedAt: null, pausedMs: 0, offsetSec: 0, min: r.min, max: r.max, signaledMin: false, signaledMax: false };
  });
}

export function restStatus(rest, now = Date.now()) {
  if (!rest) return null;
  const elapsedCd = ((rest.pausedAt ?? now) - rest.cdStart - rest.pausedMs) / 1000;
  const target = Math.max(0, rest.min + rest.offsetSec);
  const maxTarget = rest.max != null ? Math.max(target, rest.max + rest.offsetSec) : null;
  return {
    remaining: target - elapsedCd,
    toMax: maxTarget != null ? maxTarget - elapsedCd : null,
    real: (now - rest.realStart) / 1000,
    paused: rest.pausedAt != null, target, maxTarget,
  };
}

export async function updateRest(sessionId, fn) {
  return mutateSession(sessionId, s => { if (s.rest) fn(s.rest, Date.now()); });
}

// Cierra el descanso en curso y guarda su duración real en la serie que lo originó.
export async function endRest(sessionId, { exact }) {
  const s = await get('sessions', sessionId);
  if (!s?.rest) return null;
  const r = s.rest;
  const realSec = Math.round((Date.now() - r.realStart) / 1000);
  const sets = (await getByIndex('sets', 'sessionId', sessionId)).filter(x => x.itemId === r.segId && x.setNumber === r.setNumber);
  const at = nowISO();
  const writes = sets.map(x => ({ store: 'sets', record: { ...x, restAfterSec: realSec, restExact: !!exact, updatedAt: at } }));
  writes.push({ store: 'sessions', record: { ...s, rest: null, updatedAt: at } });
  await writeMany(writes);
  notify();
  return realSec;
}

// ---------------------------------------------------------------------------
// Referencia de la última vez, siempre en el mismo contexto:
//  1. El mismo hueco de la misma plantilla (p. ej. el Air Bike del final de A).
//  2. Si no existe, el mismo ejercicio en un hueco equivalente de otra sesión:
//     mismo tipo de bloque (series, EMOM, intervalos, circuito) y mismos datos
//     registrados. Así no se mezcla un calentamiento con intervalos o cardio continuo.
//  3. Si no hay nada equivalente, no se muestra referencia.
// Nunca se usan sesiones descartadas.
// ---------------------------------------------------------------------------

export function contextKey(block, item, exercise) {
  return `${block?.type || 'sets'}|${(item?.fields || exercise?.fields || []).join(',')}`;
}

function itemInPlan(session, itemId) {
  for (const b of session.plan?.blocks || []) for (const it of b.items || []) if (it.id === itemId) return { block: b, item: it };
  return null;
}

export async function previousFor(exerciseId, excludeSessionId, { templateId = null, itemId = null, context = null, exerciseFields = [] } = {}) {
  const sessions = new Map((await getAll('sessions')).map(s => [s.id, s]));
  const sets = (await getByIndex('sets', 'exerciseId', exerciseId))
    .filter(s => s.sessionId !== excludeSessionId && sessions.get(s.sessionId) && sessions.get(s.sessionId).status !== 'discarded');
  if (!sets.length) return null;
  let pool = templateId && itemId ? sets.filter(s => s.itemId === itemId && sessions.get(s.sessionId).templateId === templateId) : [];
  let kind = 'sameSlot';
  if (!pool.length && context) {
    pool = sets.filter(s => {
      const found = itemInPlan(sessions.get(s.sessionId), slotOf(s.itemId));
      if (!found) return false;
      const isSub = String(s.itemId).includes('>');
      const fields = isSub ? exerciseFields : (found.item.fields || exerciseFields);
      return `${found.block?.type || 'sets'}|${fields.join(',')}` === context;
    });
    kind = 'sameContext';
  }
  if (!pool.length) return null;
  const latest = pool.reduce((a, b) => ((a.completedAt || '') > (b.completedAt || '') ? a : b));
  const sess = sessions.get(latest.sessionId);
  let chosen = pool.filter(s => s.sessionId === sess.id);
  const firstItem = [...chosen].sort((a, b) => (a.completedAt || '').localeCompare(b.completedAt || ''))[0].itemId;
  chosen = chosen.filter(s => s.itemId === firstItem);
  return { session: sess, kind, sets: chosen.sort((a, b) => a.setNumber - b.setNumber || sideOrder(a.side) - sideOrder(b.side)) };
}

// ---------------------------------------------------------------------------

export async function finishSession(session, { rpe, notes }) {
  await endRest(session.id, { exact: false });
  return updateSession(session, { status: 'complete', endedAt: nowISO(), rpe, notes });
}

// Descartar no borra: la sesión queda oculta y se puede recuperar desde una copia.
export async function discardSession(session) {
  await endRest(session.id, { exact: false });
  return updateSession(session, { status: 'discarded', endedAt: nowISO() });
}

export async function addWellnessNote(session, text, extra = {}) {
  const at = nowISO();
  await put('wellness', { id: newId(), date: session.date, sessionId: session.id, discomfort: { notes: text, ...extra }, createdAt: at, updatedAt: at });
}

// Crea un ejercicio a mano y lo añade a la biblioteca.
export async function createExercise({ name, fields, unilateral, equipment, loadType, category }) {
  const base = name.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'ejercicio';
  const existing = new Set((await getAll('exercises')).map(e => e.id));
  let id = base, i = 2;
  while (existing.has(id)) id = `${base}-${i++}`;
  const at = nowISO();
  const ex = { id, name: name.trim(), nameEn: null, category: category || 'other', equipment: equipment || 'other', fields,
    optionalFields: [], unilateral: !!unilateral, loadType: fields.includes('load') ? (loadType || 'total') : null, load: null,
    notes: null, source: 'manual', createdAt: at, updatedAt: at };
  await put('exercises', ex);
  return ex;
}

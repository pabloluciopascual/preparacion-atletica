// Sesiones y series. Cada serie confirmada se guarda en el acto (una transacción).
//
// Session: { id, date, startedAt, endedAt, status: 'in_progress'|'complete'|'discarded',
//            templateId, templateVersionId, templateName, planStateAtStart,
//            plan: { blocks: [...] } (copia de la plantilla: el historial no cambia
//            aunque la plantilla se modifique), extraSets: { itemId: n }, rpe, notes }
//   Una sesión libre (futuro) es una sesión con templateId null y plan.blocks [].
// SetLog: { id, sessionId, exerciseId, itemId, blockId, setNumber, side: null|'both'|'L'|'R',
//           values: { load, reps, time, ... } (null = sin dato; 0 es un valor real),
//           loadType, rir, note, completedAt, createdAt, updatedAt }

import { get, getAll, getByIndex, put, del, writeMany, newId, nowISO, getMeta } from './db.js';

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
    extraSets: {}, rpe: null, notes: null, createdAt: at, updatedAt: at,
  };
  await put('sessions', session);
  return session;
}

export async function updateSession(session, patch) {
  const s = { ...session, ...patch, updatedAt: nowISO() };
  await put('sessions', s);
  return s;
}

export async function setsOf(sessionId) {
  const sets = await getByIndex('sets', 'sessionId', sessionId);
  return sets.sort((a, b) => a.setNumber - b.setNumber || sideOrder(a.side) - sideOrder(b.side));
}

const sideOrder = s => ({ both: 0, L: 1, R: 2 }[s] ?? 0);

// Guarda una serie (1 registro, o 2 si los lados son distintos) sustituyendo
// lo que hubiera en esa misma serie. Atómico.
export async function saveSet({ session, item, exercise, setNumber, entries, rir = null, note = null }) {
  const existing = (await getByIndex('sets', 'sessionId', session.id)).filter(s => s.itemId === item.id && s.setNumber === setNumber);
  const at = nowISO();
  const writes = entries.map(e => {
    const prev = existing.find(x => x.side === e.side);
    return { store: 'sets', record: {
      id: prev?.id ?? newId(), sessionId: session.id, exerciseId: exercise.id, itemId: item.id,
      blockId: item.id.split('/')[0], setNumber, side: e.side, values: e.values,
      loadType: exercise.loadType ?? null, rir, note,
      completedAt: prev?.completedAt ?? at, createdAt: prev?.createdAt ?? at, updatedAt: at,
    } };
  });
  const keep = new Set(writes.map(w => w.record.id));
  const deletes = existing.filter(x => !keep.has(x.id)).map(x => ({ store: 'sets', key: x.id }));
  writes.push({ store: 'sessions', record: { ...session, updatedAt: at, lastSetAt: at } });
  await writeMany(writes, deletes);
}

export async function unconfirmSet(session, item, setNumber) {
  const existing = (await getByIndex('sets', 'sessionId', session.id)).filter(s => s.itemId === item.id && s.setNumber === setNumber);
  await writeMany([], existing.map(x => ({ store: 'sets', key: x.id })));
}

// Referencia de la última vez, siempre en el mismo contexto:
//  1. El mismo hueco de la misma plantilla (p. ej. el Air Bike del final de A).
//  2. Si no existe, el mismo ejercicio en un hueco equivalente de otra sesión:
//     mismo tipo de bloque (series, EMOM, intervalos, circuito) y mismos datos
//     registrados. Así no se mezcla un calentamiento con intervalos o cardio continuo.
//  3. Si no hay nada equivalente, no se muestra referencia.
// Nunca se usan sesiones descartadas.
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
      const found = itemInPlan(sessions.get(s.sessionId), s.itemId);
      return found && contextKey(found.block, found.item, { fields: exerciseFields }) === context;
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

export async function finishSession(session, { rpe, notes }) {
  return updateSession(session, { status: 'complete', endedAt: nowISO(), rpe, notes });
}

// Descartar no borra: la sesión queda oculta y se puede recuperar desde una copia.
export async function discardSession(session) {
  return updateSession(session, { status: 'discarded', endedAt: nowISO() });
}

export async function addWellnessNote(session, text) {
  const at = nowISO();
  await put('wellness', { id: newId(), date: session.date, sessionId: session.id, discomfort: { notes: text }, createdAt: at, updatedAt: at });
}

export function plannedSets(session, item) {
  return item.sets + (session.extraSets?.[item.id] || 0);
}

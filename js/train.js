// Pantallas de entrenamiento: lista de rutinas, importación y sesión en curso.

import { get, getAll, getMeta } from './db.js';
import { el, toast, sheet, confirmSheet, formatDate } from './ui.js';
import { createSnapshot } from './backup.js';
import {
  FIELD_DEFS, BLOCK_TYPES, validateTemplateFile, previewTemplateImport, applyTemplateImport,
  formatTarget, formatNum, formatTime, loadConfig,
} from './templates.js';
import {
  activeSession, startFromTemplate, setsOf, saveSet, unconfirmSet, previousFor,
  finishSession, discardSession, addWellnessNote, slotModel, segmentTarget, effectiveRest,
  isAdjusted, applyAdjust, resetAdjust, addSet, omitItem, restoreItem, substituteItem,
  undoSubstitution, lastSubstitutionFor, startRest, restStatus, updateRest, endRest, restRange,
  createExercise, OMIT_REASONS, ADJUST_REASONS, sessionLayout, addExerciseToSession, removeAddedExercise,
} from './session.js';
import { setMeta } from './db.js';
import { onTick, restPhase, unlockAudio } from './runtime.js';
import { rpePicker, reasonNote } from './widgets.js';
import { EQUIPMENT, LOAD_TYPES, CATEGORIES } from './templates.js';

const ui = { focusItemId: null, anchorItemId: null, drafts: new Map(), unsub: null, sessionId: null, sessionView: false };
const ROUND_BLOCKS = new Set(['emom', 'circuit', 'intervals']);

export function leaveSessionView() {
  ui.unsub?.(); ui.unsub = null; ui.sessionView = false;
  document.body.classList.remove('has-rest');
}

// --- Valores no confirmados: se guardan para no perderlos al navegar o cerrar la app.
const DRAFTS_KEY = 'pfa-drafts';
function saveDrafts() {
  try { localStorage.setItem(DRAFTS_KEY, JSON.stringify({ sessionId: ui.sessionId, drafts: Object.fromEntries(ui.drafts) })); } catch {}
}
function loadDrafts(sessionId) {
  try {
    const d = JSON.parse(localStorage.getItem(DRAFTS_KEY) || 'null');
    return d && d.sessionId === sessionId ? new Map(Object.entries(d.drafts || {})) : new Map();
  } catch { return new Map(); }
}
export function clearStoredDrafts() { try { localStorage.removeItem(DRAFTS_KEY); } catch {} }


// ---------------------------------------------------------------------------
// Entrenar
// ---------------------------------------------------------------------------

export async function renderEntrenar(rerender) {
  const [templates, plan, active] = await Promise.all([getAll('templates'), getMeta('planState', { status: 'paused' }), activeSession()]);
  const versions = new Map((await getAll('templateVersions')).map(v => [v.id, v]));
  const list = templates.filter(t => !t.archived).sort((a, b) => String(a.name).localeCompare(String(b.name), 'es'));
  const nodes = [el('header', { class: 'page-header' }, el('h1', {}, 'Entrenar'))];

  if (active) {
    nodes.push(el('section', { class: 'card accent-card' },
      el('p', { class: 'eyebrow' }, 'Sesión en curso'),
      el('h2', {}, active.templateName || 'Sesión libre'),
      el('p', { class: 'muted' }, `Empezada ${formatDate(active.startedAt)}`),
      el('a', { class: 'btn primary', href: `#/sesion/${active.id}` }, 'Continuar sesión')));
  }

  if (plan.status !== 'active') {
    nodes.push(el('p', { class: 'muted note' }, 'El plan está en pausa: la app no te propone sesiones, pero puedes registrar las que quieras.'));
  }

  const fileInput = importInput(rerender);
  if (!list.length) {
    nodes.push(el('section', { class: 'card' },
      el('h2', {}, 'Importa tus rutinas'),
      el('p', {}, 'Las rutinas se cargan desde un archivo .json. Así nunca se publican y puedes cambiarlas sin tocar la app.'),
      el('button', { class: 'btn primary', id: 'btn-import-tpl', onclick: () => fileInput.click() }, 'Importar rutinas'), fileInput));
    return el('div', { class: 'stack' }, nodes);
  }

  for (const t of list) {
    const v = versions.get(t.currentVersionId);
    const nEx = v ? v.blocks.reduce((a, b) => a + b.items.length, 0) : 0;
    nodes.push(el('section', { class: 'card tpl-card' },
      el('div', { class: 'row' }, el('h2', {}, t.name), el('span', { class: 'muted small-nb' }, `v${t.currentVersion}`)),
      v?.description ? el('p', { class: 'muted' }, v.description) : null,
      el('p', { class: 'muted' }, `${v?.blocks.length || 0} bloques · ${nEx} ejercicios`),
      el('button', { class: `btn ${active ? '' : 'primary'}`, dataset: { tpl: t.id }, onclick: () => start(t, active) }, 'Empezar')));
  }
  nodes.push(el('button', { class: 'btn ghost', id: 'btn-import-tpl', onclick: () => fileInput.click() }, 'Importar rutinas'), fileInput);
  return el('div', { class: 'stack' }, nodes);
}

async function start(tpl, active) {
  if (active) {
    const go = await sheet({
      title: 'Ya tienes una sesión en curso',
      content: el('p', {}, `«${active.templateName}» sigue abierta. Termínala o descártala antes de empezar otra.`),
      actions: [{ label: 'Cancelar', kind: 'ghost', value: false }, { label: 'Ir a la sesión', kind: 'primary', value: true }],
    });
    if (go) location.hash = `#/sesion/${active.id}`;
    return;
  }
  const s = await startFromTemplate(tpl.id);
  ui.focusItemId = null; ui.drafts.clear();
  location.hash = `#/sesion/${s.id}`;
}

// ---------------------------------------------------------------------------
// Importar rutinas
// ---------------------------------------------------------------------------

export function importInput(rerender) {
  return el('input', { type: 'file', accept: '.json,application/json', class: 'hidden', id: 'tpl-input',
    onchange: async (e) => {
      const f = e.target.files?.[0]; e.target.value = '';
      if (!f) return;
      try { await importTemplatesFlow(await f.text()); rerender(); }
      catch (err) { console.error(err); toast(err.message || String(err), 'error'); }
    } });
}

const STATUS_TXT = { new: 'nuevo', updated: 'se actualizará', same: 'sin cambios' };

export async function importTemplatesFlow(text) {
  const existingIds = (await getAll('exercises')).map(e => e.id);
  const res = validateTemplateFile(text, existingIds);
  if (!res.ok) {
    await sheet({ title: 'No se puede importar', content: el('div', {},
      el('ul', { class: 'errors' }, res.errors.map(e => el('li', {}, e))),
      res.moreErrors ? el('p', { class: 'muted' }, `Y ${res.moreErrors} errores más.`) : null,
      el('p', { class: 'muted' }, 'No se ha modificado nada.')),
      actions: [{ label: 'Entendido', kind: 'primary' }] });
    return;
  }
  const prev = await previewTemplateImport(res.data);
  const exNew = prev.exercises.filter(x => x.status === 'new');
  const exUpd = prev.exercises.filter(x => x.status === 'updated');
  const exSame = prev.exercises.filter(x => x.status === 'same');
  const tChanged = prev.templates.filter(x => x.status !== 'same');
  if (!exNew.length && !exUpd.length && !tChanged.length) {
    await sheet({ title: 'Nada que importar', content: el('p', {}, 'Ya tienes estas rutinas y ejercicios exactamente así.'), actions: [{ label: 'Entendido', kind: 'primary' }] });
    return;
  }
  const content = el('div', {},
    el('h3', {}, 'Plantillas'),
    el('ul', { class: 'kv' }, prev.templates.map(t => el('li', {}, el('span', {}, t.item.name),
      el('strong', {}, t.status === 'new' ? 'nueva' : t.status === 'same' ? 'sin cambios' : `versión ${t.version}`)))),
    tChanged.some(t => t.status === 'newVersion') ? el('p', { class: 'muted' }, 'Las versiones anteriores se conservan y tu historial no cambia.') : null,
    el('h3', {}, 'Ejercicios'),
    el('p', {}, `${exNew.length} nuevos · ${exUpd.length} actualizados · ${exSame.length} sin cambios`),
    exNew.length && existingIds.length ? el('p', { class: 'warn-text' }, 'Revisa los nuevos: si alguno ya lo tenías con otro identificador, su historial quedaría separado.') : null,
    exNew.length || exUpd.length ? el('details', { open: exNew.length <= 8 && existingIds.length > 0 },
      el('summary', {}, 'Ver ejercicios nuevos y actualizados'),
      el('ul', { class: 'plain' }, [...exNew, ...exUpd].map(x => el('li', {}, `${x.item.name} · ${x.item.id} (${STATUS_TXT[x.status]})`)))) : null,
    res.warnings.length ? el('ul', { class: 'plain' }, res.warnings.map(w => el('li', {}, w))) : null,
    el('p', { class: 'muted' }, 'Antes se guardará una copia interna.'));
  const ok = await sheet({ title: 'Importar rutinas', content, actions: [
    { label: 'Cancelar', kind: 'ghost', value: false },
    { label: 'Importar', kind: 'primary', value: true, id: 'btn-tpl-confirm' }] });
  if (!ok) return;
  await createSnapshot('Antes de importar rutinas');
  await applyTemplateImport(prev, res.data.formatVersion);
  toast('Rutinas importadas');
}

// ---------------------------------------------------------------------------
// Sesión
// ---------------------------------------------------------------------------

export function fieldsFor(item, ex) { return item.fields || ex.fields || []; }

export function unitLabel(field, ex) {
  if (field === 'load') return ex.loadType === 'perHand' ? 'kg/mano' : ex.loadType === 'added' ? 'kg añadidos' : 'kg';
  return FIELD_DEFS[field].label;
}

export function fmtValue(field, v, ex) {
  if (v == null) return '—';
  if (field === 'time') return formatTime(v);
  if (field === 'load' && ex.loadType === 'added') return (v > 0 ? '+' : v < 0 ? '−' : '') + formatNum(Math.abs(v));
  return formatNum(v);
}

export function summarizeValues(values, ex, fields) {
  if (!fields.length) return 'hecho';
  return fields.map(f => {
    const v = values?.[f];
    if (v == null) return f === 'load' ? `— ${unitLabel(f, ex).replace(' añadidos', '')}` : null;
    if (f === 'load') return `${fmtValue(f, v, ex)} ${unitLabel(f, ex).replace(' añadidos', '')}`;
    if (f === 'reps') return `× ${formatNum(v)}`;
    if (f === 'time') return formatTime(v);
    return `${formatNum(v)} ${FIELD_DEFS[f].label}`;
  }).filter(Boolean).join(' ') || '—';
}

export function summarizeSetGroup(group, ex, fields) {
  if (group.length === 1 && (group[0].side === 'both' || group[0].side == null)) return summarizeValues(group[0].values, ex, fields) + (group[0].side === 'both' ? ' (c/lado)' : '');
  return group.map(s => `${s.side === 'L' ? 'I' : 'D'} ${summarizeValues(s.values, ex, fields)}`).join(' · ');
}

export function plannedText(ex, { sets, target = {}, restSec = null, fields }) {
  const t = target || {};
  const parts = [];
  const main = fields.filter(f => t[f] != null).map(f => {
    const v = formatTarget(t[f], f);
    if (f === 'reps') return `${v} reps`;
    if (f === 'time') return v;
    if (f === 'load') return `${v} ${unitLabel(f, ex)}`;
    return `${v} ${FIELD_DEFS[f].label}`;
  });
  parts.push(`${sets} × ${main.join(' · ') || (fields.length ? '—' : 'hecho')}${ex.unilateral ? ' por lado' : ''}`);
  if (t.rir != null) parts.push(`RIR ${formatTarget(t.rir)}`);
  if (t.rpe != null && !fields.includes('rpe')) parts.push(`RPE ${formatTarget(t.rpe)}`);
  if (restSec != null) parts.push(`descanso ${restText(restSec)}`);
  return parts.join(' · ');
}

export function restText(r) {
  return Array.isArray(r) ? `${formatTime(r[0])}–${formatTime(r[1])}` : formatTime(r);
}

export function blockText(b) {
  const p = [BLOCK_TYPES[b.type] || b.type];
  if (b.rounds) p.push(`${b.rounds} rondas`);
  if (b.type === 'emom' && b.intervalSec) p.push(`cada ${formatTime(b.intervalSec)}`);
  if (b.workSec) p.push(`${formatTime(b.workSec)} trabajo`);
  if (b.restSec) p.push(`${formatTime(b.restSec)} recuperación`);
  if (b.durationMin) p.push(`${formatNum(b.durationMin)} min`);
  return p.join(' · ');
}

export function groupBySet(sets) {
  const m = new Map();
  for (const s of sets) { if (!m.has(s.setNumber)) m.set(s.setNumber, []); m.get(s.setNumber).push(s); }
  return m;
}

// Valores con los que se rellena una serie a partir de la última vez y lo previsto.
// Lo previsto manda en lo que el plan fija (reps, tiempo, distancia…): se conserva
// lo de la última vez solo si está dentro de lo previsto. La carga no se prescribe:
// sale de la última vez (o de lo indicado si no hay historial).
function prefill(fields, target, n, prev) {
  const prevGroups = prev ? groupBySet(prev.sets) : new Map();
  const prevNums = [...prevGroups.keys()].sort((a, b) => a - b);
  const g = prevGroups.get(n) || (prevNums.length ? prevGroups.get(prevNums[prevNums.length - 1]) : null);
  const first = t => t == null ? null : Array.isArray(t) ? t[0] : t;
  const fromTarget = () => Object.fromEntries(fields.map(f => [f, first(target?.[f])]));
  const pick = v => Object.fromEntries(fields.map(f => {
    const pv = v?.[f] ?? null;
    const t = target?.[f];
    if (f === 'load' || t == null) return [f, pv ?? first(t)];
    const inside = pv != null && (Array.isArray(t) ? pv >= t[0] && pv <= t[1] : pv === t);
    return [f, inside ? pv : first(t)];
  }));
  if (g && g.some(s => s.side === 'L' || s.side === 'R')) {
    const L = g.find(s => s.side === 'L'), R = g.find(s => s.side === 'R');
    return { split: true, sides: { L: pick(L?.values), R: pick(R?.values || L?.values) } };
  }
  return { split: false, sides: { both: g ? pick(g[0].values) : fromTarget() } };
}

function stepValue(field, value, dir, ex) {
  const def = FIELD_DEFS[field];
  if (field === 'load') {
    const cfg = loadConfig(ex);
    const min = ex.loadType === 'added' ? def.min : 0;
    if (cfg.options) {
      const o = cfg.options;
      if (value == null) return o[0];
      if (dir > 0) return o.find(x => x > value + 1e-9) ?? o[o.length - 1];
      const lower = o.filter(x => x < value - 1e-9);
      return lower.length ? lower[lower.length - 1] : (ex.loadType === 'added' ? Math.max(min, value - 1) : o[0]);
    }
    const step = cfg.step || def.step;
    if (value == null) return ex.loadType === 'added' ? 0 : step;
    return Math.min(def.max, Math.max(min, Math.round((value + dir * step) * 100) / 100));
  }
  if (value == null) return dir > 0 ? (field === 'time' ? 30 : def.step) : 0;
  let v = value + dir * def.step;
  v = Math.min(def.max, Math.max(def.min, v));
  return def.int ? Math.round(v) : Math.round(v * 100) / 100;
}

async function askNumber(field, current, ex) {
  const def = FIELD_DEFS[field];
  if (field === 'time') {
    const m = el('input', { class: 'text-input num', type: 'number', inputmode: 'numeric', min: '0', value: current != null ? Math.floor(current / 60) : '', 'aria-label': 'Minutos' });
    const s = el('input', { class: 'text-input num', type: 'number', inputmode: 'numeric', min: '0', max: '59', value: current != null ? Math.round(current % 60) : '', 'aria-label': 'Segundos' });
    const r = await sheet({ title: 'Tiempo', content: el('div', { class: 'time-inputs' }, el('label', { class: 'field' }, 'Minutos', m), el('label', { class: 'field' }, 'Segundos', s)),
      actions: [{ label: 'Cancelar', kind: 'ghost', value: undefined }, { label: 'Sin dato', kind: '', value: null },
        { label: 'Aceptar', kind: 'primary', onClick: () => {
          if (m.value === '' && s.value === '') return null;
          const t = Number(m.value || 0) * 60 + Number(s.value || 0);
          if (!Number.isFinite(t) || t < 0) { toast('Valor no válido', 'error'); return false; }
          return Math.round(t);
        } }] });
    return r;
  }
  const inp = el('input', { class: 'text-input num', type: 'text', inputmode: field === 'load' && ex.loadType === 'added' ? 'text' : 'decimal', value: current != null ? String(current).replace('.', ',') : '', 'aria-label': unitLabel(field, ex) });
  const p = sheet({ title: unitLabel(field, ex).replace(/^./, c => c.toUpperCase()), content: el('label', { class: 'field' }, field === 'load' && ex.loadType === 'added' ? 'Negativo para asistencia (ej. -10)' : 'Valor', inp),
    actions: [{ label: 'Cancelar', kind: 'ghost', value: undefined }, { label: 'Sin dato', kind: '', value: null },
      { label: 'Aceptar', kind: 'primary', onClick: () => {
        const t = inp.value.trim().replace(',', '.').replace('−', '-');
        if (t === '') return null;
        const n = Number(t);
        if (!Number.isFinite(n) || n < (field === 'load' && ex.loadType === 'added' ? def.min : Math.max(0, def.min)) || n > def.max) { toast('Valor no válido', 'error'); return false; }
        return def.int ? Math.round(n) : n;
      } }] });
  setTimeout(() => { inp.focus(); inp.select(); }, 50);
  return p;
}

// Editor de una serie. draft: { split, sides: {both|L|R: values}, rir, note, more }
export function setEditor({ ex, item, draft, onChange, compact = false }) {
  const fields = fieldsFor(item, ex);
  // draft.suggested (opcional): campos con un valor solo sugerido, aún no confirmado por el usuario.
  const touch = (sideKey, f) => { draft.suggested?.delete(`${sideKey}|${f}`); };
  const stepper = (sideKey, f) => {
    const v = draft.sides[sideKey][f];
    const sug = v != null && !!draft.suggested?.has(`${sideKey}|${f}`);
    return el('div', { class: `stepper ${sug ? 'suggested' : ''}`, dataset: { field: f, side: sideKey } },
      el('div', { class: 'stepper-row' },
        el('button', { class: 'step-btn', 'aria-label': `Menos ${unitLabel(f, ex)}`, onclick: () => { draft.sides[sideKey][f] = stepValue(f, v, -1, ex); touch(sideKey, f); onChange(); } }, '−'),
        el('button', { class: `step-val ${v == null ? 'empty' : ''}`, 'aria-label': `Escribir ${unitLabel(f, ex)}`, onclick: async () => {
          const r = await askNumber(f, v, ex); if (r !== undefined) { draft.sides[sideKey][f] = r; touch(sideKey, f); onChange(); } } },
          el('span', { class: 'num' }, fmtValue(f, v, ex)), el('span', { class: 'unit' }, f === 'time' ? '' : unitLabel(f, ex)),
          sug ? el('span', { class: 'sug-mark' }, 'sugerido') : null),
        el('button', { class: 'step-btn', 'aria-label': `Más ${unitLabel(f, ex)}`, onclick: () => { draft.sides[sideKey][f] = stepValue(f, v, 1, ex); touch(sideKey, f); onChange(); } }, '+')),
    );
  };
  const sideBlock = (sideKey, label) => el('div', { class: 'side-block' },
    label ? el('p', { class: 'side-label' }, label) : null,
    fields.length ? el('div', { class: 'steppers' }, fields.map(f => stepper(sideKey, f))) : null);

  const optFields = [...(fields.some(f => f === 'reps' || f === 'load') ? ['rir'] : []), ...(ex.optionalFields || [])];
  const more = el('div', { class: 'more' },
    el('button', { class: 'link-btn', onclick: () => { draft.more = !draft.more; onChange(); } },
      draft.more ? '− Ocultar datos opcionales' : `+ ${[optFields.includes('rir') ? 'RIR' : null, ex.optionalFields?.length ? 'más datos' : null, 'nota'].filter(Boolean).join(', ')} (opcional)`),
    draft.more ? el('div', { class: 'more-body' },
      optFields.includes('rir') ? el('div', { class: 'rir-row' }, el('span', { class: 'side-label' }, 'RIR (repeticiones en reserva)'),
        el('div', { class: 'chips' }, [0, 1, 2, 3, 4, 5].map(n => el('button', { class: `chip ${draft.rir === n ? 'on' : ''}`, onclick: () => { draft.rir = draft.rir === n ? null : n; onChange(); } }, n === 5 ? '5+' : String(n))))) : null,
      (ex.optionalFields || []).length ? el('div', { class: 'steppers' }, ex.optionalFields.map(f => {
        const k = draft.split ? 'L' : 'both';
        draft.sides[k][f] = draft.sides[k][f] ?? null;
        return stepper(k, f);
      })) : null,
      el('textarea', { class: 'text-input note', rows: '2', placeholder: 'Nota', oninput: (e) => { draft.note = e.target.value || null; } }, draft.note || '')) : null);

  return el('div', { class: `editor ${compact ? 'compact' : ''}` },
    ex.unilateral ? el('div', { class: 'seg' },
      el('button', { class: `seg-btn ${!draft.split ? 'on' : ''}`, onclick: () => { if (draft.split) { draft.split = false; draft.sides = { both: { ...draft.sides.L } }; onChange(); } } }, 'Lados iguales'),
      el('button', { class: `seg-btn ${draft.split ? 'on' : ''}`, onclick: () => { if (!draft.split) { draft.split = true; draft.sides = { L: { ...draft.sides.both }, R: { ...draft.sides.both } }; onChange(); } } }, 'Lados distintos')) : null,
    draft.split ? [sideBlock('L', 'Izquierda'), sideBlock('R', 'Derecha')] : sideBlock('both', ex.unilateral ? 'Cada lado' : null),
    more);
}

export function draftEntries(draft, ex) {
  if (draft.split) return [{ side: 'L', values: { ...draft.sides.L } }, { side: 'R', values: { ...draft.sides.R } }];
  return [{ side: ex.unilateral ? 'both' : null, values: { ...draft.sides.both } }];
}

export function draftFromSaved(group, ex, item) {
  const fields = [...fieldsFor(item, ex), ...(ex.optionalFields || [])];
  const pick = v => Object.fromEntries(fields.map(f => [f, v?.[f] ?? null]));
  const split = group.some(s => s.side === 'L' || s.side === 'R');
  const sides = split ? { L: pick(group.find(s => s.side === 'L')?.values), R: pick(group.find(s => s.side === 'R')?.values) } : { both: pick(group[0].values) };
  return { split, sides, rir: group[0].rir ?? null, note: group[0].note ?? null, more: group[0].rir != null || !!group[0].note };
}

// ---------------------------------------------------------------------------
// Pantalla de sesión
// ---------------------------------------------------------------------------

const ROUND_TYPES = ROUND_BLOCKS;
const exFallback = (id, fields = ['reps']) => ({ id, name: id, fields, optionalFields: [], loadType: null, unilateral: false });

function segInfo(m, item, exercises) {
  const seg = m.active;
  const ex = exercises.get(seg.exerciseId) || exFallback(seg.exerciseId, item.fields || ['reps']);
  const fields = seg.isSub ? (ex.fields || []) : (item.fields || ex.fields || []);
  return { seg, ex, fields };
}

function clearDrafts(prefix) {
  for (const k of [...ui.drafts.keys()]) if (k.startsWith(prefix)) ui.drafts.delete(k);
  saveDrafts();
}

export async function renderSesion(id, rerender) {
  const session = await get('sessions', id);
  if (!session) return el('section', { class: 'card' }, el('h2', {}, 'Sesión no encontrada'), el('a', { class: 'btn', href: '#/entrenar' }, 'Volver'));
  if (ui.sessionId !== id) { ui.sessionId = id; ui.focusItemId = null; ui.anchorItemId = null; ui.drafts = loadDrafts(id); }
  const readOnly = session.status !== 'in_progress';
  const settings = { autoRest: await getMeta('autoRest', true), keepOn: await getMeta('keepScreenOn', false) };
  leaveSessionView();
  ui.sessionView = !readOnly;

  const exercises = new Map((await getAll('exercises')).map(e => [e.id, e]));
  const sets = await setsOf(id);
  const layout = sessionLayout(session);
  const items = layout.flatMap(x => x.items.map(it => ({ block: x.block, item: it })));
  const models = new Map(items.map(x => [x.item.id, slotModel(session, x.item, sets)]));
  const infos = new Map(items.map(x => [x.item.id, segInfo(models.get(x.item.id), x.item, exercises)]));
  const prevs = new Map(await Promise.all(items.map(async x => {
    const { seg, ex, fields } = infos.get(x.item.id);
    return [x.item.id, await previousFor(seg.exerciseId, id, {
      templateId: session.templateId, itemId: seg.segId,
      context: `${x.block.type || 'sets'}|${fields.join(',')}`, exerciseFields: ex.fields || [] })];
  })));
  const lastSubs = new Map(readOnly ? [] : await Promise.all(items.map(async x => [x.item.id, models.get(x.item.id).sub ? null : await lastSubstitutionFor(session, x.item)])));
  const pendingOf = x => models.get(x.item.id).active.pending;

  // Orden: por rondas en EMOM/circuitos/intervalos; ejercicio a ejercicio en series;
  // siempre hacia delante desde el último ejercicio tocado o confirmado.
  const nextIn = (cands) => {
    const pend = cands.filter(x => pendingOf(x) != null);
    if (!pend.length) return null;
    if (ROUND_TYPES.has(pend[0].block.type) && !pend[0].item.added) {
      const sameBlock = pend.filter(x => x.block.id === pend[0].block.id && !x.item.added);
      const minRound = Math.min(...sameBlock.map(pendingOf));
      return sameBlock.find(x => pendingOf(x) === minRound);
    }
    return pend[0];
  };
  const required = x => !x.item.optional && !x.block.optional;
  // Al reabrir la app, se sigue desde el último ejercicio registrado.
  if (!ui.anchorItemId && sets.length) {
    const last = sets.reduce((a, b) => ((a.completedAt || '') > (b.completedAt || '') ? a : b));
    ui.anchorItemId = last.itemId.split('>')[0];
  }
  let focus = items.find(x => x.item.id === ui.focusItemId);
  if (!focus && !readOnly) {
    const start = Math.max(0, items.findIndex(x => x.item.id === ui.anchorItemId));
    const anchor = ui.anchorItemId ? items[start] : null;
    if (anchor && ROUND_TYPES.has(anchor.block.type)) focus = nextIn(items.filter(x => x.block.id === anchor.block.id));
    const after = items.slice(start);
    focus = focus || nextIn(after.filter(required)) || nextIn(after) || nextIn(items.filter(required)) || nextIn(items);
  }
  if (focus) ui.focusItemId = focus.item.id;

  const totalPlanned = [...models.values()].reduce((a, m) => a + m.plannedTotal, 0);
  const done = [...models.values()].reduce((a, m) => a + m.doneTotal, 0);

  const sinceEl = el('span', { class: 'since', id: 'since' });
  const updateSince = () => {
    const last = session.lastSetAt;
    if (!last) { sinceEl.textContent = 'Sin series aún'; return; }
    const s = Math.max(0, Math.floor((Date.now() - new Date(last).getTime()) / 1000));
    sinceEl.textContent = `Última serie hace ${formatTime(s)}`;
  };
  updateSince();

  const header = el('div', { class: 'session-bar' },
    el('div', { class: 'session-bar-main' },
      el('strong', {}, session.templateName || 'Sesión libre'),
      el('span', { class: 'muted' }, `${done}/${totalPlanned} series`), readOnly ? null : sinceEl,
      readOnly ? null : el('button', { class: 'link-btn tiny', id: 'btn-autorest', onclick: async () => {
        await setMeta('autoRest', !settings.autoRest); toast(settings.autoRest ? 'Descanso automático desactivado' : 'Descanso automático activado'); rerender(true);
      } }, `Descanso automático: ${settings.autoRest ? 'sí' : 'no'}`)),
    readOnly ? el('span', { class: 'pill ok' }, session.status === 'complete' ? 'Terminada' : 'Descartada')
      : el('button', { class: 'btn small', id: 'btn-finish', onclick: () => finishFlow(session.id, done, totalPlanned) }, 'Terminar'));

  const ctx = { session, exercises, models, infos, prevs, lastSubs, readOnly, rerender, settings };
  const cards = [];
  for (const { block: b, items: its } of layout) {
    cards.push(el('div', { class: 'block-head' },
      el('h2', {}, b.name), b.pseudo ? null : el('span', { class: 'badge' }, blockText(b)), b.optional ? el('span', { class: 'badge opt' }, 'Opcional') : null,
      b.notes ? el('p', { class: 'muted block-notes' }, b.notes) : null));
    for (const it of its) cards.push(slotCard({ ...ctx, x: { block: b, item: it }, focused: focus && focus.item.id === it.id }));
  }
  if (!readOnly) cards.push(el('button', { class: 'btn ghost add-ex', id: 'btn-add-exercise', onclick: () => addExerciseFlow(ctx) }, '+ Añadir ejercicio'));

  const restEl = readOnly ? null : restPanel(session, rerender);
  document.body.classList.toggle('has-rest', !!restEl);
  if (!readOnly) ui.unsub = onTick((s, st) => { if (s?.id === id) { session.lastSetAt = s.lastSetAt; updateSince(); restEl?._paint?.(s.rest, st); } });
  return el('div', { class: 'session' }, header, el('div', { class: 'stack' }, cards), restEl);
}

// --- Cronómetro de descanso -------------------------------------------------------

function restPanel(session, rerender) {
  if (!session.rest) return null;
  let rest = session.rest;
  const timeEl = el('div', { class: 'rest-time' });
  const subEl = el('div', { class: 'rest-sub' });
  const badge = el('span', { class: 'rest-badge' });
  const pauseBtn = el('button', { class: 'rest-btn', id: 'rest-pause' });
  const plannedTxt = rest.max != null ? `${formatClock(rest.min)}–${formatClock(rest.max)}` : formatClock(rest.min);
  const act = (fn) => async () => {
    const s = await updateRest(session.id, fn);
    rest = s.rest || rest; session.rest = s.rest; paint(rest, restPhase(rest));
  };
  const paint = (r, st) => {
    if (!r) return;
    rest = r;
    st = st || restPhase(rest);
    if (st.remaining > 0) timeEl.textContent = formatClock(st.remaining);
    else timeEl.textContent = '+' + formatClock(-st.remaining);
    let sub;
    if (st.paused) sub = 'Cuenta atrás en pausa';
    else if (st.phase === 'counting') sub = rest.max != null ? `Mínimo en ${formatClock(st.remaining)}` : 'Descansando';
    else if (st.phase === 'min') sub = `Máximo en ${formatClock(st.toMax)}`;
    else sub = rest.max != null ? 'Tiempo extra' : 'Tiempo extra';
    subEl.textContent = `${sub} · real ${formatClock(st.real)}`;
    badge.textContent = st.phase === 'counting' ? 'Descanso' : st.phase === 'min' ? 'Mínimo cumplido' : (rest.max != null ? 'Máximo alcanzado' : 'Descanso cumplido');
    panel.dataset.phase = st.paused ? 'paused' : st.phase;
    pauseBtn.textContent = st.paused ? 'Reanudar' : 'Pausa';
  };
  pauseBtn.addEventListener('click', act((r, now) => {
    if (r.pausedAt != null) { r.pausedMs += now - r.pausedAt; r.pausedAt = null; } else r.pausedAt = now;
  }));
  const panel = el('div', { class: 'rest-panel', id: 'rest-panel' },
    el('div', { class: 'rest-top' }, badge, el('span', { class: 'muted' }, `previsto ${plannedTxt}`)),
    timeEl, subEl,
    el('div', { class: 'rest-btns' },
      el('button', { class: 'rest-btn', id: 'rest-minus', onclick: act(r => { r.offsetSec -= 30; }) }, '−30 s'),
      pauseBtn,
      el('button', { class: 'rest-btn', id: 'rest-restart', onclick: act((r, now) => { r.cdStart = now; r.pausedMs = 0; r.pausedAt = null; r.offsetSec = 0; r.signaledMin = false; r.signaledMax = false; }) }, 'Reiniciar'),
      el('button', { class: 'rest-btn', id: 'rest-plus', onclick: act(r => { r.offsetSec += 30; }) }, '+30 s')),
    el('button', { class: 'btn primary rest-end', id: 'rest-end', onclick: async () => {
      const sec = await endRest(session.id, { exact: true });
      toast(`Descanso: ${formatClock(sec)}`); rerender(true);
    } }, 'Terminar descanso'));
  panel._paint = paint;
  paint(rest);
  return panel;
}

export function formatClock(sec) {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

// --- Tarjeta de un hueco ------------------------------------------------------------

function slotCard(ctx) {
  const { session, exercises, models, infos, prevs, lastSubs, readOnly, rerender, x, focused } = ctx;
  const { item, block } = x;
  const m = models.get(item.id);
  const { seg, ex, fields } = infos.get(item.id);
  const origEx = exercises.get(item.exerciseId) || exFallback(item.exerciseId, item.fields || ['reps']);
  const prev = prevs.get(item.id);
  const isRound = ROUND_TYPES.has(block.type) && !item.added;
  const complete = !m.free && !m.omitted && seg.pending == null && m.doneTotal >= m.plannedTotal;

  const subLine = [m.free ? `${m.doneTotal} ${m.doneTotal === 1 ? 'serie' : 'series'}` : `${m.doneTotal}/${m.plannedTotal} series`];
  if (item.added) subLine.push('añadido');
  if (item.optional && !item.added) subLine.push('opcional');
  if (m.sub) subLine.push(`sustituye a ${origEx.name}`);
  if (m.omitted) subLine.push(`omitido · ${OMIT_REASONS[m.omit.reason] || ''}`.trim());
  const head = el('button', { class: 'item-head', onclick: () => { if (readOnly) return; ui.focusItemId = item.id; ui.anchorItemId = item.id; rerender(true); } },
    el('div', {}, el('span', { class: 'item-name' }, ex.name), el('span', { class: 'item-sub' }, subLine.join(' · '))),
    m.omitted ? el('span', { class: 'tag warnt' }, 'Omitido') : complete ? el('span', { class: 'done-mark', 'aria-label': 'Completado' }, '✓') : null);

  const classes = `card item ${complete ? 'complete' : ''} ${m.omitted ? 'omitted' : ''}`;
  if (!focused) return el('section', { class: classes, dataset: { item: item.id } }, head);

  const effRest = effectiveRest(session, item);
  const planText = plannedText(origEx, { sets: item.sets, target: item.target, restSec: item.restSec ?? null, fields: item.fields || origEx.fields || [] });
  const firstPending = seg.pending || 1;
  const adj = segmentTarget(session, item, seg, fields, firstPending);
  const adjusted = isAdjusted(session, item) || !!m.sub;
  let adjText = adjusted ? plannedText(ex, { sets: m.sub ? seg.planned : (m.T ?? 'n'), target: adj.target, restSec: effRest, fields }) : null;
  if (adjText && m.free) adjText = adjText.replace(/^n × (— · |—$|hecho · |hecho$)?/, 'Series libres · ').replace(/ · $/, '');

  const prevGroups = prev ? groupBySet(prev.sets) : new Map();
  const prevLine = prev
    ? el('p', { class: 'prev-line' }, el('span', { class: 'tag prev' }, `Última vez · ${formatDate(prev.session.startedAt, false)}${prev.kind === 'sameContext' ? ` · ${prev.session.templateName || 'otra sesión'}` : ''}`), ' ',
        [...prevGroups.values()].map(g => summarizeSetGroup(g, ex, fields)).join(' · '))
    : el('p', { class: 'prev-line muted' }, 'Sin referencias anteriores en este contexto.');

  const doneToday = seg.done;
  const initialDraft = (n) => {
    const { target, forced } = segmentTarget(session, item, seg, fields, n);
    let d;
    if (prevGroups.get(n)) d = { ...prefill(fields, target, n, prev), origin: 'prev' };
    else {
      const doneNums = [...doneToday.keys()].filter(k => k < n).sort((a, b) => a - b);
      if (doneNums.length) { const ds = draftFromSaved(doneToday.get(doneNums[doneNums.length - 1]), ex, { fields }); d = { split: ds.split, sides: ds.sides, origin: 'same', from: doneNums[doneNums.length - 1] }; }
      else d = { ...prefill(fields, target, n, prev), origin: prev ? 'prevLast' : 'plan' };
    }
    const fk = Object.keys(forced).filter(f => fields.includes(f));
    if (fk.length) {
      for (const side of Object.values(d.sides)) for (const f of fk) side[f] = Array.isArray(forced[f]) ? forced[f][0] : forced[f];
      d.origin = 'adjusted';
    }
    return d;
  };
  const originText = (d, n) => {
    if (d.origin === 'adjusted') return 'Valores ajustados hoy';
    if (d.origin === 'prev') return `Última vez: ${summarizeSetGroup(prevGroups.get(n), ex, fields)}`;
    if (d.origin === 'same') return `Igual que la serie ${d.from}`;
    if (d.origin === 'prevLast') return 'Según la última vez';
    const vals = Object.values(d.sides).flatMap(v => Object.values(v));
    return vals.length && vals.every(v => v == null) ? 'Toca un número para escribirlo' : 'Valores previstos';
  };

  const rows = [];
  for (const sg of m.segs) {
    const sgEx = exercises.get(sg.exerciseId) || exFallback(sg.exerciseId);
    const sgFields = sg.isSub ? (sgEx.fields || []) : (item.fields || sgEx.fields || []);
    if (m.segs.length > 1) rows.push(el('p', { class: 'seg-label' }, sg.isSub ? `Con ${sgEx.name}` : `Con ${sgEx.name} (original)`));
    for (let n = 1; n <= sg.planned; n++) {
      const g = sg.done.get(n);
      const label = isRound ? `R${n}` : n;
      if (g) {
        const rest = g[0].restAfterSec != null ? `descanso ${g[0].restExact ? '' : '≈ '}${formatClock(g[0].restAfterSec)}` : '';
        rows.push(el('button', { class: 'set-row done', dataset: { set: n, seg: sg.segId }, onclick: () => !readOnly && editSavedSet(session, sg.segId, sgEx, sgFields, n, g, rerender) },
          el('span', { class: 'set-n' }, label), el('span', { class: 'set-val' }, summarizeSetGroup(g, sgEx, sgFields), el('small', { class: 'rest-note' }, rest)),
          el('span', { class: 'tag ok' }, '✓ hecha')));
        continue;
      }
      if (!sg.active) continue;
      if (m.omitted) continue;
      if (n === sg.pending && !readOnly) {
        const key = `${sg.segId}#${n}`;
        if (!ui.drafts.has(key)) ui.drafts.set(key, { ...initialDraft(n), rir: null, note: null, more: false });
        const draft = ui.drafts.get(key);
        const holder = el('div', { class: 'current' });
        const paint = () => { saveDrafts(); holder.replaceChildren(
          el('div', { class: 'current-top' }, el('span', {}, isRound ? `Ronda ${n} de ${sg.planned}` : `Serie ${n}`), el('span', { class: 'muted' }, originText(draft, n))),
          setEditor({ ex, item: { fields }, draft, onChange: paint }),
          el('button', { class: 'btn confirm', id: 'btn-confirm', onclick: async () => {
            try {
              unlockAudio();
              const fresh = await get('sessions', session.id);
              if (fresh.rest) await endRest(session.id, { exact: false });
              await saveSet({ session, segId: sg.segId, exercise: ex, setNumber: n, entries: draftEntries(draft, ex), rir: draft.rir, note: draft.note, restPlannedSec: effRest });
              ui.drafts.delete(key); saveDrafts();
              ui.anchorItemId = item.id;
              // Avanza solo tras la última serie (o tras cada ronda en EMOM/circuitos).
              if (!m.free && (isRound || n >= sg.planned)) ui.focusItemId = null;
              if (ctx.settings.autoRest && (item.added || (block.type || 'sets') === 'sets') && restRange(effRest)) await startRest(session.id, { segId: sg.segId, setNumber: n, restSec: effRest });
              await rerender(true);
              requestAnimationFrame(() => document.querySelector('.current')?.scrollIntoView({ block: 'center', behavior: 'smooth' }));
            } catch (e) { toast(e.message || String(e), 'error'); }
          } }, fields.length ? '✓ Confirmar serie' : '✓ Marcar como hecho')); };
        paint();
        rows.push(holder);
      } else {
        const d = ui.drafts.get(`${sg.segId}#${n}`) || initialDraft(n);
        const vals = d.split ? `I ${summarizeValues(d.sides.L, ex, fields)} · D ${summarizeValues(d.sides.R, ex, fields)}` : summarizeValues(d.sides.both, ex, fields);
        rows.push(el('div', { class: 'set-row pending' }, el('span', { class: 'set-n' }, label), el('span', { class: 'set-val' }, vals), el('span', { class: 'tag' }, 'prevista')));
      }
    }
  }
  if (m.omitted && !readOnly) {
    rows.push(el('div', { class: 'omit-row' },
      el('div', {}, el('strong', {}, m.active.omittedCount ? (m.active.omittedCount === 1 ? '1 serie omitida' : `${m.active.omittedCount} series omitidas`) : 'Ejercicio omitido'),
        el('span', { class: 'muted' }, ` · ${OMIT_REASONS[m.omit.reason] || ''}${m.omit.note ? ` · ${m.omit.note}` : ''}`)),
      el('button', { class: 'btn small', id: 'btn-restore', onclick: async () => { await restoreItem(session.id, item); toast('Ejercicio recuperado'); rerender(true); } }, 'Recuperar')));
  }

  const lastSub = lastSubs.get(item.id);
  return el('section', { class: `${classes} focused`, dataset: { item: item.id } },
    head,
    m.sub ? el('div', { class: 'sub-line' },
      el('span', {}, el('span', { class: 'tag adj' }, 'Sustitución'), ` En lugar de ${origEx.name} · ${OMIT_REASONS[m.sub.reason] || ''}${m.sub.note ? ` · ${m.sub.note}` : ''}`),
      readOnly ? null : el('button', { class: 'link-btn', id: 'btn-undo-sub', onclick: () => undoSubFlow(session, item, ex, origEx, rerender) }, 'Deshacer')) : null,
    item.added ? el('p', { class: 'planned' }, el('span', { class: 'tag adj' }, item.added.phase === 'after' ? 'Añadido después' : 'Añadido'), ' No estaba en la rutina.')
      : el('p', { class: 'planned' }, el('span', { class: 'tag plan' }, 'Previsto hoy'), ' ', m.sub ? `${origEx.name}: ` : '', planText),
    adjText ? el('p', { class: 'planned' }, el('span', { class: 'tag adj' }, 'Ajustado'), ' ', adjText) : null,
    prevLine,
    lastSub && !readOnly && seg.pending != null ? el('div', { class: 'reuse' },
      el('span', {}, `La última vez lo sustituiste por ${exercises.get(lastSub.exerciseId)?.name || lastSub.exerciseId}`),
      el('button', { class: 'btn small', id: 'btn-reuse', onclick: () => {
        const subEx = exercises.get(lastSub.exerciseId);
        if (!subEx) { toast('Ese ejercicio ya no está en la biblioteca', 'error'); return; }
        reviewSubstitution(ctx, x, subEx, { reason: lastSub.reason, note: lastSub.note });
      } }, 'Usar de nuevo')) : null,
    item.notes && !m.sub ? el('p', { class: 'muted item-notes' }, item.notes) : null,
    el('div', { class: 'sets' }, rows),
    readOnly ? null : el('div', { class: 'card-actions' },
      el('button', { class: 'btn small', id: 'btn-adjust', onclick: () => adjustSheet(ctx, x, initialDraft) }, 'Ajustar'),
      m.omitted || m.free ? null : el('button', { class: 'link-btn add-set', onclick: async () => { await addSet(session.id, item); rerender(true); } }, '+ Añadir serie')));
}

async function editSavedSet(session, segId, ex, fields, n, group, rerender) {
  const draft = draftFromSaved(group, ex, { fields });
  const holder = el('div', {});
  const paint = () => holder.replaceChildren(setEditor({ ex, item: { fields }, draft, onChange: paint, compact: true }));
  paint();
  const r = await sheet({ title: `${ex.name} · serie ${n}`, content: holder, actions: [
    { label: 'Cancelar', kind: 'ghost', value: null },
    { label: 'Desconfirmar serie', kind: 'danger-outline', value: 'undo', id: 'btn-unconfirm' },
    { label: 'Guardar cambios', kind: 'primary', value: 'save', id: 'btn-save-set' }] });
  if (r === 'save') {
    await saveSet({ session, segId, exercise: ex, setNumber: n, entries: draftEntries(draft, ex), rir: draft.rir, note: draft.note });
    toast('Serie corregida');
  } else if (r === 'undo') {
    await unconfirmSet(session, segId, n);
    ui.drafts.set(`${segId}#${n}`, { ...draft, more: false }); saveDrafts();
    toast('Serie desconfirmada');
  } else return;
  await rerender(true);
}

// --- Ajustar ------------------------------------------------------------------------

function miniStepper(label, getV, setV, fmt, step, min, max, id) {
  const val = el('button', { class: 'step-val', id: id ? `${id}-val` : undefined }, el('span', { class: 'num' }), el('span', { class: 'unit' }, label));
  const paint = () => { const v = getV(); val.firstChild.textContent = fmt(v); val.classList.toggle('empty', v == null); };
  const row = el('div', { class: 'stepper-row' },
    el('button', { class: 'step-btn', id: id ? `${id}-minus` : undefined, onclick: (e) => { e.preventDefault(); setV(step(getV(), -1)); paint(); } }, '−'),
    val,
    el('button', { class: 'step-btn', id: id ? `${id}-plus` : undefined, onclick: (e) => { e.preventDefault(); setV(step(getV(), 1)); paint(); } }, '+'));
  paint();
  return row;
}

async function adjustSheet(ctx, x, draftFor) {
  const { session, models, infos, rerender } = ctx;
  const { item } = x;
  const m = models.get(item.id);
  const { seg, ex, fields } = infos.get(item.id);
  const doneOthers = m.doneTotal - seg.done.size;
  const st = { sets: m.T, scope: 'all', values: {}, touched: new Set(), rest: effectiveRest(session, item) };
  const why = reasonNote(ADJUST_REASONS, { id: 'adj-reason' });
  const restR = () => st.rest == null ? { min: null, max: null } : Array.isArray(st.rest) ? { min: st.rest[0], max: st.rest[1] } : { min: st.rest, max: null };
  const setRest = (min, max) => { st.rest = min == null ? null : (max != null && max > min ? [min, max] : min); st.restTouched = true; };
  const pendingNums = () => {
    if (st.sets == null) { let p = 1; while (seg.done.has(p)) p++; return [p]; }
    const p = Math.max(seg.done.size, st.sets - doneOthers); const out = []; for (let n = 1; n <= p; n++) if (!seg.done.has(n)) out.push(n); return out;
  };
  const setsStep = (v, d) => {
    const min = Math.max(1, m.doneTotal);
    if (item.added) {
      if (v == null) return d > 0 ? min : null;
      return v + d < min ? null : Math.min(50, v + d);
    }
    return Math.min(50, Math.max(min, v + d));
  };
  const loadValues = () => {
    // Se muestran los valores que realmente se usarían (los de la serie preparada).
    const n = st.scope === 'all' ? (pendingNums()[0] || 1) : st.scope;
    const d = ui.drafts.get(`${seg.segId}#${n}`) || draftFor?.(n);
    const side = d ? (d.sides.both || d.sides.L || {}) : {};
    const { target } = segmentTarget(session, item, seg, fields, n);
    st.values = {};
    for (const f of fields) {
      const t = side[f] ?? target[f];
      st.values[f] = t == null ? null : Array.isArray(t) ? t[0] : t;
    }
    st.touched = new Set();
  };
  loadValues();

  const holder = el('div', { class: 'adjust' });
  const paint = () => {
    const pend = pendingNums();
    if (st.scope !== 'all' && !pend.includes(st.scope)) { st.scope = 'all'; loadValues(); }
    holder.replaceChildren(
      el('p', { class: 'field-label' }, m.doneTotal ? `Series (${m.doneTotal === 1 ? 'la ya hecha se conserva' : `las ${m.doneTotal} ya hechas se conservan`})` : 'Series'),
      miniStepper('series', () => st.sets, v => { st.sets = v; }, v => v == null ? 'libre' : String(v), setsStep, 1, 50, 'adj-sets'),
      item.added ? el('p', { class: 'muted small-text' }, 'Sin número de series: registras las que hagas, sin objetivo.') : null,
      fields.length ? el('p', { class: 'field-label' }, 'Aplicar a') : null,
      fields.length ? el('div', { class: 'chips wrap' },
        el('button', { class: `chip ${st.scope === 'all' ? 'on' : ''}`, id: 'scope-all', onclick: (e) => { e.preventDefault(); st.scope = 'all'; loadValues(); paint(); } }, 'Todas las pendientes'),
        pend.map(n => el('button', { class: `chip ${st.scope === n ? 'on' : ''}`, dataset: { scope: n }, onclick: (e) => { e.preventDefault(); st.scope = n; loadValues(); paint(); } }, `Serie ${n}`))) : null,
      fields.length ? el('div', { class: 'steppers' }, fields.map(f => {
        const row = miniStepper(unitLabel(f, ex), () => st.values[f], v => { st.values[f] = v; st.touched.add(f); },
          v => fmtValue(f, v, ex), (v, d) => stepValue(f, v, d, ex), 0, 0, `adj-${f}`);
        row.querySelector('.step-val').addEventListener('click', async (e) => {
          e.preventDefault();
          const r = await askNumber(f, st.values[f], ex);
          if (r !== undefined) { st.values[f] = r; st.touched.add(f); paint(); }
        });
        return row;
      })) : null,
      el('p', { class: 'field-label' }, 'Descanso (mínimo y máximo)'),
      miniStepper('mín', () => restR().min, v => setRest(v, restR().max), v => v == null ? '—' : formatClock(v), (v, d) => v == null ? (d > 0 ? 60 : null) : (v + d * 15 <= 0 ? null : v + d * 15), 0, 0, 'adj-rest-min'),
      miniStepper('máx', () => restR().max, v => setRest(restR().min ?? v, v), v => v == null ? '—' : formatClock(v), (v, d) => v == null ? (d > 0 ? Math.max(60, (restR().min || 0) + 30) : null) : (v + d * 15 <= (restR().min || 0) ? null : v + d * 15), 0, 0, 'adj-rest-max'),
      why,
      el('p', { class: 'muted small-text' }, 'Los cambios solo afectan a esta sesión. La rutina no se modifica.'));
  };
  paint();

  const adjusted = isAdjusted(session, item) && !item.added;
  const canRemove = item.added && m.doneTotal === 0;
  const omitAction = m.omitted ? { label: 'Recuperar ejercicio', kind: 'danger-outline', value: 'restore', id: 'btn-adj-omit' }
    : canRemove ? { label: 'Quitar ejercicio añadido', kind: 'danger-outline', value: 'remove', id: 'btn-adj-remove' }
    : m.free ? null
    : { label: m.doneTotal ? 'Omitir series restantes…' : 'Omitir ejercicio…', kind: 'danger-outline', value: 'omit', id: 'btn-adj-omit' };
  const r = await sheet({ title: `Ajustar · ${ex.name}`, content: holder, actions: [
    { label: 'Cancelar', kind: 'ghost', value: null },
    adjusted ? { label: 'Recuperar lo previsto', kind: '', value: 'reset', id: 'btn-adj-reset' } : null,
    item.added ? null : { label: 'Sustituir…', kind: '', value: 'sub', id: 'btn-adj-sub' },
    omitAction,
    { label: 'Guardar ajustes', kind: 'primary', value: 'save', id: 'btn-adj-save' }].filter(Boolean) });

  if (r === 'save') {
    const values = Object.fromEntries([...st.touched].map(f => [f, st.values[f]]));
    await applyAdjust(session.id, item, seg.segId, { sets: st.sets, restSec: st.restTouched ? st.rest : undefined, values, scope: st.scope, ...why.getValue() });
    clearDrafts(seg.segId + '#');
    toast('Ajustes guardados'); rerender(true);
  } else if (r === 'remove') {
    await removeAddedExercise(session.id, item.id); clearDrafts(item.id); ui.focusItemId = null;
    toast('Ejercicio retirado'); rerender(true);
  } else if (r === 'reset') {
    await resetAdjust(session.id, item, why.getValue()); clearDrafts(item.id);
    toast('Valores previstos recuperados'); rerender(true);
  } else if (r === 'omit') omitFlow(ctx, x);
  else if (r === 'restore') { await restoreItem(session.id, item); toast('Ejercicio recuperado'); rerender(true); }
  else if (r === 'sub') substituteFlow(ctx, x);
}

// --- Omitir --------------------------------------------------------------------------

function reasonChips(st, onChange) {
  return el('div', { class: 'chips wrap reasons' }, Object.entries(OMIT_REASONS).map(([k, label]) =>
    el('button', { class: `chip ${st.reason === k ? 'on' : ''}`, dataset: { reason: k }, onclick: (e) => { e.preventDefault(); st.reason = st.reason === k ? null : k; onChange(); } }, label)));
}

async function omitFlow(ctx, x) {
  const { session, models, infos, rerender } = ctx;
  const { item } = x;
  const m = models.get(item.id);
  const { ex } = infos.get(item.id);
  const st = { reason: null };
  const note = el('textarea', { class: 'text-input note', rows: '2', placeholder: 'Nota (opcional)' });
  const holder = el('div', {});
  const paint = () => holder.replaceChildren(
    el('p', {}, m.doneTotal ? `Se ${m.doneTotal === 1 ? 'conserva la serie hecha' : `conservan las ${m.doneTotal} series hechas`} y se omiten las restantes.` : 'Se omite el ejercicio en esta sesión.'),
    el('p', { class: 'field-label' }, 'Motivo (opcional)'), reasonChips(st, paint), note);
  paint();
  const r = await sheet({ title: `Omitir · ${ex.name}`, content: holder, actions: [
    { label: 'Cancelar', kind: 'ghost', value: null },
    { label: 'Sustituir en su lugar', kind: '', value: 'sub', id: 'btn-omit-sub' },
    { label: 'Omitir', kind: 'primary', value: 'omit', id: 'btn-omit-confirm' }] });
  if (r === 'sub') return substituteFlow(ctx, x);
  if (r !== 'omit') return;
  await omitItem(session.id, item, { reason: st.reason, note: note.value.trim() });
  if (st.reason === 'pain') await offerDiscomfort(session, item, ex);
  toast('Ejercicio omitido'); rerender(true);
}

async function offerDiscomfort(session, item, ex) {
  const t = el('textarea', { class: 'text-input note', rows: '2', placeholder: 'Zona y descripción' });
  const r = await sheet({ title: '¿Quieres apuntar la molestia?', content: el('div', {},
    el('p', { class: 'muted' }, 'Es opcional. Quedará en tu registro de molestias junto a esta sesión.'), t,
    el('p', { class: 'muted small-text' }, 'Si una molestia persiste, empeora o te impide apoyar con normalidad, consulta con un profesional.')),
    actions: [{ label: 'No, gracias', kind: 'ghost', value: false }, { label: 'Guardar', kind: 'primary', value: true, id: 'btn-pain-save' }] });
  if (r && t.value.trim()) await addWellnessNote(session, t.value.trim(), { itemId: item.id, exerciseId: ex.id, context: 'omit' });
}

// --- Sustituir -------------------------------------------------------------------------

// Buscador de la biblioteca con opción de crear un ejercicio nuevo. Devuelve el ejercicio o null.
export async function pickExercise(exercises, { title, excludeId = null, preferCategory = null, template = null } = {}) {
  const search = el('input', { class: 'text-input', type: 'search', placeholder: 'Buscar ejercicio', id: 'sub-search', autocomplete: 'off' });
  const list = el('div', { class: 'ex-list' });
  let picked = null;
  const all = [...exercises.values()].filter(e => e.id !== excludeId);
  const norm = t => String(t).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  const paintList = () => {
    const q = norm(search.value.trim());
    const items = all.filter(e => !q || norm(e.name).includes(q) || norm(e.nameEn || '').includes(q))
      .sort((a, b) => (b.category === preferCategory) - (a.category === preferCategory) || a.name.localeCompare(b.name, 'es'));
    list.replaceChildren(...items.slice(0, 40).map(e => el('button', { class: 'ex-row', dataset: { ex: e.id }, onclick: (ev) => { ev.preventDefault(); picked = e; document.querySelector('dialog.sheet #btn-sub-pick')?.click(); } },
      el('span', {}, e.name), el('small', { class: 'muted' }, `${CATEGORIES[e.category] || ''} · ${EQUIPMENT[e.equipment]?.label || ''}`))));
    if (!items.length) list.replaceChildren(el('p', { class: 'muted' }, 'Ningún ejercicio coincide.'));
  };
  search.addEventListener('input', paintList);
  paintList();
  const r = await sheet({ title, content: el('div', {}, search, list), actions: [
    { label: 'Cancelar', kind: 'ghost', value: null },
    { label: 'Crear ejercicio nuevo', kind: '', value: 'new', id: 'btn-sub-new' },
    { label: 'Elegir', kind: 'primary hidden', id: 'btn-sub-pick', onClick: () => picked ? 'pick' : false }] });
  if (r === 'pick' && picked) return picked;
  if (r === 'new') {
    const created = await createExerciseFlow(search.value.trim(), template);
    if (created) { exercises.set(created.id, created); return created; }
  }
  return null;
}

async function substituteFlow(ctx, x) {
  const { exercises, infos } = ctx;
  const { item } = x;
  const { ex: current } = infos.get(item.id);
  const original = exercises.get(item.exerciseId) || current;
  const picked = await pickExercise(exercises, { title: `Sustituir ${current.name}`, excludeId: current.id, preferCategory: original.category, template: original });
  if (picked) return reviewSubstitution(ctx, x, picked, {});
}

// --- Añadir un ejercicio durante la sesión --------------------------------------------
// Todo opcional: bloque, series (sin número = modo libre), objetivo, descanso, motivo y nota.

async function addExerciseFlow(ctx) {
  const { session, exercises, rerender } = ctx;
  const ex = await pickExercise(exercises, { title: 'Añadir ejercicio' });
  if (!ex) return;
  const fields = ex.fields || [];
  const st = { block: null, sets: null, values: {}, rest: null };
  const restR = () => st.rest == null ? { min: null, max: null } : Array.isArray(st.rest) ? { min: st.rest[0], max: st.rest[1] } : { min: st.rest, max: null };
  const setRest = (min, max) => { st.rest = min == null ? null : (max != null && max > min ? [min, max] : min); };
  const why = reasonNote(ADJUST_REASONS, { id: 'addex-reason' });
  const blocks = session.plan?.blocks || [];
  const holder = el('div', { class: 'adjust' });
  const paint = () => holder.replaceChildren(
    el('p', { class: 'field-label' }, 'Bloque (opcional)'),
    el('div', { class: 'chips wrap', id: 'addex-blocks' }, blocks.map(b => el('button', { class: `chip ${st.block === b.id ? 'on' : ''}`, dataset: { block: b.id },
      onclick: (e) => { e.preventDefault(); st.block = st.block === b.id ? null : b.id; paint(); } }, b.name))),
    el('p', { class: 'muted small-text' }, st.block ? 'Aparecerá al final de ese bloque, marcado como añadido.' : 'Sin bloque: aparecerá en «Añadidos durante la sesión».'),
    el('p', { class: 'field-label' }, 'Series (opcional)'),
    miniStepper('series', () => st.sets, v => { st.sets = v; }, v => v == null ? 'libre' : String(v), (v, d) => v == null ? (d > 0 ? 1 : null) : (v + d < 1 ? null : Math.min(50, v + d)), 1, 50, 'addex-sets'),
    fields.length ? el('p', { class: 'field-label' }, 'Objetivo por serie (opcional)') : null,
    fields.length ? el('div', { class: 'steppers' }, fields.map(f => {
      const row = miniStepper(unitLabel(f, ex), () => st.values[f] ?? null, v => { st.values[f] = v; }, v => fmtValue(f, v, ex), (v, d) => stepValue(f, v, d, ex), 0, 0, `addex-${f}`);
      row.querySelector('.step-val').addEventListener('click', async (e) => { e.preventDefault(); const r = await askNumber(f, st.values[f] ?? null, ex); if (r !== undefined) { st.values[f] = r; paint(); } });
      return row;
    })) : null,
    el('p', { class: 'field-label' }, 'Descanso (opcional, mínimo y máximo)'),
    miniStepper('mín', () => restR().min, v => setRest(v, restR().max), v => v == null ? '—' : formatClock(v), (v, d) => v == null ? (d > 0 ? 60 : null) : (v + d * 15 <= 0 ? null : v + d * 15), 0, 0, 'addex-rest-min'),
    miniStepper('máx', () => restR().max, v => setRest(restR().min ?? v, v), v => v == null ? '—' : formatClock(v), (v, d) => v == null ? (d > 0 ? Math.max(60, (restR().min || 0) + 30) : null) : (v + d * 15 <= (restR().min || 0) ? null : v + d * 15), 0, 0, 'addex-rest-max'),
    why,
    el('p', { class: 'muted small-text' }, 'Solo afecta a esta sesión: la rutina no cambia. Puedes cambiarlo después con «Ajustar».'));
  paint();
  const r = await sheet({ title: `Añadir ${ex.name}`, content: holder, actions: [
    { label: 'Cancelar', kind: 'ghost', value: null },
    { label: 'Añadir', kind: 'primary', value: 'ok', id: 'btn-addex-confirm' }] });
  if (r !== 'ok') return;
  const id = await addExerciseToSession(session.id, { exerciseId: ex.id, blockId: st.block, phase: 'session', sets: st.sets, values: st.values, restSec: st.rest, ...why.getValue() });
  ui.focusItemId = id; ui.anchorItemId = id;
  toast(`${ex.name} añadido`); await rerender(true);
  requestAnimationFrame(() => document.querySelector('.current')?.scrollIntoView({ block: 'center' }));
}

const MEASURES = [
  { key: 'load,reps', label: 'Peso y repeticiones' },
  { key: 'reps', label: 'Repeticiones' },
  { key: 'time', label: 'Tiempo' },
  { key: 'load,time', label: 'Peso y tiempo' },
  { key: 'distance', label: 'Distancia' },
  { key: 'load,distance', label: 'Peso y distancia' },
  { key: 'time,distance', label: 'Tiempo y distancia (cardio)' },
  { key: '', label: 'Solo marcar como hecho' },
];

async function createExerciseFlow(initialName, original) {
  const name = el('input', { class: 'text-input', id: 'new-ex-name', placeholder: 'Nombre del ejercicio', value: initialName || '' });
  const measure = el('select', { class: 'text-input', id: 'new-ex-measure' }, MEASURES.map(mm => el('option', { value: mm.key }, mm.label)));
  measure.value = (original?.fields || ['load', 'reps']).join(',');
  if (![...measure.options].some(o => o.value === measure.value)) measure.value = 'load,reps';
  const equip = el('select', { class: 'text-input', id: 'new-ex-equip' }, Object.entries(EQUIPMENT).map(([k, v]) => el('option', { value: k }, v.label)));
  equip.value = original?.equipment || 'other';
  const loadType = el('select', { class: 'text-input', id: 'new-ex-loadtype' }, Object.entries(LOAD_TYPES).filter(([k]) => k !== 'bodyweight').map(([k, v]) => el('option', { value: k }, v)));
  const uni = el('input', { type: 'checkbox', id: 'new-ex-uni' }); uni.checked = !!original?.unilateral;
  const r = await sheet({ title: 'Nuevo ejercicio', content: el('div', { class: 'form' },
    el('label', { class: 'field' }, 'Nombre', name),
    el('label', { class: 'field' }, 'Cómo se mide', measure),
    el('label', { class: 'field' }, 'Material', equip),
    el('label', { class: 'field' }, 'Qué indica el peso', loadType),
    el('label', { class: 'check' }, uni, ' Unilateral (por lados)'),
    el('p', { class: 'muted small-text' }, 'Se guardará en tu biblioteca para reutilizarlo.')),
    actions: [{ label: 'Cancelar', kind: 'ghost', value: null }, { label: 'Crear', kind: 'primary', id: 'btn-new-ex-save', onClick: () => {
      if (!name.value.trim()) { toast('Escribe un nombre', 'error'); return false; } return 'ok'; } }] });
  if (r !== 'ok') return null;
  const fields = measure.value ? measure.value.split(',') : [];
  const ex = await createExercise({ name: name.value, fields, unilateral: uni.checked, equipment: equip.value, loadType: loadType.value, category: original?.category });
  toast('Ejercicio añadido a la biblioteca');
  return ex;
}

async function reviewSubstitution(ctx, x, subEx, { reason = null, note = null }) {
  const { session, models, rerender } = ctx;
  const { item } = x;
  const m = models.get(item.id);
  const fields = subEx.fields || [];
  const remainingDefault = Math.max(1, m.T - m.doneTotal);
  const base = {};
  for (const [k, v] of Object.entries(item.target || {})) if (k !== 'load' && fields.includes(k)) base[k] = Array.isArray(v) ? v[0] : v;
  const st = { remaining: remainingDefault, values: { ...base }, touched: new Set(), reason, rest: effectiveRest(session, item) };
  const noteEl = el('textarea', { class: 'text-input note', rows: '2', placeholder: 'Nota (opcional)' }, note || '');
  const holder = el('div', {});
  const paint = () => holder.replaceChildren(
    el('p', {}, m.doneTotal ? `${m.doneTotal === 1 ? 'La serie hecha se conserva' : `Las ${m.doneTotal} series hechas se conservan`}. ${subEx.name} sustituye a las restantes.` : `${subEx.name} sustituye al ejercicio en esta sesión.`),
    el('p', { class: 'muted small-text' }, 'La carga no se hereda: se usará el historial de este ejercicio si existe.'),
    el('p', { class: 'field-label' }, 'Series con el sustituto'),
    miniStepper('series', () => st.remaining, v => { st.remaining = v; }, v => String(v), (v, d) => Math.min(50, Math.max(1, v + d)), 1, 50, 'sub-sets'),
    fields.filter(f => f !== 'load').length ? el('p', { class: 'field-label' }, 'Previsto para el sustituto') : null,
    fields.filter(f => f !== 'load').length ? el('div', { class: 'steppers' }, fields.filter(f => f !== 'load').map(f => {
      const row = miniStepper(unitLabel(f, subEx), () => st.values[f] ?? null, v => { st.values[f] = v; st.touched.add(f); }, v => fmtValue(f, v, subEx), (v, d) => stepValue(f, v, d, subEx), 0, 0, `sub-${f}`);
      row.querySelector('.step-val').addEventListener('click', async (e) => { e.preventDefault(); const r = await askNumber(f, st.values[f] ?? null, subEx); if (r !== undefined) { st.values[f] = r; st.touched.add(f); paint(); } });
      return row;
    })) : null,
    el('p', { class: 'field-label' }, 'Motivo (opcional)'), reasonChips(st, paint), noteEl);
  paint();
  const r = await sheet({ title: `Sustituir por ${subEx.name}`, content: holder, actions: [
    { label: 'Cancelar', kind: 'ghost', value: null },
    { label: 'Sustituir', kind: 'primary', value: 'ok', id: 'btn-sub-confirm' }] });
  if (r !== 'ok') return;
  // Previsto heredado y compatible (sin carga), con los cambios que hayas hecho aquí.
  const values = Object.fromEntries([...st.touched].map(f => [f, st.values[f]]));
  await substituteItem(session.id, item, { exerciseId: subEx.id, reason: st.reason, note: noteEl.value.trim(), sets: m.doneTotal + st.remaining, values });
  clearDrafts(item.id);
  ui.focusItemId = item.id; ui.anchorItemId = item.id;
  toast(`Sustituido por ${subEx.name}`); rerender(true);
}

async function undoSubFlow(session, item, subEx, origEx, rerender) {
  const ok = await confirmSheet('Deshacer sustitución', `Volverá ${origEx.name} para las series pendientes. Las series hechas con ${subEx.name} se conservan.`, 'Deshacer');
  if (!ok) return;
  await undoSubstitution(session.id, item);
  clearDrafts(item.id);
  toast('Sustitución deshecha'); rerender(true);
}

// --- Terminar ----------------------------------------------------------------------------

async function finishFlow(sessionId, done, total) {
  const session = await get('sessions', sessionId);
  let rpe = null;
  const picker = rpePicker(null, v => { rpe = v; }, 'finish-rpe');
  const notes = el('textarea', { class: 'text-input note', rows: '2', placeholder: 'Sensaciones, cambios…' });
  const disc = el('textarea', { class: 'text-input note', rows: '2', placeholder: 'Zona y descripción' });
  const content = el('div', {},
    el('p', {}, `${done} de ${total} series registradas.`),
    el('p', { class: 'field-label' }, 'Esfuerzo global de la sesión (RPE, opcional)'),
    picker,
    el('p', { class: 'muted small-text' }, 'Si prefieres valorarlo más tarde, puedes añadirlo desde el historial.'),
    el('label', { class: 'field' }, 'Notas (opcional)', notes),
    el('label', { class: 'field' }, '¿Alguna molestia? (opcional)', disc),
    el('p', { class: 'muted small-text' }, 'Si una molestia persiste, empeora o te impide apoyar con normalidad, consulta con un profesional.'));
  const r = await sheet({ title: 'Terminar sesión', content, actions: [
    { label: 'Seguir entrenando', kind: 'ghost', value: null },
    { label: 'Descartar sesión', kind: 'danger-outline', value: 'discard', id: 'btn-discard' },
    { label: 'Guardar y terminar', kind: 'primary', value: 'finish', id: 'btn-finish-confirm' }] });
  if (r === 'finish') {
    await finishSession(session, { rpe, notes: notes.value.trim() || null });
    if (disc.value.trim()) await addWellnessNote(session, disc.value.trim());
    clearStoredDrafts(); ui.drafts = new Map(); leaveSessionView(); toast('Sesión guardada'); location.hash = '#/inicio';
  } else if (r === 'discard') {
    const ok = await confirmSheet('Descartar sesión', 'La sesión dejará de aparecer, pero no se borra: seguirá en tus copias de seguridad.', 'Descartar', 'danger');
    if (!ok) return;
    await discardSession(session); clearStoredDrafts(); ui.drafts = new Map(); leaveSessionView(); toast('Sesión descartada'); location.hash = '#/entrenar';
  }
}

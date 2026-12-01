// Pantallas de entrenamiento: lista de rutinas, importación y sesión en curso.

import { get, getAll, getMeta } from './db.js';
import { el, toast, sheet, confirmSheet, formatDate } from './ui.js';
import { createSnapshot } from './backup.js';
import {
  FIELD_DEFS, BLOCK_TYPES, validateTemplateFile, previewTemplateImport, applyTemplateImport,
  formatTarget, formatNum, formatTime, loadConfig,
} from './templates.js';
import {
  activeSession, startFromTemplate, setsOf, saveSet, unconfirmSet, previousFor, contextKey,
  finishSession, discardSession, updateSession, addWellnessNote, plannedSets,
} from './session.js';

const ui = { focusItemId: null, anchorItemId: null, drafts: new Map(), timer: null, sessionId: null };
const ROUND_BLOCKS = new Set(['emom', 'circuit', 'intervals']);

export function leaveSessionView() {
  clearInterval(ui.timer); ui.timer = null;
}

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
      el('button', { class: 'btn primary', dataset: { tpl: t.id }, onclick: () => start(t, active) }, 'Empezar')));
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

function fieldsFor(item, ex) { return item.fields || ex.fields || []; }

function unitLabel(field, ex) {
  if (field === 'load') return ex.loadType === 'perHand' ? 'kg/mano' : ex.loadType === 'added' ? 'kg añadidos' : 'kg';
  return FIELD_DEFS[field].label;
}

function fmtValue(field, v, ex) {
  if (v == null) return '—';
  if (field === 'time') return formatTime(v);
  if (field === 'load' && ex.loadType === 'added') return (v > 0 ? '+' : v < 0 ? '−' : '') + formatNum(Math.abs(v));
  return formatNum(v);
}

function summarizeValues(values, ex, fields) {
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

function summarizeSetGroup(group, ex, fields) {
  if (group.length === 1 && (group[0].side === 'both' || group[0].side == null)) return summarizeValues(group[0].values, ex, fields) + (group[0].side === 'both' ? ' (c/lado)' : '');
  return group.map(s => `${s.side === 'L' ? 'I' : 'D'} ${summarizeValues(s.values, ex, fields)}`).join(' · ');
}

function plannedText(item, ex) {
  const fields = fieldsFor(item, ex);
  const t = item.target || {};
  const parts = [];
  const main = fields.filter(f => t[f] != null).map(f => {
    const v = formatTarget(t[f], f);
    if (f === 'reps') return `${v} reps`;
    if (f === 'time') return v;
    if (f === 'load') return `${v} ${unitLabel(f, ex)}`;
    return `${v} ${FIELD_DEFS[f].label}`;
  });
  parts.push(`${item.sets} × ${main.join(' · ') || (fields.length ? '—' : 'hecho')}${ex.unilateral ? ' por lado' : ''}`);
  if (t.rir != null) parts.push(`RIR ${formatTarget(t.rir)}`);
  if (t.rpe != null && !fields.includes('rpe')) parts.push(`RPE ${formatTarget(t.rpe)}`);
  if (item.restSec != null) parts.push(`descanso ${Array.isArray(item.restSec) ? `${formatTime(item.restSec[0])}–${formatTime(item.restSec[1])}` : formatTime(item.restSec)}`);
  return parts.join(' · ');
}

function blockText(b) {
  const p = [BLOCK_TYPES[b.type] || b.type];
  if (b.rounds) p.push(`${b.rounds} rondas`);
  if (b.type === 'emom' && b.intervalSec) p.push(`cada ${formatTime(b.intervalSec)}`);
  if (b.workSec) p.push(`${formatTime(b.workSec)} trabajo`);
  if (b.restSec) p.push(`${formatTime(b.restSec)} recuperación`);
  if (b.durationMin) p.push(`${formatNum(b.durationMin)} min`);
  return p.join(' · ');
}

function groupBySet(sets) {
  const m = new Map();
  for (const s of sets) { if (!m.has(s.setNumber)) m.set(s.setNumber, []); m.get(s.setNumber).push(s); }
  return m;
}

// Valores con los que se rellena una serie: lo hecho la última vez en esa serie;
// si no hay, lo previsto; si no hay, vacío.
function prefill(item, ex, n, prev) {
  const fields = fieldsFor(item, ex);
  const prevGroups = prev ? groupBySet(prev.sets) : new Map();
  const prevNums = [...prevGroups.keys()].sort((a, b) => a - b);
  const g = prevGroups.get(n) || (prevNums.length ? prevGroups.get(prevNums[prevNums.length - 1]) : null);
  const fromTarget = () => Object.fromEntries(fields.map(f => {
    const t = item.target?.[f];
    return [f, t == null ? null : Array.isArray(t) ? t[0] : t];
  }));
  // Lo previsto manda en lo que el plan fija (reps, tiempo, distancia…): se conserva
  // lo de la última vez solo si está dentro de lo previsto. La carga no se prescribe:
  // siempre sale de la última vez (o de lo indicado en la plantilla si no hay historial).
  const pick = v => Object.fromEntries(fields.map(f => {
    const pv = v?.[f] ?? null;
    const t = item.target?.[f];
    if (f === 'load' || t == null) return [f, pv ?? (t == null ? null : Array.isArray(t) ? t[0] : t)];
    const inside = pv != null && (Array.isArray(t) ? pv >= t[0] && pv <= t[1] : pv === t);
    return [f, inside ? pv : Array.isArray(t) ? t[0] : t];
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
function setEditor({ ex, item, draft, onChange, compact = false }) {
  const fields = fieldsFor(item, ex);
  const stepper = (sideKey, f) => {
    const v = draft.sides[sideKey][f];
    return el('div', { class: 'stepper' },
      el('div', { class: 'stepper-row' },
        el('button', { class: 'step-btn', 'aria-label': `Menos ${unitLabel(f, ex)}`, onclick: () => { draft.sides[sideKey][f] = stepValue(f, v, -1, ex); onChange(); } }, '−'),
        el('button', { class: `step-val ${v == null ? 'empty' : ''}`, 'aria-label': `Escribir ${unitLabel(f, ex)}`, onclick: async () => {
          const r = await askNumber(f, v, ex); if (r !== undefined) { draft.sides[sideKey][f] = r; onChange(); } } },
          el('span', { class: 'num' }, fmtValue(f, v, ex)), el('span', { class: 'unit' }, f === 'time' ? '' : unitLabel(f, ex))),
        el('button', { class: 'step-btn', 'aria-label': `Más ${unitLabel(f, ex)}`, onclick: () => { draft.sides[sideKey][f] = stepValue(f, v, 1, ex); onChange(); } }, '+')),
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

function draftEntries(draft, ex) {
  if (draft.split) return [{ side: 'L', values: { ...draft.sides.L } }, { side: 'R', values: { ...draft.sides.R } }];
  return [{ side: ex.unilateral ? 'both' : null, values: { ...draft.sides.both } }];
}

function draftFromSaved(group, ex, item) {
  const fields = [...fieldsFor(item, ex), ...(ex.optionalFields || [])];
  const pick = v => Object.fromEntries(fields.map(f => [f, v?.[f] ?? null]));
  const split = group.some(s => s.side === 'L' || s.side === 'R');
  const sides = split ? { L: pick(group.find(s => s.side === 'L')?.values), R: pick(group.find(s => s.side === 'R')?.values) } : { both: pick(group[0].values) };
  return { split, sides, rir: group[0].rir ?? null, note: group[0].note ?? null, more: group[0].rir != null || !!group[0].note };
}

export async function renderSesion(id, rerender) {
  const session = await get('sessions', id);
  if (!session) return el('section', { class: 'card' }, el('h2', {}, 'Sesión no encontrada'), el('a', { class: 'btn', href: '#/entrenar' }, 'Volver'));
  if (ui.sessionId !== id) { ui.sessionId = id; ui.focusItemId = null; ui.anchorItemId = null; ui.drafts.clear(); }
  const exercises = new Map((await getAll('exercises')).map(e => [e.id, e]));
  const sets = await setsOf(id);
  const items = (session.plan?.blocks || []).flatMap(b => b.items.map(it => ({ block: b, item: it })));
    const prevs = new Map(await Promise.all(items.map(async x => {
    const ex = exercises.get(x.item.exerciseId);
    return [x.item.id, await previousFor(x.item.exerciseId, id, {
      templateId: session.templateId, itemId: x.item.id,
      context: contextKey(x.block, x.item, ex), exerciseFields: ex?.fields || [] })];
  })));
  const byItem = new Map(items.map(x => [x.item.id, groupBySet(sets.filter(s => s.itemId === x.item.id))]));
  const pendingOf = x => { const g = byItem.get(x.item.id); for (let n = 1; n <= plannedSets(session, x.item); n++) if (!g.has(n)) return n; return null; };

  const readOnly = session.status !== 'in_progress';
  // En EMOM, circuitos e intervalos se avanza por rondas: estación 1, 2, 3… de la
  // ronda 1, después la ronda 2. En bloques de series, ejercicio a ejercicio.
  const nextIn = (cands) => {
    const pend = cands.filter(x => pendingOf(x) != null);
    if (!pend.length) return null;
    if (ROUND_BLOCKS.has(pend[0].block.type)) {
      const sameBlock = pend.filter(x => x.block.id === pend[0].block.id);
      const minRound = Math.min(...sameBlock.map(pendingOf));
      return sameBlock.find(x => pendingOf(x) === minRound);
    }
    return pend[0];
  };
  // Se sigue desde el último ejercicio tocado o confirmado (ui.anchorItemId), sin volver
  // atrás a lo que se haya saltado; solo si no queda nada por delante se vuelve al principio.
  const required = x => !x.item.optional && !x.block.optional;
  let focus = items.find(x => x.item.id === ui.focusItemId && pendingOf(x) != null);
  if (!focus && !readOnly) {
    const start = Math.max(0, items.findIndex(x => x.item.id === ui.anchorItemId));
    const anchor = ui.anchorItemId ? items[start] : null;
    if (anchor && ROUND_BLOCKS.has(anchor.block.type)) focus = nextIn(items.filter(x => x.block.id === anchor.block.id));
    const after = items.slice(start);
    focus = focus || nextIn(after.filter(required)) || nextIn(after) || nextIn(items.filter(required)) || nextIn(items);
  }
  if (focus) ui.focusItemId = focus.item.id;

  const totalPlanned = items.reduce((a, x) => a + plannedSets(session, x.item), 0);
  const done = items.reduce((a, x) => a + byItem.get(x.item.id).size, 0);

  const sinceEl = el('span', { class: 'since', id: 'since' });
  const updateSince = () => {
    if (!session.lastSetAt) { sinceEl.textContent = 'Sin series aún'; return; }
    const s = Math.max(0, Math.floor((Date.now() - new Date(session.lastSetAt).getTime()) / 1000));
    sinceEl.textContent = `Última serie hace ${formatTime(s).replace(' s', ' s')}`;
  };
  updateSince();
  leaveSessionView();
  if (!readOnly) ui.timer = setInterval(updateSince, 1000);

  const header = el('div', { class: 'session-bar' },
    el('div', { class: 'session-bar-main' },
      el('strong', {}, session.templateName || 'Sesión libre'),
      el('span', { class: 'muted' }, `${done}/${totalPlanned} series`), readOnly ? null : sinceEl),
    readOnly ? el('span', { class: 'pill ok' }, session.status === 'complete' ? 'Terminada' : 'Descartada')
      : el('button', { class: 'btn small', id: 'btn-finish', onclick: () => finishFlow(session, done, totalPlanned) }, 'Terminar'));

  const cards = [];
  for (const b of session.plan?.blocks || []) {
    cards.push(el('div', { class: 'block-head' },
      el('h2', {}, b.name), el('span', { class: 'badge' }, blockText(b)), b.optional ? el('span', { class: 'badge opt' }, 'Opcional') : null,
      b.notes ? el('p', { class: 'muted block-notes' }, b.notes) : null));
    for (const it of b.items) {
      const ex = exercises.get(it.exerciseId) || { id: it.exerciseId, name: it.exerciseId, fields: it.fields || ['reps'] };
      const x = { block: b, item: it };
      cards.push(itemCard({ session, x, ex, groups: byItem.get(it.id), prev: prevs.get(it.id), focused: focus && focus.item.id === it.id, pending: pendingOf(x), readOnly, rerender }));
    }
  }
  return el('div', { class: 'session' }, header, el('div', { class: 'stack' }, cards));
}

function itemCard({ session, x, ex, groups, prev, focused, pending, readOnly, rerender }) {
  const { item } = x;
  const fields = fieldsFor(item, ex);
  const total = plannedSets(session, item);
  const doneN = groups.size;
  const complete = pending == null;

  const head = el('button', { class: 'item-head', onclick: () => { if (readOnly) return; ui.focusItemId = item.id; ui.anchorItemId = item.id; rerender(true); } },
    el('div', {},
      el('span', { class: 'item-name' }, ex.name),
      el('span', { class: 'item-sub' }, `${doneN}/${total} series${item.optional ? ' · opcional' : ''}`)),
    complete ? el('span', { class: 'done-mark', 'aria-label': 'Completado' }, '✓') : null);

  if (!focused) return el('section', { class: `card item ${complete ? 'complete' : ''}`, dataset: { item: item.id } }, head);

  const prevGroups = prev ? groupBySet(prev.sets) : new Map();
  const prevLine = prev ? el('p', { class: 'prev-line' }, el('span', { class: 'tag prev' }, `Última vez · ${formatDate(prev.session.startedAt, false)}${prev.kind === 'sameContext' ? ` · ${prev.session.templateName || 'otra sesión'}` : ''}`), ' ',
    [...prevGroups.values()].map(g => summarizeSetGroup(g, ex, fields)).join(' · ')) : el('p', { class: 'prev-line muted' }, 'Sin referencias anteriores en este contexto.');

  // Prioridad del relleno: esa misma serie la última vez > la última serie hecha hoy >
  // la última serie de la vez anterior > lo previsto.
  const initialDraft = (n) => {
    if (prevGroups.get(n)) return { ...prefill(item, ex, n, prev), origin: 'prev' };
    const doneNums = [...groups.keys()].filter(k => k < n).sort((a, b) => a - b);
    if (doneNums.length) { const d = draftFromSaved(groups.get(doneNums[doneNums.length - 1]), ex, item); return { split: d.split, sides: d.sides, origin: 'same', from: doneNums[doneNums.length - 1] }; }
    return { ...prefill(item, ex, n, prev), origin: prev ? 'prevLast' : 'plan' };
  };
  const originText = (d, n) => {
    if (d.origin === 'prev') return `Última vez: ${summarizeSetGroup(prevGroups.get(n), ex, fields)}`;
    if (d.origin === 'same') return `Igual que la serie ${d.from}`;
    if (d.origin === 'prevLast') return 'Según la última vez';
    const vals = Object.values(d.sides).flatMap(v => Object.values(v));
    return vals.length && vals.every(v => v == null) ? 'Toca un número para escribirlo' : 'Valores previstos';
  };

  const rows = [];
  for (let n = 1; n <= total; n++) {
    const g = groups.get(n);
    if (g) {
      rows.push(el('button', { class: 'set-row done', dataset: { set: n }, onclick: () => !readOnly && editSavedSet(session, item, ex, n, g, rerender) },
        el('span', { class: 'set-n' }, n), el('span', { class: 'set-val' }, summarizeSetGroup(g, ex, fields)),
        el('span', { class: 'tag ok' }, '✓ hecha')));
    } else if (n === pending && !readOnly) {
      const key = `${item.id}#${n}`;
      if (!ui.drafts.has(key)) ui.drafts.set(key, { ...initialDraft(n), rir: null, note: null, more: false });
      const draft = ui.drafts.get(key);
      const holder = el('div', { class: 'current' });
      const paint = () => holder.replaceChildren(
        el('div', { class: 'current-top' }, el('span', {}, ROUND_BLOCKS.has(x.block.type) ? `Ronda ${n} de ${total}` : `Serie ${n}`), el('span', { class: 'muted' }, originText(draft, n))),
        setEditor({ ex, item, draft, onChange: paint }),
        el('button', { class: 'btn confirm', id: 'btn-confirm', onclick: async () => {
          try {
            await saveSet({ session, item, exercise: ex, setNumber: n, entries: draftEntries(draft, ex), rir: draft.rir, note: draft.note });
            ui.drafts.delete(key);
            ui.anchorItemId = item.id;
            if (ROUND_BLOCKS.has(x.block.type)) ui.focusItemId = null;
            await rerender(true);
            requestAnimationFrame(() => document.querySelector('.current')?.scrollIntoView({ block: 'center', behavior: 'smooth' }));
          } catch (e) { toast(e.message || String(e), 'error'); }
        } }, fields.length ? '✓ Confirmar serie' : '✓ Marcar como hecho'));
      paint();
      rows.push(holder);
    } else {
      const d = ui.drafts.get(`${item.id}#${n}`) || initialDraft(n);
      const vals = d.split ? `I ${summarizeValues(d.sides.L, ex, fields)} · D ${summarizeValues(d.sides.R, ex, fields)}` : summarizeValues(d.sides.both, ex, fields);
      rows.push(el('div', { class: 'set-row pending' }, el('span', { class: 'set-n' }, n), el('span', { class: 'set-val' }, vals), el('span', { class: 'tag' }, 'prevista')));
    }
  }

  return el('section', { class: 'card item focused', dataset: { item: item.id } },
    head,
    el('p', { class: 'planned' }, el('span', { class: 'tag plan' }, 'Previsto hoy'), ' ', plannedText(item, ex)),
    prevLine,
    item.notes ? el('p', { class: 'muted item-notes' }, item.notes) : null,
    el('div', { class: 'sets' }, rows),
    readOnly ? null : el('button', { class: 'link-btn add-set', onclick: async () => {
      const extra = { ...(session.extraSets || {}) }; extra[item.id] = (extra[item.id] || 0) + 1;
      await updateSession(session, { extraSets: extra }); await rerender(true);
    } }, '+ Añadir serie'));
}

async function editSavedSet(session, item, ex, n, group, rerender) {
  const draft = draftFromSaved(group, ex, item);
  const holder = el('div', {});
  const paint = () => holder.replaceChildren(setEditor({ ex, item, draft, onChange: paint, compact: true }));
  paint();
  const r = await sheet({ title: `${ex.name} · serie ${n}`, content: holder, actions: [
    { label: 'Cancelar', kind: 'ghost', value: null },
    { label: 'Desconfirmar serie', kind: 'danger-outline', value: 'undo', id: 'btn-unconfirm' },
    { label: 'Guardar cambios', kind: 'primary', value: 'save', id: 'btn-save-set' }] });
  if (r === 'save') {
    await saveSet({ session, item, exercise: ex, setNumber: n, entries: draftEntries(draft, ex), rir: draft.rir, note: draft.note });
    toast('Serie corregida');
  } else if (r === 'undo') {
    await unconfirmSet(session, item, n);
    ui.focusItemId = item.id;
    ui.drafts.set(`${item.id}#${n}`, { ...draft, more: false });
    toast('Serie desconfirmada');
  } else return;
  await rerender(true);
}

async function finishFlow(session, done, total) {
  let rpe = null;
  const rpeNum = el('span', { class: 'num' }, '—');
  const rpeVal = el('button', { class: 'step-val empty', onclick: (e) => { e.preventDefault(); rpe = null; paint(); } }, rpeNum);
  const paint = () => { rpeNum.textContent = rpe == null ? '—' : formatNum(rpe); rpeVal.classList.toggle('empty', rpe == null); };
  const notes = el('textarea', { class: 'text-input note', rows: '2', placeholder: 'Sensaciones, cambios…' });
  const disc = el('textarea', { class: 'text-input note', rows: '2', placeholder: 'Zona y descripción' });
  const content = el('div', {},
    el('p', {}, `${done} de ${total} series registradas.`),
    el('p', { class: 'field-label' }, 'Esfuerzo de la sesión (RPE 0–10, opcional)'),
    el('div', { class: 'stepper-row' },
      el('button', { class: 'step-btn', onclick: (e) => { e.preventDefault(); rpe = rpe == null ? 5 : Math.max(0, rpe - 1); paint(); } }, '−'),
      rpeVal,
      el('button', { class: 'step-btn', onclick: (e) => { e.preventDefault(); rpe = rpe == null ? 5 : Math.min(10, rpe + 1); paint(); } }, '+')),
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
    leaveSessionView(); toast('Sesión guardada'); location.hash = '#/inicio';
  } else if (r === 'discard') {
    const ok = await confirmSheet('Descartar sesión', 'La sesión dejará de aparecer, pero no se borra: seguirá en tus copias de seguridad.', 'Descartar', 'danger');
    if (!ok) return;
    await discardSession(session); leaveSessionView(); toast('Sesión descartada'); location.hash = '#/entrenar';
  }
}

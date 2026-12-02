// Historial: lista por semanas, calendario, filtros, detalle, correcciones y
// registro de actividades deportivas.

import { get, getAll, getByIndex, getMeta, setMeta, writeMany, nowISO } from './db.js';
import { el, toast, sheet, confirmSheet, formatDate } from './ui.js';
import { createSnapshot } from './backup.js';
import { OMIT_REASONS, saveSet, unconfirmSet, mutateSession, slotOf, effectiveRest, isAdjusted, segmentTarget } from './session.js';
import {
  setEditor, draftFromSaved, draftEntries, summarizeSetGroup, groupBySet, plannedText, blockText, formatClock, restText,
} from './train.js';
import {
  RPE_SCALE, ACTIVITY_TYPES, METRICS, GYM, allSports, sportById, addCustomSport, quickSlots, saveActivity,
  derivedMetrics, consistencyWarning, formatPace, parsePace, formatDuration, sessionDuration,
} from './sports.js';
import { rpePicker, durationInput } from './widgets.js';

const ui = { filters: { from: '', to: '', sport: '', template: '', exercise: '' }, month: null, day: null };

const pad = n => String(n).padStart(2, '0');
const isoDay = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseDay = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const localTime = iso => { if (!iso) return null; const d = new Date(iso); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const dayLabel = s => parseDay(s).toLocaleDateString('es-ES', { weekday: 'short', day: 'numeric', month: 'short' });
const mondayOf = s => { const d = parseDay(s); const k = (d.getDay() + 6) % 7; d.setDate(d.getDate() - k); return isoDay(d); };

// ---------------------------------------------------------------------------
// Datos: sesiones de gimnasio y actividades en un mismo formato de entrada
// ---------------------------------------------------------------------------

async function loadEntries() {
  const [sessions, acts, sets, sports] = await Promise.all([getAll('sessions'), getAll('sportActivities'), getAll('sets'), allSports()]);
  const setsBy = new Map();
  for (const s of sets) { if (!setsBy.has(s.sessionId)) setsBy.set(s.sessionId, []); setsBy.get(s.sessionId).push(s); }
  const sportMap = new Map(sports.map(s => [s.id, s]));
  const entries = [];
  for (const s of sessions.filter(x => x.status === 'complete')) {
    const ss = setsBy.get(s.id) || [];
    const groups = new Set(ss.map(x => `${x.itemId}#${x.setNumber}`));
    const dur = sessionDuration(s);
    entries.push({
      kind: 'gym', id: s.id, date: s.date || (s.startedAt || '').slice(0, 10), time: localTime(s.startedAt),
      title: s.templateName || 'Sesión libre', sport: GYM.id, templateId: s.templateId,
      durationMin: dur.min, approx: dur.approx, rpe: s.rpe ?? null,
      exerciseIds: new Set(ss.map(x => x.exerciseId)), setsDone: groups.size,
      flags: {
        adjusted: Object.keys(s.adjust || {}).length > 0,
        omitted: Object.keys(s.omits || {}).length > 0,
        substituted: Object.keys(s.subs || {}).length > 0 || ss.some(x => String(x.itemId).includes('>')),
        corrected: !!s.correctedAt,
      },
      raw: s,
    });
  }
  for (const a of acts) {
    const sp = sportMap.get(a.sport) || { id: a.sport, name: a.sportName || a.sport, metrics: [] };
    entries.push({
      kind: 'sport', id: a.id, date: a.date, time: a.time || null, title: sp.name, sport: a.sport,
      durationMin: a.durationMin, approx: !!a.durationApprox, rpe: a.rpe ?? null, type: a.type || null,
      flags: { corrected: (a.log || []).some(l => l.type === 'edit') }, raw: a, sportDef: sp,
    });
  }
  entries.sort((x, y) => (y.date + (y.time || '')).localeCompare(x.date + (x.time || '')));
  return entries;
}

function applyFilters(entries) {
  const f = ui.filters;
  return entries.filter(e => {
    if (f.from && e.date < f.from) return false;
    if (f.to && e.date > f.to) return false;
    if (f.sport && e.sport !== f.sport) return false;
    if (f.template && (e.kind !== 'gym' || e.templateId !== f.template)) return false;
    if (f.exercise && (e.kind !== 'gym' || !e.exerciseIds.has(f.exercise))) return false;
    return true;
  });
}

function entrySummary(e) {
  const parts = [dayLabel(e.date)];
  if (e.time) parts.push(e.time);
  if (e.durationMin != null) parts.push(`${e.approx ? '≈ ' : ''}${formatDuration(e.durationMin)}`);
  parts.push(e.rpe != null ? `RPE ${e.rpe}` : 'RPE —');
  return parts.join(' · ');
}

function sportHighlights(e) {
  if (e.kind !== 'sport') return [];
  const m = e.raw.metrics || {};
  const d = derivedMetrics(e.sportDef, e.raw);
  const out = [];
  if (m.distanceKm != null) out.push(`${fmtNum(m.distanceKm)} km`);
  else if (d.distanceKm) out.push(`≈ ${fmtNum(d.distanceKm.value)} km`);
  if (m.distanceM != null) out.push(`${m.distanceM} m`);
  if (m.waves != null) out.push(`${m.waves} olas`);
  if (m.waveHeight != null) out.push(`ola ${fmtNum(m.waveHeight)} m`);
  if (m.location) out.push(m.location);
  return out;
}

const fmtNum = n => (Math.round(n * 100) / 100).toLocaleString('es-ES', { maximumFractionDigits: 2 });

function entryRow(e) {
  const chips = [];
  if (e.kind === 'gym') {
    chips.push(el('span', { class: 'tag plan' }, 'Gimnasio'));
    if (e.flags.adjusted) chips.push(el('span', { class: 'tag adj' }, 'Ajustada'));
    if (e.flags.omitted) chips.push(el('span', { class: 'tag warnt' }, 'Omisiones'));
    if (e.flags.substituted) chips.push(el('span', { class: 'tag adj' }, 'Sustitución'));
    chips.push(el('span', { class: 'tag' }, `${e.setsDone} series`));
  } else {
    chips.push(el('span', { class: 'tag ok' }, e.title));
    if (e.type) chips.push(el('span', { class: 'tag' }, ACTIVITY_TYPES[e.type]));
    for (const h of sportHighlights(e).slice(0, 3)) chips.push(el('span', { class: 'tag' }, h));
  }
  if (e.flags.corrected) chips.push(el('span', { class: 'tag' }, 'Corregida'));
  return el('a', { class: `entry ${e.kind}`, href: e.kind === 'gym' ? `#/historial/sesion/${e.id}` : `#/historial/actividad/${e.id}`, dataset: { kind: e.kind } },
    el('div', { class: 'entry-main' },
      el('strong', {}, e.kind === 'gym' ? e.title : e.title + (e.raw.metrics?.discipline ? ` · ${e.raw.metrics.discipline}` : '')),
      el('span', { class: 'muted entry-sub' }, entrySummary(e))),
    el('div', { class: 'entry-chips' }, chips));
}

// ---------------------------------------------------------------------------
// Vista principal
// ---------------------------------------------------------------------------

export async function renderHistorial(rerender) {
  const view = await getMeta('historyView', 'list');
  const all = await loadEntries();
  const entries = applyFilters(all);
  const activeFilters = Object.values(ui.filters).filter(Boolean).length;

  const top = el('div', { class: 'hist-top' },
    el('div', { class: 'seg', id: 'hist-view' },
      el('button', { class: `seg-btn ${view === 'list' ? 'on' : ''}`, id: 'view-list', onclick: async () => { await setMeta('historyView', 'list'); rerender(); } }, 'Lista'),
      el('button', { class: `seg-btn ${view === 'calendar' ? 'on' : ''}`, id: 'view-cal', onclick: async () => { await setMeta('historyView', 'calendar'); rerender(); } }, 'Calendario')),
    el('button', { class: 'btn small', id: 'btn-filters', onclick: () => filtersSheet(all, rerender) }, activeFilters ? `Filtros (${activeFilters})` : 'Filtros'));

  const nodes = [
    el('header', { class: 'page-header' }, el('h1', {}, 'Historial')),
    el('a', { class: 'btn primary', href: '#/historial/nueva', id: 'btn-new-activity' }, '+ Registrar actividad'),
    top,
  ];
  if (activeFilters) nodes.push(filterChips(all, rerender));

  if (view === 'calendar') nodes.push(calendarView(entries, rerender));
  else nodes.push(listView(entries, all.length));
  return el('div', { class: 'stack' }, nodes);
}

function listView(entries, total) {
  if (!entries.length) return el('section', { class: 'card muted-card' }, el('p', { class: 'muted' }, total ? 'Ninguna actividad coincide con los filtros.' : 'Todavía no hay sesiones terminadas ni actividades registradas.'));
  const weeks = new Map();
  for (const e of entries) { const w = mondayOf(e.date); if (!weeks.has(w)) weeks.set(w, []); weeks.get(w).push(e); }
  return el('div', { class: 'stack', id: 'hist-list' }, [...weeks.entries()].map(([w, list]) => {
    const end = parseDay(w); end.setDate(end.getDate() + 6);
    const mins = list.reduce((a, e) => a + (e.durationMin || 0), 0);
    return el('section', { class: 'week' },
      el('div', { class: 'week-head' },
        el('strong', {}, `Semana del ${parseDay(w).toLocaleDateString('es-ES', { day: 'numeric', month: 'short' })} al ${end.toLocaleDateString('es-ES', { day: 'numeric', month: 'short' })}`),
        el('span', { class: 'muted' }, `${list.length} ${list.length === 1 ? 'actividad' : 'actividades'} · ${formatDuration(mins)}`)),
      el('div', { class: 'entries' }, list.map(entryRow)));
  }));
}

function calendarView(entries, rerender) {
  const today = new Date();
  if (!ui.month) ui.month = isoDay(new Date(today.getFullYear(), today.getMonth(), 1));
  const first = parseDay(ui.month);
  const y = first.getFullYear(), mo = first.getMonth();
  const byDay = new Map();
  for (const e of entries) { if (!byDay.has(e.date)) byDay.set(e.date, []); byDay.get(e.date).push(e); }
  const startOffset = (first.getDay() + 6) % 7;
  const daysInMonth = new Date(y, mo + 1, 0).getDate();
  const cells = [];
  for (let i = 0; i < startOffset; i++) cells.push(el('div', { class: 'cal-cell empty' }));
  for (let d = 1; d <= daysInMonth; d++) {
    const key = isoDay(new Date(y, mo, d));
    const list = byDay.get(key) || [];
    cells.push(el('button', { class: `cal-cell ${key === isoDay(today) ? 'today' : ''} ${ui.day === key ? 'sel' : ''} ${list.length ? 'has' : ''}`, dataset: { day: key },
      onclick: () => { ui.day = ui.day === key ? null : key; rerender(true); } },
      el('span', { class: 'cal-n' }, d),
      el('span', { class: 'cal-dots' }, list.slice(0, 3).map(e => el('i', { class: `dot ${e.kind}` })))));
  }
  const nav = (delta) => () => { ui.month = isoDay(new Date(y, mo + delta, 1)); ui.day = null; rerender(true); };
  const dayList = ui.day ? (byDay.get(ui.day) || []) : null;
  return el('div', { class: 'stack', id: 'hist-cal' },
    el('section', { class: 'card cal' },
      el('div', { class: 'cal-head' },
        el('button', { class: 'btn small ghost', id: 'cal-prev', onclick: nav(-1), 'aria-label': 'Mes anterior' }, '‹'),
        el('strong', {}, (t => t[0].toUpperCase() + t.slice(1))(first.toLocaleDateString('es-ES', { month: 'long', year: 'numeric' }))),
        el('button', { class: 'btn small ghost', id: 'cal-next', onclick: nav(1), 'aria-label': 'Mes siguiente' }, '›')),
      el('div', { class: 'cal-grid cal-dow' }, ['L', 'M', 'X', 'J', 'V', 'S', 'D'].map(d => el('span', {}, d))),
      el('div', { class: 'cal-grid' }, cells),
      el('p', { class: 'muted small-text cal-legend' }, el('i', { class: 'dot gym' }), ' Gimnasio   ', el('i', { class: 'dot sport' }), ' Otras actividades')),
    dayList ? el('section', { class: 'week' },
      el('div', { class: 'week-head' }, el('strong', {}, parseDay(ui.day).toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long' }))),
      dayList.length ? el('div', { class: 'entries' }, dayList.map(entryRow)) : el('p', { class: 'muted' }, 'Sin actividades este día.'),
      el('a', { class: 'btn small', href: `#/historial/nueva?fecha=${ui.day}` }, '+ Registrar actividad este día')) : null);
}

// --- Filtros -------------------------------------------------------------------------------

async function filterOptions(all) {
  const sports = await allSports();
  const templates = await getAll('templates');
  const exercises = await getAll('exercises');
  const used = new Set(all.map(e => e.sport));
  const usedEx = new Set(all.flatMap(e => e.kind === 'gym' ? [...e.exerciseIds] : []));
  return {
    sports: [GYM, ...sports].filter(s => used.has(s.id)),
    templates: templates.filter(t => all.some(e => e.templateId === t.id)),
    exercises: exercises.filter(x => usedEx.has(x.id)).sort((a, b) => a.name.localeCompare(b.name, 'es')),
  };
}

async function filtersSheet(all, rerender) {
  const o = await filterOptions(all);
  const f = { ...ui.filters };
  const sel = (id, label, options, key) => {
    const s = el('select', { class: 'text-input', id }, el('option', { value: '' }, 'Todos'), options.map(([v, t]) => el('option', { value: v }, t)));
    s.value = f[key] || '';
    s.addEventListener('change', () => { f[key] = s.value; });
    return el('label', { class: 'field' }, label, s);
  };
  const from = el('input', { class: 'text-input', type: 'date', id: 'f-from', value: f.from });
  const to = el('input', { class: 'text-input', type: 'date', id: 'f-to', value: f.to });
  from.addEventListener('change', () => { f.from = from.value; });
  to.addEventListener('change', () => { f.to = to.value; });
  const r = await sheet({ title: 'Filtros', content: el('div', { class: 'form' },
    el('div', { class: 'dur-row' }, el('label', { class: 'field' }, 'Desde', from), el('label', { class: 'field' }, 'Hasta', to)),
    sel('f-sport', 'Deporte', o.sports.map(s => [s.id, s.name]), 'sport'),
    sel('f-template', 'Rutina', o.templates.map(t => [t.id, t.name]), 'template'),
    sel('f-exercise', 'Ejercicio', o.exercises.map(x => [x.id, x.name]), 'exercise'),
    el('p', { class: 'muted small-text' }, 'Rutina y ejercicio filtran solo las sesiones de gimnasio.')),
    actions: [{ label: 'Quitar filtros', kind: 'ghost', value: 'clear', id: 'f-clear' }, { label: 'Aplicar', kind: 'primary', value: 'ok', id: 'f-apply' }] });
  if (r === 'clear') ui.filters = { from: '', to: '', sport: '', template: '', exercise: '' };
  else if (r === 'ok') ui.filters = f;
  else return;
  rerender();
}

function filterChips(all, rerender) {
  const f = ui.filters;
  const chips = [];
  const remove = key => () => { ui.filters[key] = ''; rerender(); };
  const name = (key, v) => {
    if (key === 'sport') return v === GYM.id ? GYM.name : (all.find(e => e.sport === v)?.title || v);
    if (key === 'template') return all.find(e => e.templateId === v)?.title || v;
    if (key === 'exercise') return v;
    return parseDay(v).toLocaleDateString('es-ES', { day: 'numeric', month: 'short', year: 'numeric' });
  };
  const labels = { from: 'Desde', to: 'Hasta', sport: '', template: '', exercise: 'Ejercicio' };
  for (const [k, v] of Object.entries(f)) if (v) chips.push(el('button', { class: 'chip on fchip', onclick: remove(k) }, `${labels[k] ? labels[k] + ' ' : ''}${name(k, v)} ✕`));
  return el('div', { class: 'chips wrap', id: 'filter-chips' }, chips);
}

// ---------------------------------------------------------------------------
// Detalle de una sesión de gimnasio
// ---------------------------------------------------------------------------

const LOG_TEXT = {
  adjust: 'Ajuste', reset: 'Recuperar lo previsto', omit: 'Omitido', unomit: 'Recuperado', substitute: 'Sustitución',
  unsubstitute: 'Sustitución deshecha', 'edit-set': 'Serie corregida', 'delete-set': 'Serie eliminada',
  'edit-duration': 'Duración corregida', 'edit-rpe': 'RPE corregido', 'edit-notes': 'Notas corregidas',
};

export async function renderSesionDetalle(id, rerender) {
  const s = await get('sessions', id);
  if (!s || s.status !== 'complete') return el('section', { class: 'card' }, el('h2', {}, 'Sesión no encontrada'), el('a', { class: 'btn', href: '#/historial' }, 'Volver al historial'));
  const exercises = new Map((await getAll('exercises')).map(e => [e.id, e]));
  const sets = await getByIndex('sets', 'sessionId', id);
  const wellness = (await getAll('wellness')).filter(w => w.sessionId === id);
  const dur = sessionDuration(s);

  const summary = el('section', { class: 'card' },
    el('ul', { class: 'kv' },
      el('li', {}, el('span', {}, 'Fecha'), el('strong', {}, `${formatDate(s.startedAt, false)}${s.startedAt ? ' · ' + localTime(s.startedAt) : ''}`)),
      el('li', {}, el('span', {}, 'Duración'), el('button', { class: 'link-btn', id: 'edit-duration', onclick: () => editDuration(s, rerender) }, `${dur.approx ? '≈ ' : ''}${formatDuration(dur.min)} ✎`)),
      el('li', {}, el('span', {}, 'RPE de la sesión'), el('button', { class: 'link-btn', id: 'edit-rpe', onclick: () => editRpe(s, rerender) }, `${s.rpe != null ? `${s.rpe} · ${RPE_SCALE[s.rpe]}` : 'Sin indicar'} ✎`)),
      el('li', {}, el('span', {}, 'Rutina'), el('strong', {}, `${s.templateName || 'Sesión libre'}${s.templateVersion ? ` (v${s.templateVersion})` : ''}`))),
    el('div', { class: 'notes-block' },
      el('div', { class: 'row' }, el('strong', {}, 'Notas'), el('button', { class: 'link-btn', id: 'edit-notes', onclick: () => editNotes(s, rerender) }, 'Editar')),
      el('p', { class: s.notes ? '' : 'muted' }, s.notes || 'Sin notas.')),
    wellness.length ? el('div', { class: 'notes-block' }, el('strong', {}, 'Molestias registradas'),
      el('ul', { class: 'plain' }, wellness.map(w => el('li', {}, w.discomfort?.notes || '')))) : null);

  const blocks = [];
  for (const b of s.plan?.blocks || []) {
    const items = [];
    for (const it of b.items) {
      const orig = exercises.get(it.exerciseId) || { id: it.exerciseId, name: it.exerciseId, fields: it.fields || ['reps'] };
      const mine = sets.filter(x => slotOf(x.itemId) === it.id);
      const segIds = [...new Set(mine.map(x => x.itemId))];
      const omit = s.omits?.[it.id];
      const sub = s.subs?.[it.id];
      const origFields = it.fields || orig.fields || [];
      const lines = [el('p', { class: 'planned' }, el('span', { class: 'tag plan' }, 'Planificado'), ' ', plannedText(orig, { sets: it.sets, target: it.target, restSec: it.restSec ?? null, fields: origFields }))];
      if (isAdjusted(s, it)) {
        const a = s.adjust[it.id];
        const parts = [];
        if (a.sets != null) parts.push(`${a.sets} series`);
        if ('restSec' in a) parts.push(`descanso ${a.restSec == null ? '—' : restText(a.restSec)}`);
        for (const [seg, v] of Object.entries(a.seg || {})) {
          if (Object.keys(v.target || {}).length) parts.push(`pendientes: ${Object.entries(v.target).map(([k, x]) => `${k} ${x}`).join(', ')}`);
          for (const [n, pv] of Object.entries(v.perSet || {})) if (Object.keys(pv).length) parts.push(`serie ${n}: ${Object.entries(pv).map(([k, x]) => `${k} ${x}`).join(', ')}`);
        }
        lines.push(el('p', { class: 'planned' }, el('span', { class: 'tag adj' }, 'Ajustado'), ' ', parts.join(' · ')));
      }
      if (sub) lines.push(el('p', { class: 'planned' }, el('span', { class: 'tag adj' }, 'Sustitución'), ` ${exercises.get(sub.exerciseId)?.name || sub.exerciseId} · ${OMIT_REASONS[sub.reason] || ''}${sub.note ? ` · ${sub.note}` : ''}`));
      if (omit) lines.push(el('p', { class: 'planned' }, el('span', { class: 'tag warnt' }, 'Omitido'), ` ${OMIT_REASONS[omit.reason] || ''}${omit.note ? ` · ${omit.note}` : ''}`));
      const rows = [];
      const segs = [it.id, ...segIds.filter(x => x !== it.id)];
      for (const seg of segs) {
        const segSets = mine.filter(x => x.itemId === seg);
        if (!segSets.length) continue;
        const ex = exercises.get(seg === it.id ? it.exerciseId : seg.split('>')[1]) || orig;
        const fields = seg === it.id ? origFields : (ex.fields || []);
        if (segs.length > 1) rows.push(el('p', { class: 'seg-label' }, `Con ${ex.name}${seg === it.id ? ' (original)' : ''}`));
        for (const [n, g] of [...groupBySet(segSets).entries()].sort((a, b) => a[0] - b[0])) {
          const rest = g[0].restAfterSec != null ? `descanso ${g[0].restExact ? '' : '≈ '}${formatClock(g[0].restAfterSec)}` : '';
          rows.push(el('button', { class: 'set-row done', dataset: { set: n, seg }, onclick: () => editHistSet(s, seg, ex, fields, n, g, rerender) },
            el('span', { class: 'set-n' }, n), el('span', { class: 'set-val' }, summarizeSetGroup(g, ex, fields), el('small', { class: 'rest-note' }, rest)),
            el('span', { class: 'tag ok' }, 'Realizado')));
        }
      }
      if (!rows.length) rows.push(el('p', { class: 'muted small-text' }, 'Sin series registradas.'));
      const shownName = sub ? (exercises.get(sub.exerciseId)?.name || orig.name) : orig.name;
      items.push(el('div', { class: 'hist-item' }, el('h3', {}, shownName), lines, el('div', { class: 'sets' }, rows)));
    }
    blocks.push(el('section', { class: 'card' }, el('div', { class: 'row' }, el('h2', {}, b.name), el('span', { class: 'badge' }, blockText(b))), items));
  }

  const log = (s.log || []).filter(l => LOG_TEXT[l.type]);
  return el('div', { class: 'stack' },
    el('a', { class: 'link-btn', href: '#/historial' }, '‹ Historial'),
    el('header', { class: 'page-header' }, el('h1', {}, s.templateName || 'Sesión libre'),
      s.correctedAt ? el('p', { class: 'muted' }, `Corregida el ${formatDate(s.correctedAt)}`) : null),
    summary, blocks,
    log.length ? el('details', { class: 'card' }, el('summary', {}, `Cambios registrados (${log.length})`),
      el('ul', { class: 'plain' }, log.map(l => el('li', {}, `${formatDate(l.at)} · ${LOG_TEXT[l.type]}`)))) : null,
    el('section', { class: 'card danger-card' },
      el('p', { class: 'muted' }, 'Eliminar una sesión registrada por error la quita del historial y de los análisis. Antes se guarda una copia interna.'),
      el('button', { class: 'btn danger-outline', id: 'btn-delete-session', onclick: () => deleteSessionFlow(s) }, 'Eliminar sesión')));
}

async function markCorrected(id, type, detail = null) {
  return mutateSession(id, x => {
    x.correctedAt = nowISO();
    (x.log ||= []).push({ at: nowISO(), itemId: detail?.itemId || null, type, detail });
  });
}

async function editDuration(s, rerender) {
  const cur = sessionDuration(s);
  const d = durationInput(cur.min, cur.approx, 'sdur');
  const r = await sheet({ title: 'Duración de la sesión', content: el('div', {}, d, el('p', { class: 'muted small-text' }, 'Por defecto se calcula desde que empezaste hasta que pulsaste «Terminar».')),
    actions: [{ label: 'Cancelar', kind: 'ghost', value: null }, { label: 'Guardar', kind: 'primary', id: 'sdur-save', onClick: () => {
      const v = d.getValue(); if (!(v.min > 0)) { toast('Indica una duración', 'error'); return false; } return v; } }] });
  if (!r) return;
  await mutateSession(s.id, x => { x.durationMin = r.min; x.durationApprox = r.approx; });
  await markCorrected(s.id, 'edit-duration', { min: r.min, approx: r.approx });
  toast('Duración corregida'); rerender(true);
}

async function editRpe(s, rerender) {
  let v = s.rpe ?? null;
  const p = rpePicker(v, x => { v = x; }, 'srpe');
  const r = await sheet({ title: 'RPE de la sesión', content: el('div', {}, el('p', { class: 'muted small-text' }, '¿Cómo de duro fue el entrenamiento en conjunto?'), p),
    actions: [{ label: 'Cancelar', kind: 'ghost', value: null }, { label: 'Guardar', kind: 'primary', value: 'ok', id: 'srpe-save' }] });
  if (r !== 'ok') return;
  await mutateSession(s.id, x => { x.rpe = v; });
  await markCorrected(s.id, 'edit-rpe', { rpe: v });
  toast('RPE guardado'); rerender(true);
}

async function editNotes(s, rerender) {
  const t = el('textarea', { class: 'text-input note', rows: '4', id: 'snotes' }, s.notes || '');
  const r = await sheet({ title: 'Notas de la sesión', content: t, actions: [{ label: 'Cancelar', kind: 'ghost', value: null }, { label: 'Guardar', kind: 'primary', value: 'ok', id: 'snotes-save' }] });
  if (r !== 'ok') return;
  await mutateSession(s.id, x => { x.notes = t.value.trim() || null; });
  await markCorrected(s.id, 'edit-notes');
  toast('Notas guardadas'); rerender(true);
}

async function editHistSet(s, segId, ex, fields, n, group, rerender) {
  const draft = draftFromSaved(group, ex, { fields });
  const holder = el('div', {});
  const paint = () => holder.replaceChildren(setEditor({ ex, item: { fields }, draft, onChange: paint, compact: true }));
  paint();
  const r = await sheet({ title: `${ex.name} · serie ${n}`, content: holder, actions: [
    { label: 'Cancelar', kind: 'ghost', value: null },
    { label: 'Eliminar serie', kind: 'danger-outline', value: 'delete', id: 'hset-delete' },
    { label: 'Guardar corrección', kind: 'primary', value: 'save', id: 'hset-save' }] });
  if (r === 'save') {
    await saveSet({ session: s, segId, exercise: ex, setNumber: n, entries: draftEntries(draft, ex), rir: draft.rir, note: draft.note });
    await markCorrected(s.id, 'edit-set', { itemId: segId, setNumber: n });
    toast('Serie corregida');
  } else if (r === 'delete') {
    const ok = await confirmSheet('Eliminar serie', 'La serie dejará de contar en esta sesión.', 'Eliminar', 'danger');
    if (!ok) return;
    await unconfirmSet(s, segId, n);
    await markCorrected(s.id, 'delete-set', { itemId: segId, setNumber: n });
    toast('Serie eliminada');
  } else return;
  rerender(true);
}

async function deleteSessionFlow(s) {
  const ok = await confirmSheet('Eliminar sesión', `Se eliminará «${s.templateName || 'Sesión libre'}» del ${formatDate(s.startedAt, false)} con todas sus series. Antes se guardará una copia interna para poder recuperarla.`, 'Eliminar', 'danger');
  if (!ok) return;
  await createSnapshot('Antes de eliminar una sesión');
  const sets = await getByIndex('sets', 'sessionId', s.id);
  const well = (await getAll('wellness')).filter(w => w.sessionId === s.id);
  await writeMany([], [
    { store: 'sessions', key: s.id },
    ...sets.map(x => ({ store: 'sets', key: x.id })),
    ...well.map(x => ({ store: 'wellness', key: x.id })),
  ]);
  toast('Sesión eliminada');
  location.hash = '#/historial';
}

// ---------------------------------------------------------------------------
// Actividades deportivas: registrar, ver, corregir, eliminar
// ---------------------------------------------------------------------------

export async function renderActividad(id, rerender, query = {}) {
  const existing = id ? await get('sportActivities', id) : null;
  if (id && !existing) return el('section', { class: 'card' }, el('h2', {}, 'Actividad no encontrada'), el('a', { class: 'btn', href: '#/historial' }, 'Volver al historial'));
  const sports = await allSports();
  const slots = await quickSlots();
  const st = {
    sport: existing?.sport || null,
    date: existing?.date || query.fecha || isoDay(new Date()),
    time: existing?.time || '',
    type: existing?.type || null,
    rpe: existing?.rpe ?? null,
    hrAvg: existing?.hrAvg ?? null,
    metrics: { ...(existing?.metrics || {}) },
    notes: existing?.notes || '',
  };
  const form = el('div', { class: 'stack' });
  const dur = durationInput(existing?.durationMin ?? null, existing?.durationApprox, 'adur');

  const sportButtons = () => {
    const quick = slots.map(id => sports.find(s => s.id === id)).filter(Boolean);
    if (st.sport && !quick.some(s => s.id === st.sport)) quick.push(sports.find(s => s.id === st.sport) || { id: st.sport, name: existing?.sportName || st.sport });
    return el('div', { class: 'sport-grid', id: 'sport-grid' },
      quick.map(s => el('button', { class: `sport-btn ${st.sport === s.id ? 'on' : ''}`, dataset: { sport: s.id }, type: 'button', onclick: () => { st.sport = s.id; paint(); } }, s.name)),
      el('button', { class: 'sport-btn more', id: 'btn-more-sports', type: 'button', onclick: () => moreSports() }, 'Más deportes…'));
  };

  const moreSports = async () => {
    const input = el('input', { class: 'text-input', id: 'new-sport-name', placeholder: 'Nombre del deporte' });
    let picked = null;
    const list = el('div', { class: 'ex-list' }, sports.map(s => el('button', { class: 'ex-row', dataset: { sport: s.id }, onclick: (e) => { e.preventDefault(); picked = s.id; document.querySelector('dialog.sheet #btn-sport-pick')?.click(); } }, el('span', {}, s.name), s.custom ? el('small', { class: 'muted' }, 'Personalizado') : null)));
    const r = await sheet({ title: 'Deportes', content: el('div', {}, list, el('p', { class: 'field-label' }, 'Otro deporte'), input),
      actions: [{ label: 'Cancelar', kind: 'ghost', value: null },
        { label: 'Elegir', kind: 'primary hidden', id: 'btn-sport-pick', onClick: () => picked ? 'pick' : false },
        { label: 'Crear y usar', kind: 'primary', id: 'btn-sport-create', onClick: () => input.value.trim() ? 'create' : (toast('Escribe un nombre', 'error'), false) }] });
    if (r === 'pick') st.sport = picked;
    else if (r === 'create') { const s = await addCustomSport(input.value); if (!sports.some(x => x.id === s.id)) sports.push(s); st.sport = s.id; }
    else return;
    paint();
  };

  const metricInput = (key, sport) => {
    const def = METRICS[key];
    const v = st.metrics[key];
    const set = (x) => { if (x === null || x === '' || (typeof x === 'number' && Number.isNaN(x))) delete st.metrics[key]; else st.metrics[key] = x; updateDerived(sport); };
    if (def.kind === 'choice' || def.kind === 'rating') {
      const opts = def.kind === 'rating' ? Object.fromEntries(Array.from({ length: def.max }, (_, i) => [i + 1, String(i + 1)])) : def.options;
      return el('div', { class: 'field' }, def.label, el('div', { class: 'chips wrap', id: `m-${key}` }, Object.entries(opts).map(([k, label]) => {
        const val = def.kind === 'rating' ? Number(k) : k;
        return el('button', { class: `chip ${v === val ? 'on' : ''}`, type: 'button', dataset: { v: k }, onclick: (e) => { e.preventDefault(); set(st.metrics[key] === val ? null : val); paint(); } }, label);
      })));
    }
    const input = el('input', { class: 'text-input', id: `m-${key}`, type: 'text', autocomplete: 'off',
      inputmode: def.kind === 'int' ? 'numeric' : def.kind === 'text' ? 'text' : 'decimal',
      placeholder: def.kind === 'pace' ? 'min:ss' : '', value: def.kind === 'pace' && raw[key] != null ? raw[key] : v == null ? '' : def.kind === 'pace' ? formatPace(v) : String(v) });
    const hint = def.kind === 'pace' ? el('small', { class: 'field-hint', id: `m-${key}-hint` }, 'Formato min:ss, por ejemplo 5:30') : null;
    const markPace = (p) => { if (!hint) return; const bad = Number.isNaN(p); input.classList.toggle('invalid', bad); hint.classList.toggle('bad', bad); hint.textContent = bad ? 'Formato no válido: escribe min:ss, por ejemplo 5:30' : 'Formato min:ss, por ejemplo 5:30'; };
    input.addEventListener('input', () => {
      const t = input.value.trim();
      if (def.kind === 'text') set(t || null);
      else if (def.kind === 'pace') { raw[key] = input.value; const p = parsePace(t); markPace(p); set(p == null || Number.isNaN(p) ? null : p); }
      else { const n = Number(t.replace(',', '.')); set(t === '' ? null : def.kind === 'int' ? Math.round(n) : n); }
    });
    if (hint && raw[key]) queueMicrotask(() => markPace(parsePace(raw[key])));
    return el('label', { class: 'field' }, def.label, input, hint);
  };

  const raw = {};
  const derivedEl = el('p', { class: 'derived muted', id: 'derived' });
  const warnEl = el('p', { class: 'soft-warn', id: 'consistency-warn', hidden: true });
  const updateDerived = (sport) => {
    if (!sport) { derivedEl.textContent = ''; return; }
    const d = dur.getValue();
    const der = derivedMetrics(sport, { metrics: st.metrics, durationMin: d.min, durationApprox: d.approx });
    const parts = [];
    if (der.paceSecPerKm) parts.push(`Ritmo calculado: ${der.paceSecPerKm.approx ? '≈ ' : ''}${formatPace(der.paceSecPerKm.value)} min/km`);
    if (der.distanceKm) parts.push(`Distancia calculada: ${der.distanceKm.approx ? '≈ ' : ''}${fmtNum(der.distanceKm.value)} km`);
    if (der.speedKmh) parts.push(`Velocidad media: ${der.speedKmh.approx ? '≈ ' : ''}${fmtNum(der.speedKmh.value)} km/h`);
    if (der.pace100) parts.push(`Ritmo medio: ${der.pace100.approx ? '≈ ' : ''}${formatPace(der.pace100.value)} /100 m`);
    derivedEl.textContent = parts.join(' · ');
    const w = consistencyWarning(sport, { metrics: st.metrics, durationMin: d.min, durationApprox: d.approx });
    warnEl.textContent = w || '';
    warnEl.hidden = !w;
  };
  dur.inputs.forEach(i => i.addEventListener('input', () => updateDerived(sports.find(s => s.id === st.sport))));
  dur.querySelector('input[type=checkbox]').addEventListener('change', () => updateDerived(sports.find(s => s.id === st.sport)));

  const date = el('input', { class: 'text-input', type: 'date', id: 'a-date', value: st.date });
  const time = el('input', { class: 'text-input', type: 'time', id: 'a-time', value: st.time });
  const hr = el('input', { class: 'text-input', type: 'number', inputmode: 'numeric', id: 'a-hr', value: st.hrAvg ?? '', placeholder: 'ppm' });
  const notes = el('textarea', { class: 'text-input note', rows: '3', id: 'a-notes' }, st.notes);
  date.addEventListener('change', () => { st.date = date.value; });
  time.addEventListener('change', () => { st.time = time.value; });
  const rpe = rpePicker(st.rpe, v => { st.rpe = v; }, 'arpe');

  const paint = () => {
    const sport = sports.find(s => s.id === st.sport);
    form.replaceChildren(...[
      el('section', { class: 'card' }, el('p', { class: 'field-label' }, 'Deporte'), sportButtons()),
      el('section', { class: 'card form' },
        el('div', { class: 'dur-row' }, el('label', { class: 'field' }, 'Fecha', date), el('label', { class: 'field' }, 'Hora (opcional)', time)),
        el('p', { class: 'field-label' }, 'Duración'), dur,
        el('p', { class: 'field-label' }, 'Esfuerzo de la sesión (RPE, opcional)'), rpe),
      sport ? el('section', { class: 'card form' },
        el('h2', {}, `Datos de ${sport.name.toLowerCase()} (opcionales)`),
        el('p', { class: 'field-label' }, 'Tipo'),
        el('div', { class: 'chips wrap', id: 'a-type' }, Object.entries(ACTIVITY_TYPES).map(([k, label]) =>
          el('button', { class: `chip ${st.type === k ? 'on' : ''}`, type: 'button', dataset: { v: k }, onclick: (e) => { e.preventDefault(); st.type = st.type === k ? null : k; paint(); } }, label))),
        sport.metrics.map(k => metricInput(k, sport)),
        derivedEl, warnEl,
        el('label', { class: 'field' }, 'Frecuencia cardíaca media', hr),
        el('label', { class: 'field' }, 'Notas', notes)) : null,
      el('button', { class: 'btn primary', id: 'btn-save-activity', onclick: save }, existing ? 'Guardar cambios' : 'Guardar actividad'),
      existing ? el('button', { class: 'btn danger-outline', id: 'btn-delete-activity', onclick: () => deleteActivityFlow(existing) }, 'Eliminar actividad') : null,
    ].filter(Boolean));
    updateDerived(sport);
  };

  async function save() {
    const d = dur.getValue();
    if (!st.sport) { toast('Elige un deporte', 'error'); return; }
    if (!date.value) { toast('Indica la fecha', 'error'); return; }
    if (!(d.min > 0)) { toast('Indica la duración', 'error'); return; }
    if (document.querySelector('#view .text-input.invalid')) { toast('Revisa el formato del ritmo (min:ss)', 'error'); return; }
    const sport = await sportById(st.sport);
    const hrv = hr.value.trim() === '' ? null : Math.round(Number(hr.value));
    const metrics = Object.fromEntries(Object.entries(st.metrics).filter(([k, v]) => sport.metrics.includes(k) && v != null && v !== ''));
    await saveActivity({
      date: date.value, time: time.value || null, sport: sport.id, sportName: sport.name,
      durationMin: d.min, durationApprox: d.approx, type: st.type, rpe: st.rpe,
      hrAvg: Number.isFinite(hrv) ? hrv : null, notes: notes.value.trim() || null, metrics,
    }, existing);
    toast(existing ? 'Actividad corregida' : 'Actividad guardada');
    location.hash = '#/historial';
  }

  paint();
  return el('div', { class: 'stack' },
    el('a', { class: 'link-btn', href: '#/historial' }, '‹ Historial'),
    el('header', { class: 'page-header' }, el('h1', {}, existing ? existing.sportName || 'Actividad' : 'Registrar actividad'),
      existing && (existing.log || []).some(l => l.type === 'edit') ? el('p', { class: 'muted' }, 'Corregida') : null),
    form);
}

async function deleteActivityFlow(a) {
  const ok = await confirmSheet('Eliminar actividad', `Se eliminará «${a.sportName}» del ${parseDay(a.date).toLocaleDateString('es-ES')}. Antes se guardará una copia interna.`, 'Eliminar', 'danger');
  if (!ok) return;
  await createSnapshot('Antes de eliminar una actividad');
  await writeMany([], [{ store: 'sportActivities', key: a.id }]);
  toast('Actividad eliminada');
  location.hash = '#/historial';
}

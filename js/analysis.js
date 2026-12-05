// Exportación para análisis (no sirve para restaurar: para eso está la copia de seguridad).
// Un ZIP con tablas CSV relacionadas por identificadores estables, un manifiesto y un
// documento (LEEME.md) que explica el formato. No calcula indicadores ni interpreta datos.

import { getAll } from './db.js';
import { APP_VERSION } from './config.js';
import {
  OMIT_REASONS, ADJUST_REASONS, CORRECTION_REASONS, changeKind, slotOf, slotModel, slotTotal, effectiveRest,
  isAdjusted, segmentTarget, sessionLayout, setUidOf,
} from './session.js';
import { allSports, derivedMetrics, ACTIVITY_TYPES } from './sports.js';
import { createZip } from './zip.js';
import { README } from './analysis-doc.js';

export const ANALYSIS_FORMAT = 'preparacion-atletica.analisis';
export const ANALYSIS_FORMAT_VERSION = 1;

// Campos de medida de las series → columna (con unidad) y unidad.
export const FIELD_COLUMNS = {
  load: ['carga_kg', 'kg'], reps: ['repeticiones', 'rep'], time: ['tiempo_s', 's'], distance: ['distancia_m', 'm'],
  height: ['altura_cm', 'cm'], watts: ['potencia_w', 'W'], rpm: ['cadencia_rpm', 'rpm'], hr: ['fc_ppm', 'ppm'],
  calories: ['calorias_kcal', 'kcal'], rpe: ['rpe_serie', '0-10'], rir: ['rir', 'rep'],
};
const METRIC_FIELDS = ['load', 'reps', 'time', 'distance', 'height', 'watts', 'rpm', 'hr', 'calories', 'rpe'];
const colOf = k => FIELD_COLUMNS[k]?.[0] || k;

const KIND_ES = { adjust: 'ajuste', omit: 'omision', substitute: 'sustitucion', correction: 'correccion' };
const ACTION_ES = {
  adjust: 'ajustar', reset: 'recuperar_previsto', omit: 'omitir', unomit: 'recuperar_omitido', substitute: 'sustituir',
  unsubstitute: 'deshacer_sustitucion', 'add-exercise': 'anadir_ejercicio', 'remove-exercise': 'quitar_ejercicio',
  'edit-set': 'corregir_serie', 'delete-set': 'eliminar_serie', 'add-set': 'anadir_serie',
  'edit-duration': 'corregir_duracion', 'edit-rpe': 'corregir_rpe', 'edit-notes': 'corregir_notas',
};
const SIDE_ES = { both: 'iguales', L: 'izquierdo', R: 'derecho' };
const sideEs = s => SIDE_ES[s] || 'unico';
const SENSITIVE_REASONS = new Set(['pain']);
// Acciones en las que no existe un valor anterior (no aplica).
const NO_BEFORE = new Set(['omit', 'unomit', 'add-exercise', 'add-set', 'reset']);

// --- Formato de celdas: independiente del idioma del teléfono ------------------------

function cell(v) {
  if (v == null) return '';
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'number') return Number.isFinite(v) ? String(Math.round(v * 1e6) / 1e6) : '';
  const t = String(v);
  return /[",\r\n]/.test(t) || /^\s|\s$/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
}

export function toCSV(columns, rows) {
  return [columns.join(','), ...rows.map(r => columns.map(c => cell(r[c])).join(','))].join('\r\n') + '\r\n';
}

const pad = n => String(n).padStart(2, '0');
// ISO 8601 con la diferencia horaria local, p. ej. 2026-12-05T11:24:00+01:00.
export function isoLocal(iso) {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? '+' : '-';
  const a = Math.abs(off);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}${sign}${pad(Math.floor(a / 60))}:${pad(a % 60)}`;
}

const lo = v => v == null ? null : Array.isArray(v) ? v[0] : v;
const hi = v => v == null ? null : Array.isArray(v) ? (v[1] ?? v[0]) : v;
// Valor de una celda «antes/ahora»: número, rango «mín..máx» o texto.
const val = v => v == null ? null : Array.isArray(v) ? `${v[0]}..${v[1]}` : v;
const restVal = v => v === undefined ? null : v == null ? 'ninguno' : val(v);
const setsVal = v => v === undefined ? null : v == null ? 'libre' : v;

function reasonText(code, kind) {
  if (!code) return null;
  const t = kind === 'correction' ? CORRECTION_REASONS : kind === 'adjust' ? ADJUST_REASONS : OMIT_REASONS;
  return t[code] || ADJUST_REASONS[code] || CORRECTION_REASONS[code] || code;
}

// --- Construcción ---------------------------------------------------------------------

export async function buildAnalysisExport({ from = null, to = null, includePrivate = true } = {}) {
  const [sessionsAll, setsAll, exercises, templates, versions, activitiesAll, wellnessAll, sports] = await Promise.all([
    getAll('sessions'), getAll('sets'), getAll('exercises'), getAll('templates'), getAll('templateVersions'),
    getAll('sportActivities'), getAll('wellness'), allSports(),
  ]);
  const inRange = d => d && (!from || d >= from) && (!to || d <= to);
  const priv = v => includePrivate ? (v || null) : null;
  const reasonOk = code => includePrivate || !SENSITIVE_REASONS.has(code);
  const exMap = new Map(exercises.map(e => [e.id, e]));

  const sessions = sessionsAll
    .filter(s => (s.status === 'complete' || s.status === 'discarded') && inRange(s.date || (s.startedAt || '').slice(0, 10)))
    .sort((a, b) => (a.startedAt || '').localeCompare(b.startedAt || ''));
  const setsBy = new Map();
  for (const x of setsAll) { if (!setsBy.has(x.sessionId)) setsBy.set(x.sessionId, []); setsBy.get(x.sessionId).push(x); }

  const T = { sesiones: [], bloques: [], previsto: [], objetivos_series: [], series: [], cambios: [], ejercicios_anadidos: [], actividades: [], molestias: [] };

  for (const s of sessions) {
    const sets = setsBy.get(s.id) || [];
    const layout = sessionLayout(s);
    const duration = s.durationMin != null ? { min: s.durationMin, approx: !!s.durationApprox, origin: 'corregida' }
      : (s.startedAt && s.endedAt ? { min: Math.max(1, Math.round((new Date(s.endedAt) - new Date(s.startedAt)) / 60000)), approx: false, origin: 'calculada' } : { min: null, approx: null, origin: null });
    T.sesiones.push({
      sesion_id: s.id, fecha: s.date, inicio: isoLocal(s.startedAt), fin: isoLocal(s.endedAt),
      estado: s.status === 'complete' ? 'completada' : 'descartada',
      duracion_min: duration.min, duracion_aproximada: duration.approx, duracion_origen: duration.origin,
      rpe_sesion: s.rpe ?? null, plantilla_id: s.templateId, plantilla_version_id: s.templateVersionId,
      plantilla_version: s.templateVersion ?? null, plantilla_nombre: s.templateName || null,
      estado_plan_al_empezar: s.planStateAtStart === 'active' ? 'activo' : s.planStateAtStart === 'paused' ? 'pausado' : null,
      corregida: !!s.correctedAt, corregida_en: isoLocal(s.correctedAt), notas: priv(s.notes),
    });

    // Identificador estable de cada serie (grupo de lados).
    const groups = new Map();
    for (const x of sets) { const k = `${x.itemId}#${x.setNumber}`; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(x); }
    const uidOf = new Map([...groups.entries()].map(([k, g]) => [k, setUidOf(g)]));
    const blockOfItem = new Map();

    layout.forEach(({ block: b, items }, bi) => {
      T.bloques.push({
        sesion_id: s.id, bloque_id: b.id, orden: bi + 1, nombre: b.name, tipo: b.pseudo ? 'anadidos' : (b.type || 'sets'),
        rondas: b.rounds ?? null, intervalo_s: b.intervalSec ?? null, trabajo_s: b.workSec ?? null, recuperacion_s: b.restSec ?? null,
        duracion_min: b.durationMin ?? null, opcional: !!b.optional, notas_rutina: priv(b.notes),
      });
      items.forEach((it, ii) => {
        blockOfItem.set(it.id, b.id);
        const ex = exMap.get(it.exerciseId);
        const fields = it.fields || ex?.fields || [];
        const model = slotModel(s, it, sets);
        const origin = it.added ? (it.added.phase === 'after' ? 'anadido_despues' : 'anadido_durante') : 'rutina';
        const omit = s.omits?.[it.id];
        const sub = s.subs?.[it.id];
        const effRest = effectiveRest(s, it);
        const finalT = slotTotal(s, it);
        T.previsto.push({
          sesion_id: s.id, hueco_id: it.id, bloque_id: b.id, orden: ii + 1, origen: origin, ejercicio_original_id: it.exerciseId,
          campos: fields.map(colOf).join('|'), opcional: it.added ? null : !!it.optional,
          series_original: it.added ? null : it.sets, descanso_original_min_s: it.added ? null : lo(it.restSec), descanso_original_max_s: it.added ? null : hi(it.restSec),
          series_final: finalT, modo_libre: it.added ? finalT == null : false,
          descanso_final_min_s: lo(effRest), descanso_final_max_s: hi(effRest), ajustado: isAdjusted(s, it),
          omitido: !!omit, omision_motivo_codigo: omit && reasonOk(omit.reason) ? omit.reason || null : null,
          omision_motivo: omit && reasonOk(omit.reason) ? reasonText(omit.reason, 'omit') : null, omision_nota: omit ? priv(omit.note) : null,
          sustituto_final_id: sub?.exerciseId || null,
          sustitucion_motivo_codigo: sub && reasonOk(sub.reason) ? sub.reason || null : null,
          sustitucion_motivo: sub && reasonOk(sub.reason) ? reasonText(sub.reason, 'substitute') : null, sustitucion_nota: sub ? priv(sub.note) : null,
          notas_rutina: priv(it.notes),
        });
        // Objetivos por serie: original (rutina) y ajustado final, campo a campo. El tramo original
        // se incluye siempre (aunque se sustituyera sin hacer ninguna serie), para conservar lo planificado.
        const segs = [...model.segs];
        if (!it.added && !segs.some(x => x.segId === it.id)) segs.unshift({ segId: it.id, exerciseId: it.exerciseId, isSub: false, active: false, done: new Map(), planned: 0 });
        for (const seg of segs) {
          const sEx = exMap.get(seg.exerciseId);
          const sFields = seg.isSub ? (sEx?.fields || []) : fields;
          const keys = [...sFields, 'rir'];
          const origN = !it.added && !seg.isSub ? it.sets : 0;
          const doneNums = [...seg.done.keys()];
          // ¿Sigue esta serie en el plan final? Tramo activo: hasta las series previstas (si se omitió,
          // solo las hechas). Tramo no activo (p. ej. el original tras sustituirlo): solo las hechas.
          const inFinal = n => seg.active ? (model.free ? true : model.omitted ? doneNums.includes(n) : n <= seg.planned) : doneNums.includes(n);
          const maxN = Math.max(origN, seg.active && !model.free ? seg.planned : 0, ...doneNums, 0);
          for (let n = 1; n <= maxN; n++) {
            const { target, forced } = segmentTarget(s, it, seg, sFields, n);
            for (const k of keys) {
              const o = !it.added && !seg.isSub && n <= origN ? it.target?.[k] ?? null : null;
              const a = inFinal(n) ? target[k] ?? null : null;
              if (o == null && a == null) continue;
              T.objetivos_series.push({
                sesion_id: s.id, hueco_id: it.id, tramo_id: seg.segId, ejercicio_id: seg.exerciseId, serie_n: n,
                campo: colOf(k), unidad: FIELD_COLUMNS[k]?.[1] || null,
                en_plan_original: n <= origN, en_plan_final: seg.active && model.free ? null : inFinal(n),
                original_min: lo(o), original_max: hi(o), ajustado_min: lo(a), ajustado_max: hi(a), modificado: a != null && k in forced,
              });
            }
          }
        }
      });
    });

    const order = new Map(layout.flatMap(x => x.items).map((it, i) => [it.id, i]));
    const sortedSets = [...sets].sort((a, b) => (order.get(slotOf(a.itemId)) ?? 999) - (order.get(slotOf(b.itemId)) ?? 999)
      || String(a.itemId).localeCompare(String(b.itemId)) || a.setNumber - b.setNumber || sideEs(a.side).localeCompare(sideEs(b.side)));
    for (const x of sortedSets) {
      const hueco = slotOf(x.itemId);
      const row = {
        registro_id: x.id, serie_id: uidOf.get(`${x.itemId}#${x.setNumber}`), sesion_id: s.id, hueco_id: hueco, tramo_id: x.itemId,
        bloque_id: blockOfItem.get(hueco) || x.blockId || null, ejercicio_id: x.exerciseId, serie_n: x.setNumber, lado: sideEs(x.side),
        es_sustituto: String(x.itemId).includes('>'), es_anadido: !!s.added?.[hueco], anadida_despues: !!x.addedLater,
        tipo_carga: x.loadType || exMap.get(x.exerciseId)?.loadType || null,
      };
      for (const f of METRIC_FIELDS) row[colOf(f)] = x.values?.[f] ?? null;
      Object.assign(row, {
        rir: x.rir ?? null, descanso_real_s: x.restAfterSec ?? null, descanso_real_exacto: x.restAfterSec != null ? !!x.restExact : null,
        descanso_previsto_min_s: lo(x.restPlannedSec), descanso_previsto_max_s: hi(x.restPlannedSec),
        completada_en: isoLocal(x.completedAt), nota: priv(x.note),
      });
      T.series.push(row);
    }

    for (const a of Object.values(s.added || {}).sort((p, q) => (p.at || '').localeCompare(q.at || ''))) {
      T.ejercicios_anadidos.push({ sesion_id: s.id, hueco_id: a.id, ejercicio_id: a.exerciseId,
        momento: a.phase === 'after' ? 'despues' : 'durante_sesion', bloque_id: a.blockId || null, anadido_en: isoLocal(a.at) });
    }

    (s.log || []).forEach((e, idx) => T.cambios.push(...changeRows(s, e, idx, { exMap, uidOf, priv, reasonOk })));
  }

  // --- Actividades de otros deportes
  const sportMap = new Map(sports.map(x => [x.id, x]));
  for (const a of activitiesAll.filter(x => inRange(x.date)).sort((p, q) => (p.date + (p.time || '')).localeCompare(q.date + (q.time || '')))) {
    const sp = sportMap.get(a.sport) || { id: a.sport, name: a.sportName || a.sport, metrics: [] };
    const m = a.metrics || {};
    const d = derivedMetrics(sp, a);
    const anyDerived = Object.keys(d).length > 0;
    T.actividades.push({
      actividad_id: a.id, fecha: a.date, hora: a.time || null, deporte_id: sp.id, deporte_nombre: sp.name, deporte_personalizado: !!sp.custom,
      tipo: a.type || null, duracion_min: a.durationMin ?? null, duracion_aproximada: a.durationMin != null ? !!a.durationApprox : null,
      rpe: a.rpe ?? null, fc_media_ppm: a.hrAvg ?? null,
      lugar: priv(m.location), ola_cara_m: m.waveHeight ?? null, olas_n: m.waves ?? null, condiciones_mar: priv(m.seaConditions),
      valoracion_tecnica_1a5: m.techRating ?? null, practica: m.practice ?? null, disciplina: m.discipline ?? null,
      distancia_km: m.distanceKm ?? null, ritmo_s_km: m.paceSecPerKm ?? null, desnivel_positivo_m: m.elevationM ?? null,
      distancia_m: m.distanceM ?? null, medio_agua: m.water ?? null,
      ritmo_calculado_s_km: d.paceSecPerKm ? Math.round(d.paceSecPerKm.value) : null,
      distancia_calculada_km: d.distanceKm ? Math.round(d.distanceKm.value * 100) / 100 : null,
      velocidad_calculada_kmh: d.speedKmh ? Math.round(d.speedKmh.value * 100) / 100 : null,
      ritmo_100m_calculado_s: d.pace100 ? Math.round(d.pace100.value) : null,
      calculados_aproximados: anyDerived ? !!a.durationApprox : null,
      corregida: (a.log || []).some(l => l.type === 'edit'), registrada_en: isoLocal(a.createdAt), notas: priv(a.notes),
    });
  }

  // --- Molestias (solo si se incluyen)
  if (includePrivate) {
    const ids = new Set(sessions.map(s => s.id));
    for (const w of wellnessAll.filter(x => (x.sessionId ? ids.has(x.sessionId) : inRange(x.date))).sort((p, q) => (p.createdAt || '').localeCompare(q.createdAt || ''))) {
      T.molestias.push({ molestia_id: w.id, fecha: w.date, sesion_id: w.sessionId || null, hueco_id: w.discomfort?.itemId || null,
        ejercicio_id: w.discomfort?.exerciseId || null, contexto: w.discomfort?.context === 'omit' ? 'al_omitir' : (w.sessionId ? 'al_terminar' : null),
        descripcion: w.discomfort?.notes || null, registrada_en: isoLocal(w.createdAt) });
    }
  }

  // --- Biblioteca y plantillas (siempre completas)
  const ejercicios = [...exercises].sort((a, b) => a.id.localeCompare(b.id)).map(e => ({
    ejercicio_id: e.id, nombre: e.name, nombre_en: e.nameEn || null, categoria: e.category || null, material: e.equipment || null,
    campos: (e.fields || []).map(colOf).join('|'), campos_opcionales: (e.optionalFields || []).map(colOf).join('|') || null,
    unilateral: !!e.unilateral, tipo_carga: e.loadType || null, origen: e.source === 'manual' ? 'creado_en_app' : 'importado', notas: priv(e.notes),
  }));
  const current = new Set(templates.map(t => t.currentVersionId));
  const plantillas = [], plantillaBloques = [], plantillaItems = [];
  for (const v of [...versions].sort((a, b) => a.id.localeCompare(b.id))) {
    plantillas.push({ plantilla_version_id: v.id, plantilla_id: v.templateId, version: v.version, nombre: v.name, descripcion: priv(v.description),
      es_version_actual: current.has(v.id), importada_en: isoLocal(v.importedAt || v.createdAt), notas_rutina: priv(v.notes) });
    (v.blocks || []).forEach((b, bi) => {
      plantillaBloques.push({ plantilla_version_id: v.id, bloque_id: b.id, orden: bi + 1, nombre: b.name, tipo: b.type || 'sets', rondas: b.rounds ?? null,
        intervalo_s: b.intervalSec ?? null, trabajo_s: b.workSec ?? null, recuperacion_s: b.restSec ?? null, duracion_min: b.durationMin ?? null,
        opcional: !!b.optional, notas_rutina: priv(b.notes) });
      (b.items || []).forEach((it, ii) => {
        const ex = exMap.get(it.exerciseId);
        const row = { plantilla_version_id: v.id, bloque_id: b.id, hueco_id: it.id, orden: ii + 1, ejercicio_id: it.exerciseId, series: it.sets,
          campos: (it.fields || ex?.fields || []).map(colOf).join('|'), descanso_min_s: lo(it.restSec), descanso_max_s: hi(it.restSec), opcional: !!it.optional };
        for (const k of [...METRIC_FIELDS, 'rir']) { row[`obj_${colOf(k)}_min`] = lo(it.target?.[k]); row[`obj_${colOf(k)}_max`] = hi(it.target?.[k]); }
        row.notas_rutina = priv(it.notes);
        plantillaItems.push(row);
      });
    });
  }

  const tables = {
    'sesiones.csv': [COLS.sesiones, T.sesiones],
    'bloques.csv': [COLS.bloques, T.bloques],
    'previsto.csv': [COLS.previsto, T.previsto],
    'objetivos_series.csv': [COLS.objetivos_series, T.objetivos_series],
    'series.csv': [COLS.series, T.series],
    'cambios.csv': [COLS.cambios, T.cambios],
    'ejercicios_anadidos.csv': [COLS.ejercicios_anadidos, T.ejercicios_anadidos],
    'actividades.csv': [COLS.actividades, T.actividades],
    'molestias.csv': [COLS.molestias, T.molestias],
    'ejercicios.csv': [COLS.ejercicios, ejercicios],
    'plantillas.csv': [COLS.plantillas, plantillas],
    'plantilla_bloques.csv': [COLS.plantilla_bloques, plantillaBloques],
    'plantilla_items.csv': [COLS.plantilla_items, plantillaItems],
  };
  const exportedAt = new Date();
  const manifest = {
    formato: ANALYSIS_FORMAT, version_formato: ANALYSIS_FORMAT_VERSION, app: 'preparacion-atletica', version_app: APP_VERSION,
    exportado_en: isoLocal(exportedAt.toISOString()),
    zona_horaria: (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || null; } catch { return null; } })(),
    intervalo: from || to ? { tipo: 'fechas', desde: from, hasta: to } : { tipo: 'historial_completo', desde: null, hasta: null },
    criterio_intervalo: 'Sesiones y actividades por su fecha local. Biblioteca de ejercicios y plantillas: siempre completas.',
    privacidad: includePrivate
      ? { molestias_y_notas_incluidas: true, nota: 'Incluye molestias, textos libres y todos los motivos de cambio.' }
      : { molestias_y_notas_incluidas: false, exclusion_voluntaria: true,
        nota: 'El usuario excluyó voluntariamente las molestias, los motivos «Molestia o dolor» y todos los textos libres. Su ausencia NO significa que no hubiera molestias. Un motivo vacío puede significar «sin motivo» o «excluido».',
        excluido: [
          'molestias.csv (vacía)',
          'notas de sesiones, series, actividades y cambios (incluidos los valores antes/ahora de las correcciones de notas)',
          'notas de omisiones, sustituciones y ejercicios añadidos',
          'lugar y condiciones del mar de las actividades',
          'motivos «Molestia o dolor» (código pain)',
          'descripciones de las plantillas y notas de bloques y ejercicios de las rutinas, en todas sus versiones (notas_rutina)',
          'notas de la biblioteca de ejercicios',
        ],
        conservado: 'Nombres de ejercicios, rutinas y bloques; estructura de bloques; todos los datos numéricos; fechas; estados; los demás motivos; disciplina de artes marciales.',
        limitaciones: 'Faltan las indicaciones escritas en las rutinas (p. ej. intensidad orientativa o criterios de ejecución) y cualquier contexto escrito por el usuario.' },
    sesiones_en_curso: 'No se exportan.',
    registros_eliminados: 'No se exportan. Solo quedan como entradas de cambios.csv (acciones eliminar_serie y quitar_ejercicio).',
    filas: Object.fromEntries(Object.entries(tables).map(([n, [, rows]]) => [n, rows.length])),
    documentacion: 'LEEME.md',
  };
  const files = [
    { name: 'LEEME.md', content: README + Object.entries(COLS).map(([t, cols]) => `- \`${t}.csv\`: ${cols.map(c => `\`${c}\``).join(', ')}`).join('\n') + '\n' },
    { name: 'manifiesto.json', content: JSON.stringify(manifest, null, 2) + '\n' },
    ...Object.entries(tables).map(([name, [cols, rows]]) => ({ name, content: toCSV(cols, rows) })),
  ];
  return { manifest, files, zip: createZip(files, exportedAt) };
}

// Filas de cambios.csv: una por campo modificado (y lado, en las series).
function changeRows(s, e, idx, { exMap, uidOf, priv, reasonOk }) {
  const kind = changeKind(e);
  const reasonCode = e.reason ?? e.detail?.reason ?? null;
  const okReason = reasonCode && reasonOk(reasonCode);
  const n = e.setNumber ?? e.detail?.setNumber ?? null;
  const seg = e.segId || (['edit-set', 'delete-set', 'add-set'].includes(e.type) ? e.itemId : null) || null;
  const hueco = e.itemId ? slotOf(e.itemId) : null;
  // Entradas anteriores a la v0.4.1: sin «kind» ni valores anteriores.
  const legacy = !e.kind;
  const plan = (s.plan?.blocks || []).flatMap(b => b.items).find(it => it.id === hueco);
  const exOfSeg = seg && String(seg).includes('>') ? String(seg).split('>')[1] : (s.added?.[hueco]?.exerciseId || plan?.exerciseId || null);
  const base = {
    cambio_id: e.id || `${s.id}:L${idx}`, sesion_id: s.id, fecha_hora: isoLocal(e.at), tipo: KIND_ES[kind], accion: ACTION_ES[e.type] || e.type,
    momento: e.phase === 'after' || (!e.phase && kind === 'correction') ? 'despues' : 'durante_sesion',
    hueco_id: hueco, tramo_id: seg, serie_n: n,
    serie_id: e.setUid || (seg && n != null ? uidOf.get(`${seg}#${n}`) || null : null),
    ejercicio_id: exOfSeg, ambito: null, lado: null, campo: null, unidad: null, antes: null, ahora: null,
    antes_registrado: legacy ? false : (NO_BEFORE.has(e.type) ? null : true), motivo_codigo: okReason ? reasonCode : null, motivo: okReason ? reasonText(reasonCode, kind) : null,
    nota: priv(e.note ?? e.detail?.note ?? null),
  };
  const rows = [];
  const add = (campo, unidad, antes, ahora, extra = {}) => rows.push({ ...base, campo, unidad, antes, ahora, ...extra });
  const b = e.before || {}, a = e.after ?? (legacy ? e.detail : null) ?? {};
  const scope = e.scope ?? a?.scope ?? null;
  const ambito = scope == null ? null : scope === 'all' ? 'series_pendientes' : `serie_${scope}`;
  switch (e.type) {
    case 'adjust':
      if (a && 'sets' in a) add('series', 'series', legacy ? null : setsVal(b.sets), setsVal(a.sets));
      if (a && 'restSec' in a) add('descanso_s', 's', legacy ? null : restVal(b.restSec), restVal(a.restSec));
      for (const [k, v] of Object.entries(a?.values || {})) add(colOf(k), FIELD_COLUMNS[k]?.[1] || null, legacy ? null : val(b.values?.[k]), val(v), { ambito });
      if (!rows.length) add(null, null, null, null);
      break;
    case 'substitute':
      add('ejercicio_id', null, e.before?.exerciseId ?? e.detail?.from ?? null, e.after?.exerciseId ?? e.detail?.exerciseId ?? null);
      break;
    case 'unsubstitute':
      add('ejercicio_id', null, e.before?.exerciseId ?? e.detail?.exerciseId ?? null, e.after?.exerciseId ?? plan?.exerciseId ?? null);
      break;
    case 'add-exercise': {
      add('ejercicio_id', null, null, a.exerciseId, { ejercicio_id: a.exerciseId });
      if (a.blockId) add('bloque_id', null, null, a.blockId, { ejercicio_id: a.exerciseId });
      if ('sets' in a && e.phase !== 'after') add('series', 'series', null, setsVal(a.sets), { ejercicio_id: a.exerciseId });
      if (a.restSec != null) add('descanso_s', 's', null, val(a.restSec), { ejercicio_id: a.exerciseId });
      for (const [k, v] of Object.entries(a.values || {})) add(colOf(k), FIELD_COLUMNS[k]?.[1] || null, null, val(v), { ejercicio_id: a.exerciseId });
      break;
    }
    case 'remove-exercise':
      add('ejercicio_id', null, b.exerciseId ?? null, null, { ejercicio_id: b.exerciseId ?? null });
      break;
    case 'edit-set': case 'delete-set': case 'add-set': {
      if (legacy) { add(null, null, null, null); break; }
      const bySide = rec => new Map((rec?.entries || []).map(x => [sideEs(x.side), x.values || {}]));
      const B = bySide(e.before), A = bySide(e.after);
      const sides = [...new Set([...B.keys(), ...A.keys()])];
      for (const side of sides) {
        const bv = B.get(side), av = A.get(side);
        const keys = [...new Set([...Object.keys(bv || {}), ...Object.keys(av || {})])];
        for (const k of keys) {
          const x = bv ? bv[k] ?? null : null, y = av ? av[k] ?? null : null;
          if (e.type === 'edit-set' && x === y && bv && av) continue;
          add(colOf(k), FIELD_COLUMNS[k]?.[1] || null, bv ? x : null, av ? y : null, { lado: side });
        }
      }
      const rb = e.before?.rir ?? null, ra = e.after?.rir ?? null;
      if (rb !== ra) add('rir', 'rep', rb, ra);
      if (!rows.length) add(null, null, null, null);
      break;
    }
    case 'edit-duration':
      if (legacy) { add('duracion_min', 'min', null, e.detail?.min ?? null); break; }
      add('duracion_min', 'min', e.before?.min ?? null, e.after?.min ?? null);
      if (!!e.before?.approx !== !!e.after?.approx) add('duracion_aproximada', null, !!e.before?.approx, !!e.after?.approx);
      break;
    case 'edit-rpe':
      add('rpe_sesion', '0-10', legacy ? null : e.before ?? null, legacy ? e.detail?.rpe ?? null : e.after ?? null);
      break;
    case 'edit-notes':
      add('notas', null, legacy ? null : priv(e.before), legacy ? null : priv(e.after));
      break;
    default:
      add(null, null, null, null);
  }
  return rows.map(r => ({ ...r, antes: typeof r.antes === 'boolean' ? String(r.antes) : r.antes, ahora: typeof r.ahora === 'boolean' ? String(r.ahora) : r.ahora }));
}

const METRIC_COLS = METRIC_FIELDS.map(colOf);
export const COLS = {
  sesiones: ['sesion_id', 'fecha', 'inicio', 'fin', 'estado', 'duracion_min', 'duracion_aproximada', 'duracion_origen', 'rpe_sesion',
    'plantilla_id', 'plantilla_version_id', 'plantilla_version', 'plantilla_nombre', 'estado_plan_al_empezar', 'corregida', 'corregida_en', 'notas'],
  bloques: ['sesion_id', 'bloque_id', 'orden', 'nombre', 'tipo', 'rondas', 'intervalo_s', 'trabajo_s', 'recuperacion_s', 'duracion_min', 'opcional', 'notas_rutina'],
  previsto: ['sesion_id', 'hueco_id', 'bloque_id', 'orden', 'origen', 'ejercicio_original_id', 'campos', 'opcional',
    'series_original', 'descanso_original_min_s', 'descanso_original_max_s', 'series_final', 'modo_libre', 'descanso_final_min_s', 'descanso_final_max_s',
    'ajustado', 'omitido', 'omision_motivo_codigo', 'omision_motivo', 'omision_nota',
    'sustituto_final_id', 'sustitucion_motivo_codigo', 'sustitucion_motivo', 'sustitucion_nota', 'notas_rutina'],
  objetivos_series: ['sesion_id', 'hueco_id', 'tramo_id', 'ejercicio_id', 'serie_n', 'campo', 'unidad', 'en_plan_original', 'en_plan_final',
    'original_min', 'original_max', 'ajustado_min', 'ajustado_max', 'modificado'],
  series: ['registro_id', 'serie_id', 'sesion_id', 'hueco_id', 'tramo_id', 'bloque_id', 'ejercicio_id', 'serie_n', 'lado',
    'es_sustituto', 'es_anadido', 'anadida_despues', 'tipo_carga', ...METRIC_COLS, 'rir',
    'descanso_real_s', 'descanso_real_exacto', 'descanso_previsto_min_s', 'descanso_previsto_max_s', 'completada_en', 'nota'],
  cambios: ['cambio_id', 'sesion_id', 'fecha_hora', 'tipo', 'accion', 'momento', 'hueco_id', 'tramo_id', 'serie_n', 'serie_id', 'ejercicio_id',
    'ambito', 'lado', 'campo', 'unidad', 'antes', 'ahora', 'antes_registrado', 'motivo_codigo', 'motivo', 'nota'],
  ejercicios_anadidos: ['sesion_id', 'hueco_id', 'ejercicio_id', 'momento', 'bloque_id', 'anadido_en'],
  actividades: ['actividad_id', 'fecha', 'hora', 'deporte_id', 'deporte_nombre', 'deporte_personalizado', 'tipo', 'duracion_min', 'duracion_aproximada',
    'rpe', 'fc_media_ppm', 'lugar', 'ola_cara_m', 'olas_n', 'condiciones_mar', 'valoracion_tecnica_1a5', 'practica', 'disciplina',
    'distancia_km', 'ritmo_s_km', 'desnivel_positivo_m', 'distancia_m', 'medio_agua',
    'ritmo_calculado_s_km', 'distancia_calculada_km', 'velocidad_calculada_kmh', 'ritmo_100m_calculado_s', 'calculados_aproximados',
    'corregida', 'registrada_en', 'notas'],
  molestias: ['molestia_id', 'fecha', 'sesion_id', 'hueco_id', 'ejercicio_id', 'contexto', 'descripcion', 'registrada_en'],
  ejercicios: ['ejercicio_id', 'nombre', 'nombre_en', 'categoria', 'material', 'campos', 'campos_opcionales', 'unilateral', 'tipo_carga', 'origen', 'notas'],
  plantillas: ['plantilla_version_id', 'plantilla_id', 'version', 'nombre', 'descripcion', 'es_version_actual', 'importada_en', 'notas_rutina'],
  plantilla_bloques: ['plantilla_version_id', 'bloque_id', 'orden', 'nombre', 'tipo', 'rondas', 'intervalo_s', 'trabajo_s', 'recuperacion_s', 'duracion_min', 'opcional', 'notas_rutina'],
  plantilla_items: ['plantilla_version_id', 'bloque_id', 'hueco_id', 'orden', 'ejercicio_id', 'series', 'campos', 'descanso_min_s', 'descanso_max_s', 'opcional',
    ...[...METRIC_FIELDS, 'rir'].flatMap(k => [`obj_${colOf(k)}_min`, `obj_${colOf(k)}_max`]), 'notas_rutina'],
};

export { ACTIVITY_TYPES };

// Deportes, actividades y escala de esfuerzo.
//
// SportActivity (almacén 'sportActivities'):
//   { id, date: 'YYYY-MM-DD', time: 'HH:MM'|null, sport, sportName,
//     durationMin, durationApprox, type: null|'training'|'competition'|'recreational'|'commute',
//     rpe: null|0..10, hrAvg: null|ppm, notes, metrics: { ...según el deporte },
//     log: [{ at, type, detail }], createdAt, updatedAt }
// Datos ausentes = null (nunca 0). Solo se guardan los datos introducidos; los
// derivados (ritmo, velocidad…) se calculan al mostrarlos.
// Carga de entrenamiento (futuro): método de Foster, RPE de sesión × minutos.

import { getAll, getMeta, setMeta, put, newId, nowISO } from './db.js';

// Escala CR-10 del RPE de sesión (Foster et al., 2001). En la escala original
// 6, 8 y 9 no tienen etiqueta propia.
export const RPE_SCALE = [
  'Reposo', 'Muy, muy fácil', 'Fácil', 'Moderado', 'Algo duro', 'Duro',
  'Entre duro y muy duro', 'Muy duro', 'Entre muy duro y máximo', 'Entre muy duro y máximo', 'Máximo',
];

export const ACTIVITY_TYPES = {
  training: 'Entrenamiento', competition: 'Competición', recreational: 'Recreativa', commute: 'Desplazamiento',
};

// Métricas: kind 'text' | 'number' | 'int' | 'choice' | 'rating' | 'pace'
export const METRICS = {
  location:       { label: 'Lugar', kind: 'text' },
  waveHeight:     { label: 'Tamaño de ola (cara, m)', kind: 'number', step: 0.1, unit: 'm' },
  waves:          { label: 'Olas cogidas', kind: 'int' },
  seaConditions:  { label: 'Condiciones del mar', kind: 'text' },
  techRating:     { label: 'Rendimiento técnico (1–5)', kind: 'rating', max: 5 },
  practice:       { label: 'Tipo de práctica', kind: 'choice', options: { technique: 'Técnica', pumping: 'Bombeo', turns: 'Giros', bowl: 'Bowl', free: 'Libre' } },
  distanceKm:     { label: 'Distancia (km)', kind: 'number', step: 0.01, unit: 'km' },
  paceSecPerKm:   { label: 'Ritmo medio (min/km)', kind: 'pace' },
  elevationM:     { label: 'Desnivel positivo (m)', kind: 'int', unit: 'm' },
  distanceM:      { label: 'Distancia (m)', kind: 'int', unit: 'm' },
  water:          { label: 'Medio', kind: 'choice', options: { pool: 'Piscina', open: 'Aguas abiertas' } },
  discipline:     { label: 'Disciplina', kind: 'text' },
};

export const BUILTIN_SPORTS = [
  { id: 'surf', name: 'Surf', metrics: ['location', 'waveHeight', 'waves', 'seaConditions', 'techRating'] },
  { id: 'surfskate', name: 'Surfskate', metrics: ['location', 'practice'] },
  { id: 'running', name: 'Running', metrics: ['distanceKm', 'paceSecPerKm', 'elevationM'], derived: 'running' },
  { id: 'cycling', name: 'Ciclismo', metrics: ['distanceKm', 'elevationM'], derived: 'speed' },
  { id: 'swimming', name: 'Natación', metrics: ['distanceM', 'water'], derived: 'swimPace' },
  { id: 'tennis', name: 'Tenis', metrics: [] },
  { id: 'padel', name: 'Pádel', metrics: [] },
  { id: 'basketball', name: 'Baloncesto', metrics: [] },
  { id: 'football', name: 'Fútbol', metrics: [] },
  { id: 'volleyball', name: 'Vóley', metrics: [] },
  { id: 'martial-arts', name: 'Artes marciales', metrics: ['discipline'] },
  { id: 'ski', name: 'Esquí', metrics: ['location'] },
  { id: 'snowboard', name: 'Snowboard', metrics: ['location'] },
];

export const GYM = { id: 'gym', name: 'Gimnasio' };
export const DEFAULT_SLOTS = ['surf', 'running', 'cycling', 'surfskate', 'padel', 'tennis'];

export async function allSports() {
  const custom = await getMeta('customSports', []);
  return [...BUILTIN_SPORTS, ...custom.map(c => ({ ...c, metrics: ['distanceKm'], custom: true }))];
}

export async function sportById(id) {
  return (await allSports()).find(s => s.id === id) || { id, name: id, metrics: [] };
}

export async function addCustomSport(name) {
  const clean = name.trim();
  if (!clean) throw new Error('Escribe el nombre del deporte.');
  const custom = await getMeta('customSports', []);
  const all = await allSports();
  const existing = all.find(s => s.name.toLowerCase() === clean.toLowerCase());
  if (existing) return existing;
  const base = 'custom-' + (clean.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'deporte');
  let id = base, i = 2;
  while (all.some(s => s.id === id)) id = `${base}-${i++}`;
  const sport = { id, name: clean, createdAt: nowISO() };
  await setMeta('customSports', [...custom, sport]);
  return { ...sport, metrics: ['distanceKm'], custom: true };
}

// --- Botones de deportes habituales, estables -----------------------------------------
// Los 6 botones no se reordenan. Un deporte entra solo si en los últimos 60 días se ha
// practicado al menos 2 veces más que el menos usado de los seis, y ocupa su hueco.

export async function quickSlots() {
  return getMeta('sportSlots', DEFAULT_SLOTS);
}

export async function updateSlotsAfter(sportId) {
  const slots = [...await quickSlots()];
  if (slots.includes(sportId)) return slots;
  const since = new Date(Date.now() - 60 * 86400000).toISOString().slice(0, 10);
  const acts = (await getAll('sportActivities')).filter(a => a.date >= since);
  const count = id => acts.filter(a => a.sport === id).length;
  const lastUse = id => acts.filter(a => a.sport === id).map(a => a.date).sort().pop() || '';
  let weakest = 0;
  for (let i = 1; i < slots.length; i++) {
    const a = slots[i], b = slots[weakest];
    if (count(a) < count(b) || (count(a) === count(b) && lastUse(a) < lastUse(b))) weakest = i;
  }
  if (count(sportId) >= count(slots[weakest]) + 2) {
    slots[weakest] = sportId;
    await setMeta('sportSlots', slots);
  }
  return slots;
}

// --- Actividades -------------------------------------------------------------------------

export async function saveActivity(data, existing = null) {
  const at = nowISO();
  const rec = {
    ...(existing || {}),
    ...data,
    id: existing?.id || newId(),
    createdAt: existing?.createdAt || at,
    updatedAt: at,
    log: [...(existing?.log || []), { at, type: existing ? 'edit' : 'create' }],
  };
  await put('sportActivities', rec);
  if (!existing) await updateSlotsAfter(rec.sport);
  return rec;
}

// --- Cálculos derivados (solo para mostrar; no se guardan) ---------------------------------

export function derivedMetrics(sport, act) {
  const m = act.metrics || {};
  const min = act.durationMin;
  const approx = !!act.durationApprox;
  const out = {};
  if (!min || min <= 0) return out;
  if (sport.derived === 'running') {
    if (m.distanceKm > 0 && m.paceSecPerKm == null) out.paceSecPerKm = { value: (min * 60) / m.distanceKm, approx };
    if (m.paceSecPerKm > 0 && m.distanceKm == null) out.distanceKm = { value: (min * 60) / m.paceSecPerKm, approx };
  }
  if (sport.derived === 'speed' && m.distanceKm > 0) out.speedKmh = { value: m.distanceKm / (min / 60), approx };
  if (sport.derived === 'swimPace' && m.distanceM > 0) out.pace100 = { value: (min * 60) / (m.distanceM / 100), approx };
  return out;
}

// Aviso (sin modificar nada) si duración, distancia y ritmo introducidos a mano no cuadran.
// Tolerancia: 5 % con duración exacta, 15 % si es aproximada.
export function consistencyWarning(sport, act) {
  const m = act.metrics || {};
  const min = act.durationMin;
  if (sport?.derived !== 'running' || !(min > 0) || !(m.distanceKm > 0) || !(m.paceSecPerKm > 0)) return null;
  const expected = (m.distanceKm * m.paceSecPerKm) / 60;
  const tol = act.durationApprox ? 0.15 : 0.05;
  if (Math.abs(min - expected) / expected <= tol) return null;
  const km = (Math.round(m.distanceKm * 100) / 100).toLocaleString('es-ES');
  return `Duración, distancia y ritmo no cuadran: ${km} km a ${formatPace(m.paceSecPerKm)} min/km son unos ${formatDuration(expected)}, y has indicado ${formatDuration(min)}. Si hubo pausas, el ritmo medio del reloj puede no incluirlas. No se ha cambiado ningún dato.`;
}

export function formatPace(sec) {
  if (sec == null || !Number.isFinite(sec)) return '—';
  const s = Math.round(sec);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export function parsePace(text) {
  const t = String(text || '').trim();
  if (!t) return null;
  const m = t.match(/^(\d{1,2})[:.,'](\d{2})$/);
  if (m) return Number(m[2]) < 60 ? Number(m[1]) * 60 + Number(m[2]) : NaN;
  // Solo minutos enteros («5» = 5:00). «5,5» es ambiguo (¿5:05?, ¿5:50?): no se acepta.
  if (/^\d{1,2}$/.test(t)) return Number(t) > 0 ? Number(t) * 60 : NaN;
  return NaN;
}

export function formatDuration(min) {
  if (min == null) return '—';
  const m = Math.round(min);
  const h = Math.floor(m / 60);
  return h ? `${h} h ${String(m % 60).padStart(2, '0')} min` : `${m} min`;
}

// Duración de una sesión de gimnasio: la corregida si existe; si no, inicio → fin.
export function sessionDuration(s) {
  if (s.durationMin != null) return { min: s.durationMin, approx: !!s.durationApprox };
  if (!s.startedAt || !s.endedAt) return { min: null, approx: false };
  return { min: Math.max(1, Math.round((new Date(s.endedAt) - new Date(s.startedAt)) / 60000)), approx: false };
}

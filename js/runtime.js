// Estado global de la sesión activa, independiente de la pantalla en la que estés:
//  - un único reloj (cada 0,5 s) que mantiene el cronómetro de descanso, sus señales
//    sonoras y visuales, y el aviso de «sesión en curso» en cualquier pantalla;
//  - la pantalla encendida (opcional) mientras haya una sesión en curso.

import { getMeta } from './db.js';
import { activeSession, restStatus, updateRest } from './session.js';

let cache = null;
let settings = { keepOn: false, soundInSilent: false };
const listeners = new Set();
const fired = new Set();     // señales ya emitidas en esta apertura de la app
const seen = new Set();      // descansos ya vistos (para no sonar al reabrir con retraso)
let timer = null;

export function current() { return cache; }
export function onTick(fn) { listeners.add(fn); return () => listeners.delete(fn); }

export async function refresh() {
  try {
    cache = await activeSession();
    settings = { keepOn: await getMeta('keepScreenOn', false), soundInSilent: await getMeta('soundInSilent', false) };
  } catch { cache = null; }
  applyWakeLock(!!cache && settings.keepOn);
  tick();
}

export function start() {
  if (timer) return;
  window.addEventListener('pfa-session-changed', refresh);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refresh(); });
  // Cualquier toque habilita el audio (iOS solo lo permite tras un gesto del usuario).
  document.addEventListener('pointerdown', unlockAudio, { capture: true });
  refresh();
  timer = setInterval(tick, 500);
}

// Fase del descanso: 'counting' (antes del mínimo), 'min' (mínimo cumplido),
// 'max' (máximo superado). Sin máximo, al cumplir el mínimo pasa a 'max'.
export function restPhase(rest, now = Date.now()) {
  const st = restStatus(rest, now);
  if (!st) return null;
  let phase = 'counting';
  if (st.remaining <= 0) phase = st.toMax != null && st.toMax > 0 ? 'min' : 'max';
  return { ...st, phase };
}

const LATE_SEC = 10; // si la señal llega con más de 10 s de retraso (app en segundo plano), solo aviso visual

function tick() {
  const s = cache;
  const rest = s?.rest || null;
  let st = null;
  if (rest) {
    const key = `${s.id}:${rest.realStart}`;
    st = restPhase(rest);
    const firstSeen = !seen.has(key);
    seen.add(key);
    if (!st.paused) {
      if (st.remaining <= 0 && !rest.signaledMin && !fired.has(key + ':min')) {
        fired.add(key + ':min');
        const late = firstSeen || -st.remaining > LATE_SEC;
        signal('min', !late);
        updateRest(s.id, r => { r.signaledMin = true; }).catch(() => {});
      }
      const maxReached = st.toMax != null ? st.toMax <= 0 : false;
      if (maxReached && !rest.signaledMax && !fired.has(key + ':max')) {
        fired.add(key + ':max');
        const late = firstSeen || -st.toMax > LATE_SEC;
        signal('max', !late);
        updateRest(s.id, r => { r.signaledMax = true; }).catch(() => {});
      }
    }
  }
  document.body.dataset.rest = st ? st.phase : '';
  for (const fn of listeners) { try { fn(s, st); } catch (e) { console.error(e); } }
}

// --- Señales ------------------------------------------------------------------------

function signal(kind, withSound) {
  document.body.classList.remove('rest-flash-min', 'rest-flash-max');
  void document.body.offsetWidth; // reinicia la animación
  document.body.classList.add(`rest-flash-${kind}`);
  setTimeout(() => document.body.classList.remove(`rest-flash-${kind}`), 2600);
  if (withSound) beep(kind);
}

let audioCtx = null;
export function unlockAudio() {
  try {
    audioCtx ||= new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
  } catch { audioCtx = null; }
}

export function beep(kind) {
  if (!audioCtx) return;
  // Experimental: en Safari, 'playback' permite sonar con el interruptor de silencio,
  // pero puede pausar la música de otras apps. Solo si el usuario lo activa.
  const session = navigator.audioSession;
  const useSession = settings.soundInSilent && session && 'type' in session;
  try { if (useSession) session.type = 'playback'; } catch {}
  try {
    if (audioCtx.state === 'suspended') audioCtx.resume();
    const tones = kind === 'max' ? [[880, 0, .22], [880, .32, .22], [988, .64, .45]] : [[660, 0, .18], [880, .24, .3]];
    const t0 = audioCtx.currentTime + 0.03;
    for (const [f, startAt, dur] of tones) {
      const o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.type = 'sine'; o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t0 + startAt);
      g.gain.exponentialRampToValueAtTime(0.5, t0 + startAt + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + startAt + dur);
      o.connect(g); g.connect(audioCtx.destination);
      o.start(t0 + startAt); o.stop(t0 + startAt + dur + 0.05);
    }
  } catch {}
  if (useSession) setTimeout(() => { try { session.type = 'auto'; } catch {} }, 1600);
}

export const audioSessionSupported = () => !!(navigator.audioSession && 'type' in navigator.audioSession);

// --- Pantalla encendida ------------------------------------------------------------------

let wakeLock = null;
async function applyWakeLock(on) {
  try {
    if (on && 'wakeLock' in navigator && document.visibilityState === 'visible') {
      if (!wakeLock) { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => { wakeLock = null; }); }
    } else if (!on && wakeLock) { await wakeLock.release(); wakeLock = null; }
  } catch { wakeLock = null; }
}
export const wakeLockSupported = () => 'wakeLock' in navigator;
export const isWakeLockActive = () => !!wakeLock;

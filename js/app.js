import { APP_VERSION, SCHEMA_VERSION } from './config.js';
import { openDB, getMeta, setMeta, previewImport, applyImport, clearAllData, listSnapshots, del, readAllData, countData, nowISO, setVersionChangeHandler } from './db.js';
import { buildExport, exportFileName, exportToBlob, markExported, validateImport, createSnapshot, totalRecords } from './backup.js';
import { el, toast, sheet, confirmSheet, formatDate, daysSince, formatBytes } from './ui.js';
import { renderEntrenar, renderSesion, leaveSessionView, importInput } from './train.js';
import * as runtime from './runtime.js';
import { renderHistorial, renderSesionDetalle, renderActividad } from './history.js';
import { activeSession } from './session.js';
import { getAll } from './db.js';
import { analysisSection } from './analysis-ui.js';

const STORE_LABELS = {
  meta: 'Ajustes de la app',
  exercises: 'Ejercicios',
  templates: 'Plantillas',
  templateVersions: 'Versiones de plantilla',
  sessions: 'Sesiones',
  sets: 'Series',
  cardioIntervals: 'Intervalos de cardio',
  wellness: 'Registros de bienestar',
  sportActivities: 'Actividades deportivas',
  assessments: 'Pruebas',
};

const DEFAULT_PLAN = { status: 'paused', changedAt: null, history: [] };

const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

const view = () => document.getElementById('view');

// --- Navegación -----------------------------------------------------------

const routes = {
  inicio: () => renderInicio(),
  entrenar: () => renderEntrenar(render),
  sesion: (id) => renderSesion(id, render),
  historial: (p, p2, q) => p === 'sesion' ? renderSesionDetalle(p2, render)
    : p === 'actividad' ? renderActividad(p2, render)
    : p === 'nueva' ? renderActividad(null, render, q)
    : renderHistorial(render),
  ajustes: () => renderAjustes(),
};
const TAB_OF = { sesion: 'entrenar' };

function currentRoute() {
  const raw = location.hash.replace(/^#\/?/, '');
  const [path, qs] = raw.split('?');
  const parts = path.split('/');
  if (!routes[parts[0]]) return { name: 'inicio', query: {} };
  return { name: parts[0], param: parts[1], param2: parts[2], query: Object.fromEntries(new URLSearchParams(qs || '')) };
}

let lastRoute = null;
async function render(keepScroll = false) {
  const r = currentRoute();
  const key = r.name + '/' + (r.param || '') + '/' + (r.param2 || '');
  if (lastRoute !== key && r.name !== 'sesion') leaveSessionView();
  const same = lastRoute === key;
  lastRoute = key;
  const y = window.scrollY;
  document.body.classList.toggle('in-session', r.name === 'sesion');
  updateActiveBanner(runtime.current(), null);
  const tab = TAB_OF[r.name] || r.name;
  document.querySelectorAll('.tabbar a').forEach(a => a.setAttribute('aria-current', a.dataset.route === tab ? 'page' : 'false'));
  try {
    const node = await routes[r.name](r.param, r.param2, r.query);
    view().replaceChildren(node);
    if (keepScroll === true && same) window.scrollTo(0, y);
  } catch (e) {
    console.error(e);
    view().replaceChildren(errorCard(e));
  }
}

function errorCard(e) {
  return el('section', { class: 'card danger-card' },
    el('h2', {}, 'No se pudieron leer los datos'),
    el('p', {}, friendlyError(e)),
    el('p', { class: 'muted' }, 'No se ha borrado nada. Prueba a cerrar y volver a abrir la app.'));
}

function friendlyError(e) {
  const name = e?.name || '';
  if (name === 'QuotaExceededError') return 'No queda espacio de almacenamiento para la app. Libera espacio en el teléfono.';
  return e?.message || String(e);
}

async function guarded(fn) {
  try { await fn(); }
  catch (e) { console.error(e); toast(friendlyError(e), 'error'); }
}

// --- Componentes comunes -------------------------------------------------------

function pageHeader(title, subtitle) {
  return el('header', { class: 'page-header' }, el('h1', {}, title), subtitle && el('p', { class: 'muted' }, subtitle));
}

function statusPill(plan) {
  const active = plan.status === 'active';
  return el('span', { class: `pill ${active ? 'ok' : 'warn'}` }, active ? 'Activo' : 'En pausa');
}

function iconPause() {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 48 48'); svg.setAttribute('class', 'big-icon'); svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = '<circle cx="24" cy="24" r="22" fill="none" stroke="currentColor" stroke-width="3"/><rect x="16" y="14" width="5" height="20" rx="2" fill="currentColor"/><rect x="27" y="14" width="5" height="20" rx="2" fill="currentColor"/>';
  return svg;
}

function iconPlay() {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 48 48'); svg.setAttribute('class', 'big-icon'); svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = '<circle cx="24" cy="24" r="22" fill="none" stroke="currentColor" stroke-width="3"/><path d="M19 14 L34 24 L19 34 Z" fill="currentColor"/>';
  return svg;
}

function backupStatusText(lastExportAt) {
  const d = daysSince(lastExportAt);
  if (d == null) return 'Todavía no has guardado ninguna copia fuera de la app.';
  if (d === 0) return `Última copia: hoy (${formatDate(lastExportAt)}).`;
  if (d === 1) return 'Última copia: ayer.';
  return `Última copia: hace ${d} días.`;
}

// --- Inicio ----------------------------------------------------------------

async function renderInicio() {
  const plan = await getMeta('planState', DEFAULT_PLAN);
  const lastExportAt = await getMeta('lastExportAt');
  const counts = countData(await readAllData());
  const hasData = totalRecords(counts) > 0;
  const active = plan.status === 'active';

  const planCard = el('section', { class: `card plan-card ${active ? 'is-active' : 'is-paused'}` },
    el('div', { class: 'plan-top' }, active ? iconPlay() : iconPause(),
      el('div', {}, el('p', { class: 'eyebrow' }, 'Programa'), statusPill(plan))),
    active
      ? el('p', {}, `Activado el ${formatDate(plan.changedAt, false)}.`)
      : el('p', {}, 'El programa está en pausa. La app no te propondrá sesiones, pruebas ni ejercicios de impacto hasta que tú lo actives.'),
    el('a', { class: 'btn ghost', href: '#/ajustes/plan' }, 'Gestionar el plan'),
  );

  const nodes = [pageHeader('Preparación atlética')];
  const current = await activeSession();
  if (current) {
    nodes.push(el('section', { class: 'card accent-card' },
      el('p', { class: 'eyebrow' }, 'Sesión en curso'),
      el('h2', {}, current.templateName || 'Sesión libre'),
      el('p', { class: 'muted' }, `Empezada ${formatDate(current.startedAt)}`),
      el('a', { class: 'btn primary', href: `#/sesion/${current.id}`, id: 'btn-resume' }, 'Continuar sesión')));
  }
  nodes.push(planCard);
  if (active && !current) nodes.push(el('a', { class: 'btn primary', href: '#/entrenar' }, 'Entrenar'));

  if (isIOS && !isStandalone()) {
    nodes.push(el('section', { class: 'card warn-card' },
      el('h2', {}, 'Estás usando la app dentro de Safari'),
      el('p', {}, 'En iPhone, la app instalada y Safari guardan los datos por separado. Para entrenar, instálala: botón Compartir → «Añadir a pantalla de inicio», y usa siempre el icono.')));
  }

  const d = daysSince(lastExportAt);
  const needsBackup = hasData && (d == null || d >= 7);
  nodes.push(el('section', { class: `card ${needsBackup ? 'warn-card' : ''}` },
    el('h2', {}, 'Copia de seguridad'),
    el('p', {}, backupStatusText(lastExportAt)),
    el('button', { class: 'btn primary', onclick: () => guarded(doExport) }, 'Crear copia ahora')));

  const done = (await getAll('sessions')).filter(x => x.status === 'complete').sort((a, b) => (b.startedAt || '').localeCompare(a.startedAt || ''));
  if (done[0]) nodes.push(el('p', { class: 'muted note' }, `Última sesión: ${done[0].templateName || 'Sesión libre'} · ${formatDate(done[0].startedAt, false)}`));

  return el('div', { class: 'stack' }, nodes);
}

// --- Ajustes ---------------------------------------------------------------

async function renderAjustes() {
  const plan = await getMeta('planState', DEFAULT_PLAN);
  const lastExportAt = await getMeta('lastExportAt');
  const data = await readAllData();
  const counts = countData(data);
  const snaps = await listSnapshots();

  const sections = [pageHeader('Ajustes')];

  // Plan
  const active = plan.status === 'active';
  sections.push(el('section', { class: 'card', id: 'plan' },
    el('div', { class: 'row' }, el('h2', {}, 'Plan de entrenamiento'), statusPill(plan)),
    el('p', { class: 'muted' }, 'Activar o pausar el plan es una decisión tuya. La app no valora si estás recuperado.'),
    el('button', { class: `btn ${active ? 'ghost' : 'primary'}`, id: 'btn-plan', onclick: () => guarded(() => togglePlan(plan)) },
      active ? 'Pausar el plan' : 'Activar el plan'),
    plan.history.length ? el('details', {},
      el('summary', {}, 'Historial de cambios'),
      el('ul', { class: 'plain' }, plan.history.slice().reverse().map(h =>
        el('li', {}, `${h.status === 'active' ? 'Activado' : 'Pausado'} · ${formatDate(h.at)}`)))) : null,
  ));

  // Durante la sesión
  const autoRest = await getMeta('autoRest', true);
  const keepOn = await getMeta('keepScreenOn', false);
  const toggle = (id, label, help, value, key) => el('label', { class: 'switch-row' },
    el('span', {}, el('strong', {}, label), el('br'), el('span', { class: 'muted small-text' }, help)),
    el('input', { type: 'checkbox', class: 'switch', id, checked: value, onchange: async (e) => { await setMeta(key, e.target.checked); runtime.refresh(); toast('Guardado'); } }));
  sections.push(el('section', { class: 'card', id: 'sesion' },
    el('h2', {}, 'Durante la sesión'),
    toggle('set-autorest', 'Cronómetro de descanso automático', 'Empieza al confirmar cada serie, si hay descanso previsto.', autoRest, 'autoRest'),
    toggle('set-keepon', 'Mantener la pantalla encendida', runtime.wakeLockSupported() ? 'Solo mientras hay una sesión en curso. Gasta más batería.' : 'Este navegador no lo permite.', keepOn, 'keepScreenOn'),
    el('p', { class: 'muted small-text' }, 'El aviso sonoro del descanso solo suena con la app abierta en pantalla y sin el modo silencio. El aviso visual funciona siempre.')));

  // Rutinas
  const tpls = data.templates.filter(t => !t.archived).sort((a, b) => String(a.name).localeCompare(String(b.name), 'es'));
  const tplInput = importInput(render);
  sections.push(el('section', { class: 'card', id: 'rutinas' },
    el('h2', {}, 'Rutinas'),
    tpls.length ? el('ul', { class: 'kv' }, tpls.map(t => el('li', {}, el('span', {}, t.name), el('strong', {}, `versión ${t.currentVersion}`))))
      : el('p', { class: 'muted' }, 'Todavía no has importado ninguna rutina.'),
    el('p', { class: 'muted' }, `${data.exercises.length} ejercicios guardados. Al importar una rutina que ya existe se crea una versión nueva; las anteriores y tu historial se conservan.`),
    el('button', { class: 'btn', id: 'btn-import-tpl-settings', onclick: () => tplInput.click() }, 'Importar rutinas'), tplInput));

  // Copias
  const fileInput = el('input', { type: 'file', accept: '.json,application/json', class: 'hidden', id: 'import-input',
    onchange: (e) => guarded(() => handleImportFile(e.target)) });
  sections.push(el('section', { class: 'card', id: 'copias' },
    el('h2', {}, 'Copias de seguridad'),
    el('p', {}, backupStatusText(lastExportAt)),
    el('p', { class: 'muted' }, 'Guarda la copia en Archivos o iCloud Drive. Es la única protección si pierdes el móvil o se borran los datos de la app.'),
    el('div', { class: 'btn-col' },
      el('button', { class: 'btn primary', id: 'btn-export', onclick: () => guarded(doExport) }, 'Crear copia'),
      el('button', { class: 'btn', id: 'btn-import', onclick: () => fileInput.click() }, 'Importar copia')),
    fileInput,
    el('details', {},
      el('summary', {}, 'Contenido actual'),
      countsList(counts, true)),
  ));

  // Exportación para análisis (separada de la copia de seguridad)
  sections.push(analysisSection());

  // Copias internas
  sections.push(el('section', { class: 'card', id: 'internas' },
    el('h2', {}, 'Copias internas'),
    el('p', { class: 'muted' }, 'La app guarda una copia automática antes de importar, restaurar o borrar. Están en este mismo teléfono: sirven para deshacer errores, no sustituyen a las copias en Archivos.'),
    snaps.length
      ? el('ul', { class: 'snap-list' }, snaps.map(s => el('li', { class: 'snap' },
          el('div', {}, el('strong', {}, s.reason), el('br'),
            el('span', { class: 'muted' }, `${formatDate(s.createdAt)} · ${totalRecords(s.counts)} registros`)),
          el('div', { class: 'snap-actions' },
            el('button', { class: 'btn small', onclick: () => guarded(() => restoreSnapshot(s)) }, 'Restaurar'),
            el('button', { class: 'btn small ghost', onclick: () => guarded(() => deleteSnapshot(s)) }, 'Eliminar')))))
      : el('p', {}, 'No hay copias internas.'),
    el('button', { class: 'btn ghost', onclick: () => guarded(async () => { await createSnapshot('Copia manual', false); toast('Copia interna creada'); render(); }) }, 'Crear copia interna ahora'),
  ));

  // Almacenamiento
  sections.push(await storageSection());

  // Borrar
  sections.push(el('section', { class: 'card danger-card', id: 'borrar' },
    el('h2', {}, 'Borrar todos los datos'),
    el('p', { class: 'muted' }, 'Elimina sesiones, series, rutinas, ejercicios y ajustes de esta app. No afecta a otras apps.'),
    el('button', { class: 'btn danger', id: 'btn-wipe', onclick: () => guarded(() => wipeFlow(counts)) }, 'Borrar todos los datos…')));

  // Acerca de
  sections.push(el('section', { class: 'card', id: 'acerca' },
    el('h2', {}, 'Acerca de'),
    el('p', {}, `Versión ${APP_VERSION} · formato de datos ${SCHEMA_VERSION}`),
    el('p', { class: 'muted' }, 'Tus datos se guardan solo en este dispositivo. La app no envía nada a internet, no usa analítica y funciona sin conexión.'),
    el('button', { class: 'btn ghost', onclick: () => guarded(checkForUpdate) }, 'Buscar actualización')));

  return el('div', { class: 'stack' }, sections);
}

function countsList(counts, showZeros = false) {
  const items = Object.entries(counts).filter(([k, n]) => k !== 'meta' && (showZeros || n > 0));
  if (!items.length) return el('p', { class: 'muted' }, 'Sin registros.');
  return el('ul', { class: 'kv' }, items.map(([k, n]) => el('li', {}, el('span', {}, STORE_LABELS[k] || k), el('strong', {}, n))));
}

// --- Plan ------------------------------------------------------------------

async function togglePlan(plan) {
  const activating = plan.status !== 'active';
  const ok = await confirmSheet(
    activating ? 'Activar el plan' : 'Pausar el plan',
    activating
      ? 'Al activarlo, la app empezará a mostrarte las sesiones del programa. Es una decisión tuya: la app no evalúa si estás recuperado ni sustituye la valoración de un profesional.'
      : 'La app dejará de proponerte sesiones del programa. Tus registros se conservan.',
    activating ? 'Activar' : 'Pausar');
  if (!ok) return;
  const at = nowISO();
  const status = activating ? 'active' : 'paused';
  await setMeta('planState', { status, changedAt: at, history: [...plan.history, { status, at }] });
  toast(activating ? 'Plan activado' : 'Plan en pausa');
  render();
}

// --- Exportar ----------------------------------------------------------------

async function doExport() {
  const exp = await buildExport();
  const name = exportFileName();
  const blob = exportToBlob(exp);
  const file = new File([blob], name, { type: 'application/json' });
  const canShare = !!(navigator.canShare && navigator.canShare({ files: [file] }));

  const content = el('div', {},
    el('p', {}, `Copia preparada con ${totalRecords(exp.counts)} registros.`),
    el('p', { class: 'muted small' }, name),
    el('p', { class: 'muted' }, canShare
      ? 'Pulsa «Guardar en Archivos» y elige una carpeta (por ejemplo, iCloud Drive).'
      : 'Se descargará un archivo .json. Guárdalo en un lugar seguro.'));

  const actions = [{ label: 'Cerrar', kind: 'ghost', value: null }];
  if (canShare) actions.push({
    label: 'Guardar en Archivos', kind: 'primary', id: 'btn-share',
    onClick: async () => {
      try {
        await navigator.share({ files: [file], title: 'Copia de Preparación atlética' });
        await markExported(); toast('Copia guardada'); render(); return true;
      } catch (e) {
        if (e.name === 'AbortError') return false;
        toast('No se pudo abrir el menú de compartir. Usa «Descargar».', 'error'); return false;
      }
    },
  });
  actions.push({
    label: 'Descargar', kind: canShare ? '' : 'primary', id: 'btn-download',
    onClick: async () => {
      const url = URL.createObjectURL(blob);
      const a = el('a', { href: url, download: name });
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      await markExported(); toast('Copia descargada'); render(); return true;
    },
  });
  await sheet({ title: 'Copia de seguridad', content, actions });
}

// --- Importar ----------------------------------------------------------------

async function handleImportFile(input) {
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  const text = await file.text();
  const res = validateImport(text);
  if (!res.ok) {
    await sheet({ title: 'No se puede importar', content: el('div', {}, el('p', {}, res.error), el('p', { class: 'muted' }, 'No se ha modificado ningún dato.')), actions: [{ label: 'Entendido', kind: 'primary' }] });
    return;
  }
  const { payload, warnings } = res;
  const prev = await previewImport(payload.data);
  const localTotal = Object.entries(prev).reduce((a, [k, p]) => a + (k !== 'meta' ? p.local : 0), 0);
  const rows = Object.entries(prev).filter(([k, p]) => k !== 'meta' && (p.archivo || p.local));

  const content = el('div', {},
    el('p', {}, `Copia del ${formatDate(payload.exportedAt)} (app ${payload.appVersion || '?'}, formato ${payload.originalSchemaVersion}).`),
    rows.length
      ? el('table', { class: 'preview' },
          el('thead', {}, el('tr', {}, el('th', {}, ''), el('th', {}, 'Archivo'), el('th', {}, 'Nuevos'), el('th', {}, 'Ya están'))),
          el('tbody', {}, rows.map(([k, p]) => el('tr', {}, el('td', {}, STORE_LABELS[k]), el('td', {}, p.archivo), el('td', {}, p.nuevos), el('td', {}, p.iguales + p.distintos)))))
      : el('p', { class: 'muted' }, 'La copia no contiene registros de entrenamiento.'),
    warnings.map(w => el('p', { class: 'muted' }, w)),
    el('p', { class: 'muted' }, 'Fusionar: añade lo que no tienes y conserva todo lo actual. Restaurar: deja la app exactamente como en la copia. En ambos casos se guarda antes una copia interna.'),
  );

  const choice = await sheet({
    title: 'Importar copia', content,
    actions: [
      { label: 'Cancelar', kind: 'ghost', value: null },
      { label: 'Restaurar', kind: 'danger', value: 'replace', id: 'btn-import-replace' },
      { label: 'Fusionar', kind: 'primary', value: 'merge', id: 'btn-import-merge' },
    ],
  });
  if (!choice) return;
  if (choice === 'replace' && localTotal > 0) {
    const ok = await confirmSheet('Restaurar copia', `Se sustituirán tus ${localTotal} registros actuales por los de la copia. Antes se guardará una copia interna para poder deshacerlo.`, 'Restaurar', 'danger');
    if (!ok) return;
  }
  await createSnapshot('Antes de importar');
  const stats = await applyImport(payload.data, choice);
  const added = Object.entries(stats).filter(([k]) => k !== 'meta').reduce((a, [, n]) => a + n, 0);
  toast(choice === 'merge' ? `Importación completada: ${added} registros nuevos` : 'Copia restaurada');
  render();
}

async function restoreSnapshot(s) {
  const res = validateImport(JSON.stringify(s.payload));
  if (!res.ok) { toast(res.error, 'error'); return; }
  const ok = await confirmSheet('Restaurar copia interna', `La app volverá al estado del ${formatDate(s.createdAt)} (${totalRecords(s.counts)} registros). El estado actual se guardará antes como copia interna.`, 'Restaurar', 'danger');
  if (!ok) return;
  await createSnapshot('Antes de restaurar una copia interna');
  await applyImport(res.payload.data, 'replace');
  toast('Copia interna restaurada');
  render();
}

async function deleteSnapshot(s) {
  const ok = await confirmSheet('Eliminar copia interna', `Se eliminará la copia «${s.reason}» del ${formatDate(s.createdAt)}. No afecta a tus datos actuales.`, 'Eliminar', 'danger');
  if (!ok) return;
  await del('snapshots', s.id);
  toast('Copia interna eliminada');
  render();
}

// --- Borrar todo --------------------------------------------------------------

async function wipeFlow(counts) {
  const input = el('input', { type: 'text', id: 'wipe-confirm', autocomplete: 'off', autocapitalize: 'characters', placeholder: 'BORRAR', class: 'text-input' });
  const content = el('div', {},
    el('p', {}, `Se borrarán ${totalRecords(counts)} registros de entrenamiento y los ajustes de esta app. Esta acción no se puede deshacer desde fuera de la app.`),
    el('p', { class: 'muted' }, 'Recomendado: crea antes una copia en Archivos. Además, la app guardará una copia interna automática.'),
    el('button', { class: 'btn', onclick: (e) => { e.preventDefault(); guarded(doExport); } }, 'Crear copia antes'),
    el('label', { class: 'field' }, 'Escribe BORRAR para confirmar', input),
  );
  const result = await sheet({
    title: 'Borrar todos los datos', content,
    actions: [
      { label: 'Cancelar', kind: 'ghost', value: false },
      { label: 'Borrar', kind: 'danger', id: 'btn-wipe-confirm', onClick: () => {
          if (input.value.trim().toUpperCase() !== 'BORRAR') { toast('Escribe BORRAR para confirmar', 'error'); return false; }
          return true;
        } },
    ],
  });
  if (!result) return;
  await createSnapshot('Antes de borrar todos los datos');
  await clearAllData();
  toast('Datos borrados');
  render();
}

// --- Almacenamiento --------------------------------------------------------------

async function storageSection() {
  let persisted = null, estimate = null;
  try { persisted = await navigator.storage?.persisted?.(); } catch {}
  try { estimate = await navigator.storage?.estimate?.(); } catch {}
  const status = persisted === true ? 'Sí' : persisted === false ? 'No concedido' : 'No disponible en este navegador';
  return el('section', { class: 'card', id: 'almacenamiento' },
    el('h2', {}, 'Almacenamiento'),
    el('ul', { class: 'kv' },
      el('li', {}, el('span', {}, 'Almacenamiento persistente'), el('strong', { id: 'persist-status' }, status)),
      el('li', {}, el('span', {}, 'Espacio usado (estimado)'), el('strong', {}, formatBytes(estimate?.usage)))),
    el('p', { class: 'muted' }, 'El almacenamiento persistente reduce el riesgo de que el sistema borre los datos para liberar espacio, pero no es una garantía. Las copias en Archivos sí lo son.'),
    persisted === false ? el('button', { class: 'btn ghost', onclick: () => guarded(async () => {
      const ok = await navigator.storage.persist();
      toast(ok ? 'Almacenamiento persistente concedido' : 'El navegador no lo ha concedido', ok ? 'info' : 'error');
      render();
    }) }, 'Solicitar almacenamiento persistente') : null);
}

// --- Aviso de sesión en curso (en cualquier pantalla menos la propia sesión) ------------

let bannerEl = null;
function formatClockShort(sec) { const s = Math.max(0, Math.round(sec)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; }
function updateActiveBanner(session, st) {
  const inSession = currentRoute().name === 'sesion';
  const show = !!session && !inSession;
  document.body.classList.toggle('has-active', show);
  if (!show) { bannerEl?.remove(); bannerEl = null; return; }
  if (!bannerEl) {
    bannerEl = el('a', { class: 'active-banner', id: 'active-banner', href: `#/sesion/${session.id}` },
      el('span', { class: 'dot', 'aria-hidden': 'true' }),
      el('span', { class: 'ab-text' }), el('span', { class: 'ab-rest' }), el('span', { class: 'ab-go' }, 'Volver'));
    document.body.append(bannerEl);
  }
  bannerEl.href = `#/sesion/${session.id}`;
  bannerEl.querySelector('.ab-text').textContent = session.templateName || 'Sesión en curso';
  const r = bannerEl.querySelector('.ab-rest');
  if (st) {
    r.textContent = st.remaining > 0 ? `Descanso ${formatClockShort(st.remaining)}` : `+${formatClockShort(-st.remaining)}`;
    bannerEl.dataset.phase = st.paused ? 'paused' : st.phase;
  } else { r.textContent = ''; delete bannerEl.dataset.phase; }
}

// --- Service worker y actualizaciones -------------------------------------------

let swReg = null;

async function registerSW() {
  if (!('serviceWorker' in navigator)) return;
  try {
    swReg = await navigator.serviceWorker.register('./sw.js', { scope: './' });
    if (swReg.waiting && navigator.serviceWorker.controller) showUpdateBanner(swReg.waiting);
    swReg.addEventListener('updatefound', () => {
      const w = swReg.installing;
      w?.addEventListener('statechange', () => {
        if (w.state === 'installed' && navigator.serviceWorker.controller) showUpdateBanner(w);
      });
    });
    // Solo se recarga al cambiar de versión, no en la primera instalación.
    let controlled = !!navigator.serviceWorker.controller;
    let reloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      const wasControlled = controlled; controlled = true;
      if (!wasControlled || reloading) return; reloading = true; location.reload();
    });
  } catch (e) {
    console.warn('No se pudo registrar el service worker', e);
  }
}

function showUpdateBanner(worker) {
  if (document.getElementById('update-banner')) return;
  const b = el('div', { class: 'banner', id: 'update-banner', role: 'status' },
    el('span', {}, 'Hay una versión nueva de la app.'),
    el('button', { class: 'btn small primary', onclick: () => worker.postMessage({ type: 'SKIP_WAITING' }) }, 'Actualizar'));
  document.body.prepend(b);
}

async function checkForUpdate() {
  if (!swReg) { toast('Las actualizaciones automáticas no están disponibles aquí', 'error'); return; }
  if (!navigator.onLine) { toast('Necesitas conexión para buscar actualizaciones', 'error'); return; }
  await swReg.update();
  if (swReg.waiting || swReg.installing) toast('Descargando versión nueva…');
  else toast('Tienes la última versión');
}

// --- Arranque ---------------------------------------------------------------------

async function start() {
  setVersionChangeHandler(() => {
    document.body.prepend(el('div', { class: 'banner danger' }, 'La app se ha actualizado en otra ventana. Ciérrala y vuelve a abrirla.'));
  });
  try { await openDB(); }
  catch (e) { view().replaceChildren(errorCard(e)); return; }

  // En la app instalada se pide almacenamiento persistente (no muestra avisos en Safari/Chrome).
  if (isStandalone()) { try { await navigator.storage?.persist?.(); } catch {} }

  runtime.onTick((session, st) => updateActiveBanner(session, st));
  runtime.start();

  window.addEventListener('hashchange', async () => {
    await render();
    const { name, param } = currentRoute();
    if (name === 'sesion') {
      window.scrollTo(0, 0);
      requestAnimationFrame(() => document.querySelector('.current')?.scrollIntoView({ block: 'center' }));
    } else if (name === 'historial') window.scrollTo(0, 0);
    else if (param) document.getElementById(param)?.scrollIntoView({ block: 'start' });
    else window.scrollTo(0, 0);
  });
  await render();
  const first = currentRoute();
  if (first.name === 'sesion') requestAnimationFrame(() => document.querySelector('.current')?.scrollIntoView({ block: 'center' }));
  else if (first.param && first.name !== 'historial') document.getElementById(first.param)?.scrollIntoView({ block: 'start' });
  registerSW();
}

start();

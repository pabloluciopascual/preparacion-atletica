// Sección de Ajustes «Exportar para análisis».

import { el, toast, sheet } from './ui.js';
import { buildAnalysisExport } from './analysis.js';

const st = { mode: 'all', from: '', to: '', includePrivate: true };

export function analysisSection() {
  const holder = el('section', { class: 'card', id: 'analisis' });
  const paint = () => {
    const from = el('input', { class: 'text-input', type: 'date', id: 'an-from', value: st.from });
    const to = el('input', { class: 'text-input', type: 'date', id: 'an-to', value: st.to });
    from.addEventListener('change', () => { st.from = from.value; });
    to.addEventListener('change', () => { st.to = to.value; });
    const priv = el('input', { type: 'checkbox', id: 'an-private' }); priv.checked = st.includePrivate;
    priv.addEventListener('change', () => { st.includePrivate = priv.checked; });
    holder.replaceChildren(
      el('h2', {}, 'Exportar para análisis'),
      el('p', {}, 'Un archivo .zip con tablas y su explicación, para analizar tu entrenamiento con ChatGPT u otra herramienta.'),
      el('p', { class: 'muted small-text' }, 'No sirve para restaurar datos: para eso usa «Copias de seguridad».'),
      el('div', { class: 'seg', id: 'an-mode' },
        el('button', { class: `seg-btn ${st.mode === 'all' ? 'on' : ''}`, id: 'an-all', onclick: () => { st.mode = 'all'; paint(); } }, 'Todo el historial'),
        el('button', { class: `seg-btn ${st.mode === 'range' ? 'on' : ''}`, id: 'an-range', onclick: () => { st.mode = 'range'; paint(); } }, 'Elegir fechas')),
      st.mode === 'range' ? el('div', { class: 'dur-row' }, el('label', { class: 'field' }, 'Desde', from), el('label', { class: 'field' }, 'Hasta', to)) : null,
      el('label', { class: 'check' }, priv, ' Incluir molestias y notas'),
      el('p', { class: 'muted small-text' }, 'Si lo desmarcas, el archivo no lleva molestias, textos libres ni motivos de dolor, y lo indica. Tus datos en la app no cambian.'),
      el('button', { class: 'btn primary', id: 'btn-analysis', onclick: () => doAnalysisExport() }, 'Crear exportación'));
  };
  paint();
  return holder;
}

async function doAnalysisExport() {
  const from = st.mode === 'range' ? st.from || null : null;
  const to = st.mode === 'range' ? st.to || null : null;
  if (st.mode === 'range' && !from && !to) { toast('Indica al menos una fecha', 'error'); return; }
  if (from && to && from > to) { toast('La fecha «Desde» es posterior a «Hasta»', 'error'); return; }
  let res;
  try { res = await buildAnalysisExport({ from, to, includePrivate: st.includePrivate }); }
  catch (e) { console.error(e); toast('No se pudo crear la exportación', 'error'); return; }
  const stamp = res.manifest.exportado_en.slice(0, 16).replace(/[:T]/g, '-');
  const range = from || to ? `_${from || 'inicio'}_a_${to || 'hoy'}` : '_completo';
  const name = `preparacion-analisis${range}_${stamp}.zip`;
  const blob = new Blob([res.zip], { type: 'application/zip' });
  const file = new File([blob], name, { type: 'application/zip' });
  const canShare = !!(navigator.canShare && navigator.canShare({ files: [file] }));
  const f = res.manifest.filas;
  const content = el('div', {},
    el('ul', { class: 'kv', id: 'an-summary' },
      el('li', {}, el('span', {}, 'Sesiones'), el('strong', {}, String(f['sesiones.csv']))),
      el('li', {}, el('span', {}, 'Series (filas)'), el('strong', {}, String(f['series.csv']))),
      el('li', {}, el('span', {}, 'Cambios (filas)'), el('strong', {}, String(f['cambios.csv']))),
      el('li', {}, el('span', {}, 'Otras actividades'), el('strong', {}, String(f['actividades.csv']))),
      el('li', {}, el('span', {}, 'Molestias'), el('strong', {}, st.includePrivate ? String(f['molestias.csv']) : 'excluidas'))),
    el('p', { class: 'muted small' }, name),
    el('p', { class: 'muted' }, canShare ? 'Pulsa «Compartir o guardar» para guardarlo en Archivos o enviarlo.' : 'Se descargará el archivo .zip.'));
  const actions = [{ label: 'Cerrar', kind: 'ghost', value: null }];
  if (canShare) actions.push({ label: 'Compartir o guardar', kind: 'primary', id: 'btn-an-share', onClick: async () => {
    try { await navigator.share({ files: [file], title: 'Exportación para análisis' }); toast('Exportación lista'); return true; }
    catch (e) { if (e.name === 'AbortError') return false; toast('No se pudo abrir el menú de compartir. Usa «Descargar».', 'error'); return false; }
  } });
  actions.push({ label: 'Descargar', kind: canShare ? '' : 'primary', id: 'btn-an-download', onClick: () => {
    const url = URL.createObjectURL(blob);
    const a = el('a', { href: url, download: name });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    toast('Exportación descargada'); return true;
  } });
  await sheet({ title: 'Exportación para análisis', content, actions });
}

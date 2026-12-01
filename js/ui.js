// Utilidades de interfaz. Se construye el DOM con textContent (nunca innerHTML
// con datos), para que un archivo importado no pueda inyectar código.

export function el(tag, attrs = {}, ...children) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === false || v == null) continue;
    if (k === 'class') n.className = v;
    else if (k.startsWith('on') && typeof v === 'function') n.addEventListener(k.slice(2), v);
    else if (k === 'dataset') Object.assign(n.dataset, v);
    else if (v === true) n.setAttribute(k, '');
    else n.setAttribute(k, v);
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    n.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return n;
}

let toastTimer;
export function toast(msg, kind = 'info') {
  let t = document.getElementById('toast');
  if (!t) { t = el('div', { id: 'toast', role: 'status', 'aria-live': 'polite' }); document.body.append(t); }
  t.textContent = msg;
  t.className = `toast show ${kind}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.className = 'toast'; }, kind === 'error' ? 6000 : 3000);
}

// Hoja modal. content: nodo; actions: [{label, kind, onClick, id}]
// onClick devuelve false para mantener abierta la hoja.
export function sheet({ title, content, actions = [], dismissable = true }) {
  return new Promise((resolve) => {
    const dlg = el('dialog', { class: 'sheet' });
    const close = (val) => { dlg.close(); dlg.remove(); resolve(val); };
    const footer = el('div', { class: 'sheet-actions' },
      actions.map(a => el('button', {
        class: `btn ${a.kind || ''}`, id: a.id, disabled: a.disabled,
        onclick: async (e) => {
          e.preventDefault();
          const r = a.onClick ? await a.onClick(dlg) : a.value;
          if (r !== false) close(r === undefined ? a.value : r);
        },
      }, a.label)));
    dlg.append(el('h2', { class: 'sheet-title' }, title), el('div', { class: 'sheet-body' }, content), footer);
    dlg.addEventListener('cancel', (e) => { if (!dismissable) e.preventDefault(); else close(null); });
    document.body.append(dlg);
    dlg.showModal();
  });
}

export function confirmSheet(title, text, okLabel = 'Aceptar', kind = 'primary') {
  return sheet({
    title,
    content: el('p', {}, text),
    actions: [
      { label: 'Cancelar', kind: 'ghost', value: false },
      { label: okLabel, kind, value: true },
    ],
  });
}

export function formatDate(iso, withTime = true) {
  if (!iso) return '—';
  const d = new Date(iso);
  const opts = { day: 'numeric', month: 'short', year: 'numeric' };
  if (withTime) Object.assign(opts, { hour: '2-digit', minute: '2-digit' });
  return d.toLocaleString('es-ES', opts);
}

export function daysSince(iso) {
  if (!iso) return null;
  return Math.floor((Date.now() - new Date(iso).getTime()) / 86400000);
}

export function formatBytes(b) {
  if (b == null) return '—';
  if (b < 1024) return `${b} B`;
  if (b < 1048576) return `${(b / 1024).toFixed(0)} KB`;
  return `${(b / 1048576).toFixed(1)} MB`;
}

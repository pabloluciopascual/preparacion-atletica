// Componentes reutilizables.
import { el } from './ui.js';
import { RPE_SCALE } from './sports.js';

// Selector de RPE 0–10 con la descripción de cada nivel. Tocar el valor elegido lo
// deja vacío (dato desconocido, nunca 0).
export function rpePicker(initial, onChange, id = 'rpe') {
  let value = initial ?? null;
  const desc = el('p', { class: 'rpe-desc', id: `${id}-desc` });
  const chips = el('div', { class: 'rpe-chips', id });
  const paint = () => {
    chips.querySelectorAll('.chip').forEach(c => c.classList.toggle('on', Number(c.dataset.v) === value));
    desc.textContent = value == null ? 'Sin indicar (opcional). Esfuerzo global de toda la sesión.' : `${value} · ${RPE_SCALE[value]}`;
  };
  for (let n = 0; n <= 10; n++) {
    chips.append(el('button', { class: 'chip', dataset: { v: n }, type: 'button', onclick: (e) => {
      e.preventDefault(); value = value === n ? null : n; paint(); onChange?.(value);
    } }, String(n)));
  }
  paint();
  const wrap = el('div', { class: 'rpe-picker' }, chips, desc);
  wrap.getValue = () => value;
  return wrap;
}

// Duración: horas y minutos, con marca de «aproximada».
export function durationInput(min, approx, id = 'dur') {
  const h = el('input', { class: 'text-input num-sm', type: 'number', inputmode: 'numeric', min: '0', id: `${id}-h`, value: min != null ? Math.floor(min / 60) : '', placeholder: '0', 'aria-label': 'Horas' });
  const m = el('input', { class: 'text-input num-sm', type: 'number', inputmode: 'numeric', min: '0', max: '59', id: `${id}-m`, value: min != null ? Math.round(min % 60) : '', placeholder: '0', 'aria-label': 'Minutos' });
  const ap = el('input', { type: 'checkbox', id: `${id}-approx` }); ap.checked = !!approx;
  const wrap = el('div', { class: 'dur' },
    el('div', { class: 'dur-row' }, el('label', { class: 'field' }, 'Horas', h), el('label', { class: 'field' }, 'Minutos', m)),
    el('label', { class: 'check' }, ap, ' Duración aproximada'));
  wrap.getValue = () => {
    if (h.value === '' && m.value === '') return { min: null, approx: ap.checked };
    const total = Number(h.value || 0) * 60 + Number(m.value || 0);
    return { min: Number.isFinite(total) ? total : NaN, approx: ap.checked };
  };
  wrap.inputs = [h, m];
  return wrap;
}

// Motivo rápido opcional (tocar el elegido lo quita) y nota opcional.
export function reasonNote(reasons, { id = 'reason', title = 'Motivo (opcional)', notePlaceholder = 'Nota (opcional)', reason = null, note = '' } = {}) {
  let value = reason;
  const chips = el('div', { class: 'chips wrap reasons', id: `${id}-chips` });
  const paint = () => chips.replaceChildren(...Object.entries(reasons).map(([k, label]) =>
    el('button', { class: `chip ${value === k ? 'on' : ''}`, type: 'button', dataset: { reason: k },
      onclick: (e) => { e.preventDefault(); value = value === k ? null : k; paint(); } }, label)));
  paint();
  const noteEl = el('textarea', { class: 'text-input note', rows: '2', id: `${id}-note`, placeholder: notePlaceholder }, note || '');
  const wrap = el('div', { class: 'reason-note' }, el('p', { class: 'field-label' }, title), chips, noteEl);
  wrap.getValue = () => ({ reason: value, note: noteEl.value.trim() || null });
  return wrap;
}

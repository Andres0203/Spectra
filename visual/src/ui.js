const glyphs = {
  spectrum: 'M2 14v-4m4 4V5m4 9V2m4 12V7',
  curve: 'M1 12 5 8l3 2 4-6 3 1',
  water: 'M1 4h14M1 8h10M3 12h12',
  layers: 'm1 6 7-4 7 4-7 4-7-4Zm0 3 7 4 7-4m-14 3 7 4 7-4',
  meter: 'M1 12a7 7 0 0 1 14 0m-7 0 3-4',
};
export function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('class', 'module-icon');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(svg.namespaceURI, 'path');
  path.setAttribute('d', glyphs[name]);
  path.setAttribute('fill', 'none');
  path.setAttribute('stroke', 'currentColor');
  path.setAttribute('stroke-width', '1.25');
  svg.append(path);
  return svg;
}

export function element(tag, className = '', text = '') {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

export function button(label, callback, className = '') {
  const node = element('button', className, label);
  node.type = 'button';
  node.onclick = callback;
  return node;
}

export function field(label, control) {
  const row = element('label', 'field');
  row.append(element('span', '', label), control);
  return row;
}

export function select(options, value, change) {
  const node = element('select');
  for (const option of options) {
    const [key, label] = Array.isArray(option) ? option : [option, option];
    node.append(new Option(label, key));
  }
  node.value = value;
  node.onchange = () => change(node.value);
  return node;
}

export function numeric(type, value, change, bounds = {}) {
  const node = element('input');
  Object.assign(node, { type, value, ...bounds });
  node.onchange = () => { if (node.value !== '' && node.checkValidity()) change(Number(node.value)); };
  return node;
}

export function checkbox(value, change) {
  const node = element('input');
  Object.assign(node, { type: 'checkbox', checked: value });
  node.onchange = () => change(node.checked);
  return node;
}

// A decimal wheel with tappable steps and a directly editable centre value.
export function decimalWheel(label, initial, { min, max, increment = .1, digits = 1, unit = 'dB', signed = true, onChange = () => {} }) {
  const input = element('input', 'decimal-centre');
  Object.assign(input, { type: 'text', inputMode: 'decimal', autocomplete: 'off', spellcheck: false });
  input.setAttribute('role', 'spinbutton');
  input.setAttribute('aria-label', label);
  input.setAttribute('aria-valuemin', min);
  input.setAttribute('aria-valuemax', max);
  const get = () => {
    const text = input.value.trim().replace(',', '.');
    return /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(text) ? Number(text) : NaN;
  };
  const valid = () => Number.isFinite(get()) && get() >= min && get() <= max;
  const format = value => (signed && value > 0 ? '+' : '') + value.toFixed(digits);
  let drag = null, dragged = false;
  const higher = button('', () => { if (!dragged) { step(1); commit(); } dragged = false; });
  const lower = button('', () => { if (!dragged) { step(-1); commit(); } dragged = false; });
  const stepLabel = increment.toLocaleString('es-ES') + ' ' + unit;
  higher.setAttribute('aria-label', 'Subir ' + stepLabel);
  lower.setAttribute('aria-label', 'Bajar ' + stepLabel);
  const node = element('div', 'decimal-wheel');
  node.append(higher, input, lower);
  const rounded = value => Number(value.toFixed(digits));
  let committed = initial;
  function commit() {
    if (!valid()) return;
    const value = rounded(get());
    if (value === committed) return;
    committed = value;
    onChange(value);
  }
  function refresh() {
    const value = valid() ? rounded(get()) : 0;
    higher.textContent = format(Math.min(max, rounded(value + increment)));
    lower.textContent = format(Math.max(min, rounded(value - increment)));
    if (valid()) input.setAttribute('aria-valuenow', String(value));
    else input.removeAttribute('aria-valuenow');
  }
  function set(value) {
    input.value = Number.isFinite(value) ? format(rounded(value)) : '';
    refresh();
  }
  function step(direction) {
    set(Math.max(min, Math.min(max, (valid() ? rounded(get()) : 0) + direction * increment)));
  }
  input.addEventListener('input', refresh);
  input.addEventListener('change', commit);
  input.addEventListener('blur', () => { if (valid()) set(get()); });
  input.addEventListener('keydown', event => {
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
    event.preventDefault();
    step(event.key === 'ArrowUp' ? 1 : -1);
    commit();
  });
  node.addEventListener('wheel', event => {
    if (!node.contains(document.activeElement) || !event.deltaY) return;
    event.preventDefault();
    step(event.deltaY < 0 ? 1 : -1);
    commit();
  }, { passive: false });
  node.addEventListener('pointerdown', event => {
    if (!event.isPrimary || event.button !== 0 || !(event.target === higher || event.target === lower)) return;
    dragged = false;
    drag = { id: event.pointerId, y: event.clientY };
    event.target.setPointerCapture(event.pointerId);
  });
  node.addEventListener('pointermove', event => {
    if (drag?.id !== event.pointerId) return;
    const steps = Math.trunc((drag.y - event.clientY) / 16);
    if (!steps) return;
    dragged = true;
    drag.y -= steps * 16;
    step(steps);
  });
  node.addEventListener('lostpointercapture', () => { drag = null; if (dragged) commit(); });
  set(initial);
  return { node, input, set, valid, get value() { return rounded(get()); } };
}

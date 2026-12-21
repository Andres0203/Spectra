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

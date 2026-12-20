import { clamp, number } from './gradient.js';
import { cleanName, knownType, normalizeConfig, registry } from './registry.js';

export const presets = {
  foh: { title: 'FOH Master', modules: [
    ['rta'], ['target'], ['spectrogram'],
    ['meter', { floating: true, name: 'FOH Mix', metric: 'LAeq', anchor: .42 }],
    ['meter', { floating: true, name: 'Fast', metric: 'LAF', anchor: .72 }],
    ['meter', { floating: true, name: 'Peak', metric: 'LCpeak', anchor: 1 }],
  ] },
  feedback: { title: 'Feedback', modules: [
    ['rta', { span: 12, rows: 5, feedback: true }], ['spectrogram'],
    ['meter', { floating: true, name: 'FOH Mix', anchor: 1 }],
  ] },
  tonal: { title: 'Tonal Analysis', modules: [['target'], ['persistence'], ['waterfall']] },
  soundcheck: { title: 'Soundcheck', modules: [
    ['rta', { name: 'RTA A' }], ['rta', { name: 'RTA B' }], ['target', { span: 12 }],
  ] },
  spl: { title: 'SPL Monitor', modules: [
    ['history'], ['meter', { name: 'FOH Mix', metric: 'LAeq', span: 4 }],
    ['meter', { name: 'Fast', metric: 'LAF', span: 4 }], ['meter', { name: 'Peak', metric: 'LCpeak', span: 4 }],
  ] },
  custom: { title: 'Custom', modules: [] },
};

const id = () => globalThis.crypto.randomUUID?.() ??
  Array.from(globalThis.crypto.getRandomValues(new Uint32Array(4)), value => value.toString(36)).join('-');
const rectDefaults = { x: 1, y: .88, width: 174, height: 126 };
const normalizeRect = rect => ({
  x: number(rect?.x, rectDefaults.x, 0, 1), y: number(rect?.y, rectDefaults.y, 0, 1),
  width: number(rect?.width, rectDefaults.width, 140, 4096),
  height: number(rect?.height, rectDefaults.height, 92, 4096),
});

export function createInstance(type, options = {}) {
  return {
    id: id(), type, name: cleanName(options.name, registry[type].title),
    floating: Boolean(options.floating), z: 0, dockSlot: false, span: options.span ?? registry[type].span,
    rows: options.rows ?? registry[type].rows,
    rect: { ...rectDefaults, ...(type === 'meter' ? {} : { width: 465, height: 290 }),
      x: options.anchor ?? rectDefaults.x },
    config: normalizeConfig(type, { analysis: { feedback: options.feedback, metric: options.metric } }, options.floating),
  };
}

const initial = key => ({
  title: presets[key].title,
  modules: presets[key].modules.map(([type, options]) => createInstance(type, options)),
});
export const fresh = () => ({
  version: 1, active: 'foh', mode: 'live', theme: 'dark', autoHide: false,
  layouts: { foh: initial('foh') }, modulePresets: [], calibrationDraft: { reference: 94 },
});

function safeModules(modules) {
  if (!Array.isArray(modules)) return null;
  const seen = new Set();
  return modules.filter(module => module && knownType(module.type)).slice(0, 64).map((module, index) => {
    const { type } = module;
    const stableId = typeof module.id === 'string' && /^[\w-]{1,80}$/.test(module.id) && !seen.has(module.id)
      ? module.id : id();
    seen.add(stableId);
    return {
      id: stableId, type, name: cleanName(module.name, registry[type].title), floating: module.floating === true,
      z: Math.round(number(module.z, index, 0, 64)), dockSlot: module.dockSlot === true,
      span: Math.round(number(module.span, registry[type].span, 1, 12)),
      rows: Math.round(number(module.rows, registry[type].rows, 2, 12)),
      rect: normalizeRect(module.rect), config: normalizeConfig(type, module.config, module.floating === true),
    };
  });
}

export function recover(candidate) {
  const data = fresh();
  if (candidate?.version !== 1) return data;
  for (const [key, layout] of Object.entries(candidate.layouts ?? {}).slice(0, 40)) {
    if (!Object.hasOwn(presets, key) && !/^user-[\w-]+$/.test(key)) continue;
    const modules = safeModules(layout?.modules);
    if (modules) {
      data.layouts[key] = { title: cleanName(layout.title, presets[key]?.title ?? 'Workspace'), modules };
      if (key.startsWith('user-')) data.layouts[key].baseline = safeModules(layout.baseline) ?? structuredClone(modules);
    }
  }
  if (Object.hasOwn(data.layouts, candidate.active)) data.active = candidate.active;
  data.mode = candidate.mode === 'edit' ? 'edit' : 'live';
  data.theme = candidate.theme === 'daylight' ? 'daylight' : 'dark';
  data.autoHide = candidate.autoHide === true;
  data.calibrationDraft.reference = number(candidate.calibrationDraft?.reference, 94, 50, 140);
  if (Array.isArray(candidate.modulePresets)) {
    data.modulePresets = candidate.modulePresets.filter(item => item && knownType(item.type)).slice(0, 100)
      .map(item => ({ name: cleanName(item.name, registry[item.type].title), type: item.type,
        config: normalizeConfig(item.type, item.config) }));
  }
  return data;
}

export function floatingBox(rect, area) {
  const width = Math.min(rect.width, area.width), height = Math.min(rect.height, area.height);
  return { width, height, left: rect.x * (area.width - width), top: rect.y * (area.height - height) };
}

export function positionFromPixels(box, area) {
  const width = clamp(box.width, Math.min(140, area.width), area.width);
  const height = clamp(box.height, Math.min(92, area.height), area.height);
  return {
    width, height,
    x: area.width > width ? clamp(box.left / (area.width - width), 0, 1) : 0,
    y: area.height > height ? clamp(box.top / (area.height - height), 0, 1) : 0,
  };
}

export class Workspace {
  maximized = null;

  constructor(data = fresh()) { this.data = data; }
  get current() { return this.data.layouts[this.data.active]; }
  get editing() { return this.data.mode === 'edit'; }
  find(id) { return this.current.modules.find(module => module.id === id); }

  select(key) {
    if (!Object.hasOwn(this.data.layouts, key)) {
      if (!Object.hasOwn(presets, key)) return false;
      this.data.layouts[key] = initial(key);
    }
    this.data.active = key;
    this.maximized = null;
    return true;
  }

  setMode(mode) { this.data.mode = mode === 'edit' ? 'edit' : 'live'; }

  add(type, options) {
    if (!this.editing || !knownType(type) || this.current.modules.length >= 64) return null;
    const module = createInstance(type, options);
    this.current.modules.push(module);
    if (module.floating) this.stack(module.id);
    return module;
  }

  duplicate(id) {
    const source = this.find(id);
    if (!source) return null;
    const copy = this.add(source.type);
    if (!copy) return null;
    Object.assign(copy, { ...structuredClone(source), id: copy.id, name: cleanName(source.name + ' · copia', source.name) });
    if (copy.floating) {
      copy.dockSlot = false;
      copy.rect.x = copy.rect.x > .85 ? copy.rect.x - .08 : copy.rect.x + .08;
      this.stack(copy.id);
    }
    return copy;
  }

  remove(id) {
    if (!this.editing) return;
    this.current.modules = this.current.modules.filter(module => module.id !== id);
    if (this.maximized === id) this.maximized = null;
  }

  rename(id, name) {
    const module = this.find(id);
    if (module) module.name = cleanName(name, module.name);
  }

  configure(id, config) {
    const module = this.find(id);
    if (module) module.config = normalizeConfig(module.type, config, module.floating);
  }

  float(id) {
    const module = this.find(id);
    if (!this.editing || !module) return;
    const { appearance } = module.config;
    const defaultOpacity = module.floating ? .82 : .65;
    module.floating = !module.floating;
    if (appearance.background === defaultOpacity) appearance.background = module.floating ? .82 : .65;
    if (module.floating) {
      module.dockSlot = true;
      this.stack(id);
    } else if (!module.dockSlot) {
      // A window created as floating gains a dock slot after the existing grid.
      this.reorder(id);
    }
  }

  stack(id, front = true) {
    const module = this.find(id);
    if (!module?.floating) return false;
    const ordered = this.current.modules.filter(item => item.floating).sort((a, b) => a.z - b.z);
    if (module === (front ? ordered.at(-1) : ordered[0])) return false;
    ordered.splice(ordered.indexOf(module), 1);
    if (front) ordered.push(module);
    else ordered.unshift(module);
    ordered.forEach((item, index) => { item.z = index; });
    return true;
  }

  reorder(id, before = null) {
    const module = this.find(id);
    if (!this.editing || !module || before === id) return;
    const modules = this.current.modules;
    modules.splice(modules.indexOf(module), 1);
    const index = modules.findIndex(item => item.id === before);
    modules.splice(index < 0 ? modules.length : index, 0, module);
  }

  resizeDock(id, span, rows) {
    const module = this.find(id);
    if (this.editing && module && !module.floating) {
      module.span = Math.round(number(span, module.span, 1, 12));
      module.rows = Math.round(number(rows, module.rows, 2, 12));
    }
  }

  setBox(id, box, area) {
    const module = this.find(id);
    if (this.editing && module?.floating) module.rect = positionFromPixels(box, area);
  }

  maximize(id) {
    if (this.find(id)) this.maximized = this.maximized === id ? null : id;
  }

  saveLayout(name) {
    if (Object.keys(this.data.layouts).length >= 40) return null;
    const key = 'user-' + id();
    const modules = this.current.modules.map(module => ({ ...structuredClone(module), id: id() }));
    this.data.layouts[key] = { title: cleanName(name, 'Workspace'), modules, baseline: structuredClone(modules) };
    this.select(key);
    return key;
  }

  reset() {
    if (!this.editing) return;
    if (Object.hasOwn(presets, this.data.active)) this.data.layouts[this.data.active] = initial(this.data.active);
    else this.current.modules = structuredClone(this.current.baseline);
    this.maximized = null;
  }
}

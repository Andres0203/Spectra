import { noticeId } from './live/dataset.js';
import { displayShift, representation, spectrumUnit } from './spectral-display.js';
import { modeName } from './catalog.js';
import { dockColumns, fitsDock, inDockOrder } from './dock-grid.js';
import { dismissFeedback, graphReference } from './graph-data.js';
import { drawChart } from './charts.js';
import { clamp, cssGradient } from './gradient.js';
import { demoMeterLevel, frameLabels, meterReading, noSignal, sourceFrame } from './providers.js';
import { metrics, registry } from './registry.js';
import { button, element, icon } from './ui.js';
import { floatingBox } from './workspace.js';

export class Views {
  provider = noSignal;
  frame = noSignal.sample();
  views = new Map();
  frozen = new Map();
  timer = null;

  constructor({ workspace, root, dock, floats, full, onMenu, onFeedback, onFeedbackExpired, onFrame, commit, persist }) {
    Object.assign(this, { workspace, root, dock, floats, full, onMenu, onFeedback, onFeedbackExpired, onFrame, commit, persist });
    this.resize = new ResizeObserver(entries => {
      if (entries.some(entry => entry.target === root)) { this.position(); this.placeDock(); }
      for (const entry of entries) {
        const view = this.views.get(entry.target.closest('.module')?.dataset.module);
        if (view) view.dirty = true;
      }
      this.schedule();
    });
    this.resize.observe(root);
    this.visibility = new IntersectionObserver(entries => {
      for (const entry of entries) {
        const view = this.views.get(entry.target.dataset.module);
        if (view) { view.visible = entry.isIntersecting; view.dirty = true; }
      }
      this.schedule();
    }, { root });
    document.addEventListener('visibilitychange', () => this.schedule());
    document.fonts?.ready.then(() => this.invalidate());
  }

  use(provider) {
    this.provider = provider;
    this.frozen.clear();
    this.reconcile();
  }

  freeze(id) {
    if (this.frozen.has(id)) this.frozen.delete(id);
    else this.frozen.set(id, { frame: this.views.get(id)?.frame ?? this.frame, at: performance.now() });
    this.reconcile();
  }

  schedule() {
    if (this.timer !== null || document.hidden) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      try { this.paint(); }
      finally { if (this.provider !== noSignal) this.schedule(); }
    }, this.provider !== noSignal ? 33 : 0);
  }

  invalidate() {
    for (const view of this.views.values()) view.dirty = true;
    this.schedule();
  }

  // The reading exists only while the finger (or mouse button) drags the graph.
  probe(view) {
    let start = null;
    const redraw = () => { view.dirty = true; this.schedule(); };
    const end = () => {
      start = null;
      if (!view.cache.probe) return;
      delete view.cache.probe;
      redraw();
    };
    view.canvas.addEventListener('pointerdown', event => {
      if (!event.isPrimary || event.button !== 0) return;
      start = { id: event.pointerId, x: event.clientX, y: event.clientY };
      try { view.canvas.setPointerCapture(event.pointerId); } catch { /* The pointer already ended. */ }
    });
    view.canvas.addEventListener('pointermove', event => {
      if (start?.id !== event.pointerId) return;
      if (!view.cache.probe && Math.hypot(event.clientX - start.x, event.clientY - start.y) < 6) return;
      const rect = view.canvas.getBoundingClientRect();
      view.cache.probe = { x: event.clientX - rect.left, y: event.clientY - rect.top };
      redraw();
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) view.canvas.addEventListener(type, end);
  }

  create(module) {
    const card = element('section', 'module');
    card.dataset.module = module.id;
    card.dataset.type = module.type;
    const title = element('h2', 'module-title');
    title.id = 'module-' + module.id;
    card.setAttribute('aria-labelledby', title.id);
    const identity = element('span', 'module-identity');
    const sub = element('span', 'module-detail');
    const state = element('span', 'module-state');
    const grip = button('⠿', null, 'module-grip icon-button');
    const menu = button('⋮', () => this.onMenu(module.id), 'module-menu icon-button');
    const head = element('header', 'module-head');
    head.append(icon(registry[module.type].icon), title);
    const controls = element('div', 'module-controls');
    controls.append(menu);
    card.append(head, controls, grip);
    const view = { card, title, identity, sub, state, menu, grip, dirty: true, visible: true, cache: {} };
    if (module.type === 'meter') {
      const meter = element('div', 'meter');
      const track = element('div', 'meter-track');
      view.meter = { value: element('output', 'meter-value'), meta: element('span', 'meter-meta'),
        track, bar: element('span'), demo: element('span', 'meter-demo'), limits: element('div', 'meter-limits') };
      track.append(view.meter.bar);
      const label = element('div', 'meter-label');
      label.append(identity, sub, state);
      meter.append(label, view.meter.value, view.meter.meta, track, view.meter.demo, view.meter.limits);
      card.append(meter);
    } else {
      const graph = element('div', 'graph');
      view.canvas = element('canvas');
      view.note = element('span', 'graph-note');
      view.canvas.setAttribute('role', 'img');
      view.canvas.setAttribute('aria-label', registry[module.type].title);
      graph.append(view.canvas, view.note);
      if (module.type === 'rta') {
        view.feedbackTargets = element('div', 'feedback-markers');
        view.feedbackButtons = new Map();
        view.feedbackClosers = new Map();
        graph.append(view.feedbackTargets);
      }
      if (module.type === 'spectrogram') {
        const limits = element('div', 'spectrogram-limits');
        view.limits = { node: limits };
        for (const [key, label] of [['floor', 'Intensidad mínima'], ['ceiling', 'Intensidad máxima']]) {
          const rail = element('div', 'spectrogram-rail');
          rail.dataset.limit = key;
          const indicator = element('span', 'spectrogram-handle');
          indicator.setAttribute('aria-hidden', 'true');
          const range = element('input');
          Object.assign(range, { type: 'range', min: -120, max: 0, step: 1 });
          range.setAttribute('aria-label', label);
          range.setAttribute('aria-orientation', 'vertical');
          range.addEventListener('input', () => {
            const current = this.workspace.find(module.id);
            const next = { ...current.config.analysis };
            const value = Number(range.value) - displayShift(module.type, next, view.frame ?? this.frame);
            if (key === 'floor') {
              const floor = Math.min(next.ceiling - 1, value);
              if (next.threshold === next.floor) next.threshold = floor;
              next.floor = floor;
            } else next.ceiling = Math.max(next.floor + 1, value);
            this.workspace.configure(module.id, { ...current.config, analysis: next });
            this.syncSpectrogramLimits(view, this.workspace.find(module.id).config.analysis);
            view.dirty = true;
            this.schedule();
          });
          let bounds, pendingY, animation;
          const applyDrag = () => {
            animation = null;
            if (pendingY === undefined || !bounds?.height) return;
            const fraction = clamp((pendingY - bounds.top) / bounds.height, 0, 1);
            pendingY = undefined;
            const value = String(Math.round(Number(range.max) + (range.min - range.max) * fraction));
            if (range.value === value) return;
            range.value = value;
            range.dispatchEvent(new Event('input'));
          };
          range.addEventListener('pointerdown', event => {
            if (!event.isPrimary || event.button !== 0) return;
            event.preventDefault();
            range.focus({ preventScroll: true });
            range.setPointerCapture(event.pointerId);
            bounds = rail.getBoundingClientRect();
            pendingY = event.clientY;
            applyDrag();
          });
          range.addEventListener('pointermove', event => {
            if (!range.hasPointerCapture(event.pointerId)) return;
            pendingY = event.clientY;
            animation ??= requestAnimationFrame(applyDrag);
          });
          range.addEventListener('pointerup', event => { pendingY = event.clientY; });
          range.addEventListener('lostpointercapture', () => {
            if (animation != null) cancelAnimationFrame(animation);
            applyDrag();
            this.persist();
          });
          range.addEventListener('change', () => this.persist());
          view.limits[key] = range;
          rail.append(indicator, range);
          limits.append(rail);
        }
        graph.append(limits);
      }
      const foot = element('div', 'graph-foot');
      view.unit = element('span');
      foot.append(identity, view.unit, sub, state);
      this.probe(view);
      card.append(graph, foot);
      this.resize.observe(view.canvas);
    }
    const resize = button('', null, 'resize');
    resize.setAttribute('aria-label', 'Redimensionar ' + module.name);
    card.append(resize);
    card.addEventListener('pointerdown', () => {
      if (this.workspace.maximized || !this.workspace.stack(module.id)) return;
      this.applyStack();
      this.persist();
    }, { capture: true });
    grip.addEventListener('pointerdown', event => this.startDrag(event, module.id, 'move'));
    resize.addEventListener('pointerdown', event => this.startDrag(event, module.id, 'size'));
    this.resize.observe(card);
    this.visibility.observe(card);
    return view;
  }

  reconcile() {
    const modules = this.workspace.current.modules;
    this.provider.setModules?.(modules);
    const live = new Set(modules.map(module => module.id));
    for (const [id, view] of this.views) {
      if (live.has(id)) continue;
      this.resize.unobserve(view.card);
      if (view.canvas) this.resize.unobserve(view.canvas);
      this.visibility.unobserve(view.card);
      view.card.remove();
      this.views.delete(id);
      this.frozen.delete(id);
    }
    const max = this.workspace.maximized;
    this.full.hidden = !max;
    this.dock.inert = this.floats.inert = Boolean(max);
    this.root.classList.toggle('editing', this.workspace.editing);
    const contents = new Map([[this.dock, []], [this.floats, []], [this.full, []]]);
    for (const module of modules) {
      const view = this.views.get(module.id) ?? this.create(module);
      this.views.set(module.id, view);
      const destination = module.id === max ? this.full : module.floating ? this.floats : this.dock;
      contents.get(destination).push(view.card);
      view.card.classList.toggle('is-max', module.id === max);
      view.card.dataset.header = module.config.header;
      view.card.dataset.visualization = module.config.analysis.mode ?? module.type;
      view.card.classList.toggle('frozen', this.frozen.has(module.id));
      view.card.style.setProperty('--span', module.span);
      view.card.style.setProperty('--rows', module.rows);
      view.card.style.setProperty('--opacity', module.config.appearance.background);
      const mode = modeName(module.type, module.config.analysis.mode);
      view.title.textContent = module.name === registry[module.type].title && mode ? mode : module.name;
      view.identity.textContent = view.title.textContent;
      view.grip.setAttribute('aria-label', 'Mover ' + module.name);
      if (view.unit) view.unit.textContent = this.unit(module);
      this.syncSpectrogramLimits(view, module.config.analysis);
      view.menu.setAttribute('aria-label', 'Menú de ' + module.name);
      view.menu.setAttribute('aria-haspopup', 'dialog');
      const { analysis } = module.config;
      const detail = {
        meter: analysis.metric,
        rta: (representation(module.type, analysis) === 'bands' ? 'Potencia integrada' :
          analysis.smoothing === 'Off' ? 'Suavizado Off' : analysis.smoothing + ' oct') +
          (analysis.feedback ? ' · Feedback' : ''),
        spectrogram: analysis.seconds + ' s',
      };
      view.sub.textContent = detail[module.type] ?? '';
      view.state.textContent = this.frozen.has(module.id) ? 'Freeze' : '';
      view.state.hidden = !this.frozen.has(module.id);
      view.dirty = true;
    }
    const grid = this.workspace.layout(this.columns());
    contents.get(this.dock).sort((a, b) => inDockOrder(grid.get(a.dataset.module), grid.get(b.dataset.module)));
    for (const [container, children] of contents) {
      children.forEach((child, index) => {
        const current = container.children[index];
        if (current !== child) container.insertBefore(child, current ?? null);
      });
      while (container.children.length > children.length) {
        container.lastElementChild.remove();
      }
    }
    this.applyStack();
    this.position();
    this.placeDock();
    const style = getComputedStyle(document.documentElement);
    this.theme = Object.fromEntries(['grid', 'plot', 'muted'].map(key => [key, style.getPropertyValue('--' + key).trim()]));
    this.schedule();
  }

  columns() {
    return matchMedia('(max-width: 620px)').matches ? 1 : dockColumns;
  }

  placeDock() {
    for (const [id, box] of this.workspace.layout(this.columns())) {
      const card = this.views.get(id)?.card;
      if (card?.parentElement === this.dock) this.applyDockBox(card, box);
    }
  }

  applyDockBox(card, box) {
    card.style.setProperty('--col', box.column + 1);
    card.style.setProperty('--row', box.row + 1);
    card.style.setProperty('--span', box.span);
    card.style.setProperty('--rows', box.rows);
  }

  applyStack() {
    const windows = this.workspace.current.modules.filter(module => module.floating).sort((a, b) => a.z - b.z);
    windows.forEach((module, index) => {
      const card = this.views.get(module.id)?.card;
      if (card) card.style.zIndex = this.workspace.maximized === module.id ? '' : String(index + 1);
    });
    for (const module of this.workspace.current.modules) {
      if (!module.floating) {
        const card = this.views.get(module.id)?.card;
        if (card) card.style.zIndex = '';
      }
    }
  }

  position() {
    const area = this.area();
    for (const module of this.workspace.current.modules) {
      const card = this.views.get(module.id)?.card;
      if (!card) continue;
      if (module.floating && this.workspace.maximized !== module.id) this.applyBox(card, floatingBox(module.rect, area));
      else this.applyBox(card, { top: null, left: null, width: null, height: null });
    }
  }

  area() { return { width: this.root.clientWidth, height: this.root.clientHeight }; }
  applyBox(card, box) {
    for (const key of ['left', 'top', 'width', 'height']) card.style[key] = box[key] === null ? '' : box[key] + 'px';
  }

  syncSpectrogramLimits(view, analysis, frame = view.frame ?? this.frame) {
    if (!view.limits) return;
    view.limits.node.hidden = ['difference', 'feedback'].includes(analysis.mode);
    const shift = displayShift('spectrogram', analysis, frame);
    const unit = spectrumUnit(representation('spectrogram', analysis));
    for (const key of ['floor', 'ceiling']) {
      const slider = view.limits[key];
      slider.min = String(-120 + shift);
      slider.max = String(shift);
      slider.value = String(analysis[key] + shift);
      slider.setAttribute('aria-valuetext', slider.value + ' ' + unit);
      slider.parentElement.style.setProperty('--position', (Number(slider.max) - Number(slider.value)) / 1.2 + '%');
    }
  }

  paint() {
    if (document.hidden) return;
    const now = performance.now();
    const frame = sourceFrame(this.provider.sample(now));
    if (frame.status !== this.frame.status) {
      this.frozen.clear();
      for (const view of this.views.values()) {
        view.card.classList.remove('frozen');
        view.state.hidden = true;
        view.dirty = true;
      }
    }
    this.frame = frame;
    this.onFrame(frame);
    const max = this.workspace.maximized;
    for (const module of this.workspace.current.modules) {
      const view = this.views.get(module.id);
      if (!view?.visible || (max && module.id !== max)) continue;
      const frozen = this.frozen.get(module.id);
      let displayed = frozen?.frame ?? frame;
      if (frozen && displayed.status === 'real' && frame.status === 'real' &&
          (module.type === 'meter' || module.type === 'history') && displayed.calibration !== frame.calibration) {
        displayed = frozen.frame = { ...displayed, calibration: frame.calibration };
      }
      const scrolling = !frozen && module.type === 'spectrogram' && module.config.analysis.mode !== 'radial' && displayed.history?.length > 0;
      const historicalSpectrum = module.type === 'waterfall' || module.type === 'persistence';
      const unchangedHistory = historicalSpectrum && displayed.history &&
        displayed.history === view.frame?.history;
      if (!view.dirty && (displayed === view.frame || unchangedHistory) && !scrolling) continue;
      const viewRangeChanged = view.frame?.fftHz !== displayed.fftHz;
      view.frame = displayed;
      if (viewRangeChanged) this.syncSpectrogramLimits(view, module.config.analysis, displayed);
      view.dirty = false;
      if (view.unit && module.type !== 'history') {
        const unit = this.unit(module, displayed);
        if (view.unit.textContent !== unit) view.unit.title = view.unit.textContent = unit;
      }
      if (view.meter) this.paintMeter(view.meter, module, displayed);
      else if (module.type === 'history') {
        const { metric, integration } = module.config.analysis;
        const reading = meterReading(displayed, metric, integration);
        const unit = displayed.status === 'demo' ? 'dB relativos' :
          reading?.unit ?? (Number.isFinite(displayed.calibration?.offset) ? 'dB SPL estimado' : 'dBFS');
        view.unit.textContent = 'Tiempo · ' + unit + (reading?.warming ? ' · Parcial' : '');
      }
      if (!view.meter) {
        // A horizontal spectrogram has frequency on the vertical axis.
        view.canvas.style.touchAction = module.type === 'spectrogram' && module.config.analysis.mode === 'horizontal' ? 'none' : '';
        drawChart(view.canvas, module, displayed, this.theme, view.cache, frozen?.at ?? now);
        if (view.feedbackTargets) this.updateFeedbackTargets(view, displayed);
        const reference = graphReference(module, displayed) ||
          (module.type === 'diagnostics' && view.cache.diagnosticInsufficient ? 'Señal insuficiente para el diagnóstico' : '') ||
          (module.type === 'target' && displayed.status === 'real' && view.cache.insufficient
            ? 'Señal insuficiente para comparar · usa señal de prueba' : '');
        view.note.classList.toggle('reference-needed', Boolean(reference));
        if (reference) view.canvas.setAttribute('aria-description', reference);
        else view.canvas.removeAttribute('aria-description');
        const candidate = displayed.status === 'real' && module.type === 'rta' && module.config.analysis.feedback
          ? view.cache.feedbackShown[0] : null;
        const feedbackNote = candidate && (candidate.held ? 'Aviso reciente · ' + Math.round(candidate.hz) + ' Hz' :
          candidate.status === 'high' ? 'Feedback · Riesgo alto' :
          candidate.status === 'rising' ? 'Crecimiento tonal' : 'Posible feedback');
        view.note.textContent = reference || view.cache.rangeNote || feedbackNote || (displayed.status === 'demo' ? 'Demo' : '');
      }
    }
  }

  updateFeedbackTargets(view, frame) {
    const targets = frame.status === 'real' && !frame.digital ? view.cache.feedbackTargets.filter(item => item.event) : [];
    const active = new Set();
    const height = targets.length ? view.canvas.clientHeight : 0;
    for (const target of targets) {
      const { event, top, left, right } = target;
      const id = noticeId(event);
      active.add(id);
      let control = view.feedbackButtons.get(id);
      if (!control) {
        control = button('', () => this.onFeedback(event), 'feedback-marker');
        control.setAttribute('aria-label', 'Etiquetar aviso de ' + event.hz.toFixed(1) + ' Hz');
        control.setAttribute('aria-haspopup', 'dialog');
        view.feedbackButtons.set(id, control);
        view.feedbackTargets.append(control);
      }
      // Enlarge the touch area without taking the hit zone of another marker.
      let start = Math.max(0, top - 13), end = Math.min(height, top + 31);
      for (const other of targets) {
        if (other === target || other.left >= right || other.right <= left) continue;
        const boundary = (other.top + top + 17) / 2;
        if (other.top < top) start = Math.max(start, boundary);
        if (other.top > top) end = Math.min(end, boundary);
      }
      // A held warning keeps its right end for the close button.
      const width = right - left - (target.held ? 32 : 0);
      const area = `left:${left}px;top:${start}px;width:${width}px;height:${Math.max(17, end - start)}px`;
      if (control.getAttribute('style') !== area) control.setAttribute('style', area);
    }
    for (const [id, control] of view.feedbackButtons) {
      if (active.has(id)) continue;
      control.remove();
      view.feedbackButtons.delete(id);
    }
    this.updateFeedbackClosers(view, frame);
    if (frame.status === 'real' && !frame.digital) {
      for (const { event } of view.cache.feedbackExpired ?? []) if (event) this.onFeedbackExpired(event);
    }
  }

updateFeedbackClosers(view, frame) {
    const held = frame.status === 'real' ? view.cache.feedbackTargets.filter(item => item.held) : [];
    const active = new Set();
    for (const { key, top, right, event, left } of held) {
      active.add(key);
      let control = view.feedbackClosers.get(key);
      if (!control) {
        control = button('', () => {
          dismissFeedback(key);
          view.dirty = true;
          this.schedule();
        }, 'feedback-marker feedback-close');
        control.setAttribute('aria-label', 'Cerrar aviso retenido');
        view.feedbackClosers.set(key, control);
        view.feedbackTargets.append(control);
      }
      const area = `left:${right - 32}px;top:${Math.max(0, top - 13)}px;width:44px;height:44px`;
      if (control.getAttribute('style') !== area) control.setAttribute('style', area);
    }
    for (const [key, control] of view.feedbackClosers) {
      if (active.has(key)) continue;
      control.remove();
      view.feedbackClosers.delete(key);
    }
  }

    unit(module, frame) {
    const { analysis } = module.config;
    const { mode, bandWidth } = analysis;
    const kind = representation(module.type, analysis);
    const resolution = frame?.fftSize
      ? ` · FFT ${frame.fftSize} · Δf ${frame.fftHz.toFixed(1)} Hz · ENBW ${frame.inputSpectrum.enbwHz.toFixed(1)} Hz` : '';
    const unit = spectrumUnit(kind);
    const fraction = kind === 'bands' ? ` · 1/${bandWidth} oct` + (mode === 'balance' ? '' : ' · trama') : '';
    if (module.type === 'spectrogram') {
      if (mode === 'difference') return 'Hz · Δ nivel (dB) · ' + unit + fraction + resolution;
      if (mode === 'feedback') return frame?.status === 'demo' ? 'Hz · Intensidad sintética' : 'Hz · Candidatos de feedback';
      const axes = mode === 'radial' ? 'Hz angular · Actual al exterior' :
        mode === 'horizontal' ? 'Tiempo · Frecuencia ↑' : 'Hz · Tiempo ↓';
      return axes + ' · ' + unit + fraction + resolution;
    }
    if (module.type === 'target') return 'Hz · dB relativos · ' + unit + fraction + resolution;
    if (module.type === 'diagnostics') return {
      stability: 'Hz · Desviación estándar (dB)', balance: 'Graves · Medios · Agudos · ' + (kind === 'bands' ? 'dBFS/grupo' : unit),
      drift: 'Hz · Δ dB respecto al inicio',
    }[mode] + fraction + resolution;
    if (module.type === 'history') return 'Tiempo · SPL';
    const prefix = module.type === 'persistence' && mode === 'density' ? 'Hz · Ocupación por nivel · ' : 'Hz · ';
    return prefix + unit + fraction + resolution;
  }

  paintMeter(visual, module, frame) {
    const { metric, lower, upper, integration } = module.config.analysis;
    const { appearance } = module.config;
    const reading = meterReading(frame, metric, integration);
    const demo = frame.status === 'demo';
    const relative = demo ? Math.round(demoMeterLevel(Math.floor(frame.timeMs / 100) / 10, metric)) : null;
    const key = JSON.stringify([module.config, frame.status, frame.calibration?.status, frame.calibration?.provenance, reading, relative]);
    if (key === visual.key) return;
    visual.key = key;
    const meter = visual.value.parentElement;
    const { textSize } = module.config.analysis;
    meter.toggleAttribute('data-grow', textSize > 0);
    meter.style.setProperty('--grow', textSize / 100);
    const min = reading?.unit === 'dBFS' ? -90 : lower;
    const max = reading?.unit === 'dBFS' ? 0 : upper;
    const [whole, decimal] = reading ? reading.value.toFixed(1).split('.') : ['—'];
    visual.value.replaceChildren(whole);
    if (decimal) visual.value.append(element('span', 'meter-dec', '.' + decimal));
    // Approximate width of the figure in em, so the large sizes can fill the panel.
    const em = [...whole].reduce((sum, character) => sum + (character === '-' ? .4 : .6), .5);
    visual.value.parentElement.style.setProperty('--em', em.toFixed(2));
    if (reading) visual.value.append(element('span', 'meter-unit', ' ' + reading.unit));
    visual.meta.textContent = !reading
      ? (frame.status === 'invalid' ? frameLabels.invalid :
        frame.calibration?.status === 'valid' ? 'Sin datos SPL' : 'Sin calibración SPL')
      : [metric, metrics[metric].integration ? (integration === 'session' ? 'Sesión' : integration + ' s') : metrics[metric].time,
        reading.warming ? 'Integración parcial' : null, frame.calibration?.provenance === 'apple-general' ? 'Apple General' : null].filter(Boolean).join(' · ');
    visual.bar.style.width = demo ? (relative + 35) * 4 + '%' :
      reading ? clamp((reading.value - min) / (max - min), 0, 1) * 100 + '%' : '0%';
    visual.demo.hidden = !demo;
    visual.demo.textContent = demo ? 'Demo · ' + relative + ' dB rel.' : '';
    visual.track.style.height = Math.ceil(appearance.line * 1.8) + 'px';
    visual.bar.style.background = cssGradient(appearance);
    visual.bar.style.opacity = String(appearance.fill);
    if (appearance.grid) visual.limits.replaceChildren(element('span', '', String(min)), element('span', '', String(max)));
    else visual.limits.textContent = '';
  }

  startDrag(event, id, kind) {
    const module = this.workspace.find(id);
    if (!this.workspace.editing || !module || this.workspace.maximized ||
      !event.isPrimary || (event.pointerType === 'mouse' && event.button !== 0)) return;
    const target = event.currentTarget;
    target.setPointerCapture(event.pointerId);
    const card = this.views.get(id).card;
    const origin = { x: event.clientX, y: event.clientY };
    const area = this.area();
    const box = floatingBox(module.rect, area);
    const width = card.offsetWidth, height = card.offsetHeight;
    const columns = this.columns();
    const grid = this.workspace.layout(columns);
    const dock = grid.get(id);
    const rowUnit = (height + 8) / module.rows;
    const columnUnit = (this.dock.clientWidth + 8) / columns;
    const scrollTop = this.dock.scrollTop;
    const changes = { box, dock, swap: null, moved: false };
    card.classList.add('dragging');
    const move = e => {
      if (e.pointerId !== event.pointerId) return;
      const dx = e.clientX - origin.x, dy = e.clientY - origin.y;
      if (!changes.moved && Math.hypot(dx, dy) < 4) return;
      changes.moved = true;
      if (module.floating) {
        changes.box = kind === 'move' ? { ...box, left: clamp(box.left + dx, 0, area.width - box.width),
          top: clamp(box.top + dy, 0, area.height - box.height) } :
          { ...box, width: clamp(box.width + dx, Math.min(140, box.width), area.width - box.left),
            height: clamp(box.height + dy, Math.min(92, box.height), area.height - box.top) };
        this.applyBox(card, changes.box);
      } else if (kind === 'size') {
        const span = clamp(dock.span + Math.round(dx / columnUnit), 1, columns - dock.column);
        const rows = clamp(dock.rows + Math.round(dy / rowUnit), 2, 12);
        const next = { ...dock, span, rows };
        if (fitsDock(next, grid, columns, [id])) {
          changes.dock = next;
          this.applyDockBox(card, next);
        }
      } else {
        const next = { ...dock,
          column: clamp(dock.column + Math.round(dx / columnUnit), 0, columns - dock.span),
          row: clamp(dock.row + Math.round((dy + this.dock.scrollTop - scrollTop) / rowUnit), 0, 2048),
        };
        card.style.transform = 'translate(' + clamp(dx, -width / 4, width / 4) + 'px,' + clamp(dy, -height / 4, height / 4) + 'px)';
        card.style.pointerEvents = 'none';
        const hovered = document.elementFromPoint(e.clientX, e.clientY)?.closest('.dock .module')?.dataset.module;
        const other = grid.get(hovered);
        changes.swap = hovered !== id && other?.span === dock.span && other.rows === dock.rows ? hovered : null;
        changes.dock = changes.swap || fitsDock(next, grid, columns, [id]) ? next : dock;
      }
    };
    const finish = e => {
      if (e.pointerId !== event.pointerId) return;
      target.removeEventListener('pointermove', move);
      target.removeEventListener('lostpointercapture', finish);
      target.removeEventListener('pointerup', finish);
      target.removeEventListener('pointercancel', finish);
      card.classList.remove('dragging');
      card.style.pointerEvents = '';
      card.style.transform = '';
      if (e.type === 'pointerup' && this.workspace.editing && (changes.moved || module.floating)) {
        if (module.floating) this.workspace.setBox(id, changes.box, area);
        else if (kind === 'size') this.workspace.resizeDock(id, columns === 1 ? module.span : changes.dock.span, changes.dock.rows, columns);
        else if (changes.swap) this.workspace.reorder(id, changes.swap, columns);
        else this.workspace.moveDock(id, changes.dock.column, changes.dock.row, columns);
      }
      this.commit();
    };
    target.addEventListener('pointermove', move);
    target.addEventListener('pointerup', finish);
    target.addEventListener('pointercancel', finish);
    target.addEventListener('lostpointercapture', finish);
  }
}

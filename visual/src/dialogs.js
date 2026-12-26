import { displayShift, referenceKey, representation, representations, spectrumUnit } from './spectral-display.js';
import { targetCurveFor, targetPresets } from './target-presets.js';
import { bandWidths, headers, modes } from './catalog.js';
import { octaveSmoothing } from './spectrum.js';
import { cssGradient, paletteStops } from './gradient.js';
import { defaultAppearance, feedbackHolds, metrics, registry } from './registry.js';
import { presets } from './workspace.js';
import { button, checkbox, decimalWheel, element, field, icon, numeric, select } from './ui.js';

import { parseCurve } from './dsp/spectra-calibration.mjs';
import { LivePanels } from './live/panels.js';
import { offsetConvention } from './live/profiles.js';

export class Dialogs {
  constructor({ dialog, workspace, views, commit, render, notify, live, startTest }) {
    Object.assign(this, { dialog, workspace, views, commit, render, notify, live, startTest });
    this.live = live;
    this.livePanels = new LivePanels(this, live);
    dialog.setAttribute('aria-labelledby', 'dialog-title');
    dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });
  }

  show(title, render) {
    const header = element('header', 'dialog-header');
    const heading = element('h2', '', title);
    heading.id = 'dialog-title';
    const close = button('×', () => this.dialog.close(), 'icon-button');
    close.setAttribute('aria-label', 'Cerrar');
    header.append(heading, close);
    const body = element('div', 'dialog-body');
    this.dialog.classList.remove('summary-dialog');
    this.dialog.replaceChildren(header, body);
    render(body);
    if (!this.dialog.open) this.dialog.showModal();
  }

  actions(body, entries) {
    const row = element('div', 'actions');
    for (const [label, callback, disabled, style] of entries) {
      const control = button(label, callback, style);
      control.disabled = Boolean(disabled);
      row.append(control);
    }
    body.append(row);
  }

  name(title, initial, action, cancel) {
    this.show(title, body => {
      const form = element('form');
      const input = element('input');
      Object.assign(input, { value: initial, required: true, maxLength: 60, type: 'text' });
      form.append(field('Nombre', input));
      const controls = element('div', 'actions');
      const submit = element('button', 'primary', 'Guardar');
      submit.type = 'submit';
      controls.append(button('Cancelar', cancel), submit);
      form.append(controls);
      form.onsubmit = event => { event.preventDefault(); if (input.value.trim()) action(input.value); };
      body.append(form);
      queueMicrotask(() => input.focus());
    });
  }

  workspaces() {
    const { workspace } = this;
    this.show('Workspaces', body => {
      const list = element('div', 'list');
      const custom = Object.entries(workspace.data.layouts).filter(([key]) => !Object.hasOwn(presets, key));
      for (const [key, { title }] of [...Object.entries(presets), ...custom]) {
        const item = button(title, () => {
          workspace.select(key);
          this.dialog.close();
          this.commit();
        });
        if (workspace.data.active === key) item.setAttribute('aria-current', 'true');
        list.append(item);
      }
      body.append(list);
      this.actions(body, [
        ['Guardar distribución', () => this.name('Guardar workspace', workspace.current.title, name => {
          if (!workspace.saveLayout(name)) return this.notify('Límite de workspaces alcanzado.');
          this.commit();
          this.dialog.close();
        }, () => this.workspaces())],
        ['Restablecer layout', () => this.show('Restablecer layout', contents => {
          contents.append(element('p', 'muted', 'Se recuperará la distribución inicial de este workspace.'));
          this.actions(contents, [['Cancelar', () => this.workspaces()], ['Restablecer', () => {
            workspace.reset(); this.commit(); this.dialog.close();
          }, false, 'danger']]);
        }), !workspace.editing],
      ]);
      if (!workspace.editing) body.append(element('p', 'muted', 'Activa Edit para restablecer la distribución.'));
    });
  }

  compaction() {
    if (!this.workspace.editing) return;
    this.show('Compactar distribución', body => {
      const choices = [['vertical', 'Vertical', 'Desplaza hacia arriba'],
        ['horizontal', 'Horizontal', 'Desplaza hacia la izquierda'],
        ['auto', 'Automática', 'Aprovecha los huecos de la cuadrícula']];
      const list = element('div', 'list');
      for (const [mode, label, detail] of choices) {
        const item = button(label, () => {
          const changed = this.workspace.compact(this.views.columns(), mode);
          this.dialog.close();
          this.commit();
          if (!changed) this.notify('La distribución ya está compactada en esa dirección.');
        });
        item.append(element('span', 'muted', detail));
        item.setAttribute('aria-label', label);
        list.append(item);
      }
      body.append(list);
      this.actions(body, [['Deshacer última compactación', () => {
        this.workspace.undoCompaction(); this.dialog.close(); this.commit();
      }, !this.workspace.canUndoCompaction]]);
    });
  }

  add() {
    if (!this.workspace.editing) return;
    this.show('Agregar módulo', body => {
      const options = select([['dock', 'Acoplado'], ['float', 'Flotante']], 'dock', () => {});
      body.append(field('Posición', options), element('p', 'muted', 'Las variantes se eligen en Analysis de cada módulo.'));
      const list = element('div', 'list');
      for (const [type, definition] of Object.entries(registry)) {
        const item = button('', () => {
          const added = this.workspace.add(type, { floating: options.value === 'float' });
          if (!added) return this.notify('Límite de módulos alcanzado.');
          this.commit(); this.dialog.close();
        });
        const name = element('span');
        name.append(icon(definition.icon), definition.title);
        item.append(name, element('span', '', '＋'));
        list.append(item);
      }
      body.append(list);
    });
  }

  module(id, tab = 'Analysis') {
    const module = this.workspace.find(id);
    if (!module) return;
    this.show(module.name, body => {
      const tabs = element('div', 'tabs');
      for (const key of ['Analysis', 'Appearance', 'Module']) {
        const item = button(key, () => this.module(id, key));
        item.setAttribute('aria-pressed', String(tab === key));
        tabs.append(item);
      }
      body.append(tabs);
      if (tab === 'Appearance') this.appearance(body, module);
      else if (tab === 'Analysis') this.analysis(body, module);
      else this.moduleActions(body, module);
    });
  }

  update(module, group, diff) {
    const config = module.config;
    this.workspace.configure(module.id, { ...config, [group]: { ...config[group], ...diff } });
    this.commit();
  }

  appearance(body, module) {
    const appearance = module.config.appearance;
    const update = diff => this.update(module, 'appearance', diff);
    body.append(field('Encabezado', select(headers, module.config.header, header => {
      this.workspace.configure(module.id, { ...module.config, header }); this.commit();
    })));
    const group = [['Spectral', 'FLUX · Spectral'], ['Smaart', 'Smaart'], 'Ice', 'Heat', 'Custom'];
    body.append(field('Paleta', select(group, appearance.palette, value => {
      if (value === 'Custom') return this.gradient(module);
      update({ palette: value, stops: paletteStops(value) });
    })), field('Dirección', select([
      ['horizontal', 'Horizontal'], ['vertical', 'Vertical'], ['diagonal', 'Diagonal'], ['solid', 'Sólido'],
    ], appearance.direction, direction => update({ direction }))));
    const ranges = [['Opacidad de fondo', 'background', 0, 1, .01], ['Opacidad del relleno', 'fill', 0, 1, .01],
      ['Grosor de línea', 'line', .5, 5, .1], ['Opacidad de marcadores', 'markers', 0, 1, .01]];
    for (const [label, key, min, max, step] of ranges) {
      const slider = numeric('range', appearance[key], value => update({ [key]: value }), { min, max, step });
      const readout = element('output', '', key === 'line' ? appearance[key] + ' px' : Math.round(appearance[key] * 100) + '%');
      const control = element('span', 'range-control');
      slider.setAttribute('aria-label', label);
      slider.oninput = () => { readout.textContent = key === 'line' ? slider.value + ' px' : Math.round(slider.value * 100) + '%'; };
      control.append(slider, readout);
      body.append(field(label, control));
    }
    body.append(field('Cuadrícula', checkbox(appearance.grid, grid => update({ grid }))));
    this.actions(body, [['Editar colores', () => this.gradient(module)],
      ['Restaurar apariencia', () => {
        update(defaultAppearance(module.floating)); this.module(module.id, 'Appearance');
      }]]);
  }

  gradient(module) {
    let draft = structuredClone(module.config.appearance);
    const draw = () => this.show('Editor de degradado', body => {
      const preview = element('div', 'gradient-preview');
      const refresh = () => {
        const stops = [...draft.stops].sort((a, b) => a.position - b.position);
        preview.style.background = cssGradient({ ...draft, stops });
      };
      body.append(preview, field('Interpolación', select([['smooth', 'Suave'], ['stepped', 'Escalonada']], draft.interpolation, value => {
        draft.interpolation = value; refresh();
      })), field('Dirección', select([['horizontal', 'Horizontal'], ['vertical', 'Vertical'],
        ['diagonal', 'Diagonal'], ['solid', 'Sólido']], draft.direction, value => {
        draft.direction = value; refresh();
      })));
      const stops = element('div', 'stops');
      draft.stops.forEach((stop, index) => {
        const row = element('div', 'stop');
        const color = element('input');
        color.type = 'color';
        color.value = stop.color;
        color.setAttribute('aria-label', 'Color ' + (index + 1));
        color.oninput = () => { stop.color = color.value; refresh(); };
        const slider = numeric('range', Math.round(stop.position * 100), () => {}, { min: 0, max: 100, step: 1 });
        slider.setAttribute('aria-label', 'Posición del punto ' + (index + 1));
        const percent = element('span', 'muted', slider.value + '%');
        slider.oninput = () => { stop.position = Number(slider.value) / 100; percent.textContent = slider.value + '%'; refresh(); };
        const remove = button('×', () => { draft.stops.splice(index, 1); draw(); }, 'icon-button');
        remove.disabled = draft.stops.length <= 2;
        remove.setAttribute('aria-label', 'Eliminar punto ' + (index + 1));
        row.append(color, slider, percent, remove);
        stops.append(row);
      });
      body.append(stops);
      refresh();
      this.actions(body, [
        ['Agregar punto', () => { draft.stops.push({ color: '#00BFEF', position: .5 }); draw(); }, draft.stops.length >= 16],
        ['Restaurar', () => {
          const defaults = defaultAppearance(module.floating);
          Object.assign(draft, { stops: defaults.stops, direction: defaults.direction, interpolation: defaults.interpolation });
          draw();
        }],
        ['Cancelar', () => this.module(module.id, 'Appearance')],
        ['Aplicar', () => { this.update(module, 'appearance', { ...draft, palette: 'Custom' }); this.module(module.id, 'Appearance'); }, false, 'primary'],
      ]);
    });
    draw();
  }

  analysis(body, module) {
    const { analysis } = module.config;
    const update = diff => this.update(module, 'analysis', diff);
    const { type } = module;
    const kind = representation(type, analysis);
    const frame = this.live.sample();
    const shift = displayShift(type, analysis, frame);
    const unit = spectrumUnit(kind);
    if ('averageSeconds' in analysis && analysis.mode !== 'feedback') {
      body.append(field('Average (segundos; 0 = Off)', decimalWheel('Average (segundos; 0 = Off)', analysis.averageSeconds, {
        min: 0, max: 10, digits: 2, signed: false, unit: 's', onChange: averageSeconds => update({ averageSeconds }),
      }).node));
    }
    if ('smoothing' in analysis && kind && kind !== 'bands') {
      body.append(field('Suavizado (octavas)', select(octaveSmoothing, analysis.smoothing, smoothing => update({ smoothing }))));
    }
    if (modes[module.type]) body.append(field('Visualización', select(modes[module.type], analysis.mode, mode => {
      const diff = { mode };
      if (type === 'diagnostics') Object.assign(diff, { minimum: undefined, maximum: undefined });
      if (type === 'spectrogram' && mode === 'bands') diff.representation = 'bands';
      update(diff); this.module(module.id, 'Analysis');
    })));
    if (kind && type !== 'rta') body.append(field('Representación espectral', select(representations, kind, value => {
      const mode = analysis.mode === 'bands' && value !== 'bands' ? 'vertical' : analysis.mode;
      update({ representation: value, mode }); this.module(module.id, 'Analysis');
    })));
    if (kind === 'bands') {
      body.append(field('Bandas', select(bandWidths, analysis.bandWidth, bandWidth => {
        update({ bandWidth }); this.module(module.id, 'Analysis');
      })), element('p', 'muted', 'La potencia se integra en cada banda. La trama indica un ancho inferior a dos bins FFT.'));
    }
    if (module.type === 'spectrogram' && analysis.mode === 'difference') {
      body.append(element('p', 'muted', 'Compara el nivel con una referencia del canal 1 tomada con la misma unidad, resolución y ajustes de procesamiento.'));
      const status = element('p', 'muted', frame.spectralReferences?.has(referenceKey(analysis)) ? 'Referencia capturada.' : '');
      status.setAttribute('role', 'status');
      this.actions(body, [['Tomar espectro de referencia', () => {
        status.textContent = this.live.spectralReference(analysis) ? 'Referencia capturada.' : 'Inicia una captura válida.';
      }]]);
      body.append(status);
    }
    if (module.type === 'rta') {
      body.append(field('Marcadores de posible feedback', checkbox(analysis.feedback, feedback => update({ feedback }))),
        field('Duración de los avisos (s)', select(feedbackHolds, analysis.feedbackHold,
          feedbackHold => update({ feedbackHold }))),
        field('Curva objetivo (gris)', select([['Off', 'Sin curva'], ...targetPresets.map(name => [name, name])],
          analysis.targetPreset, targetPreset => { update({ targetPreset }); this.module(module.id, 'Analysis'); })),
        element('p', 'muted', 'La curva del RTA es relativa al ruido rosa y se ajusta sola al nivel medido; no indica un SPL objetivo.'));
      if (analysis.targetPreset !== 'Off') {
        for (const [label, key, min, max, show] of [
          ['Posición de la curva (dB)', 'targetOffset', -40, 40, value => (value > 0 ? '+' : '') + value + ' dB'],
          ['Rango alrededor (± dB)', 'targetRange', 0, 12, value => '±' + value + ' dB'],
        ]) {
          const slider = numeric('range', analysis[key], value => update({ [key]: value }), { min, max, step: 1 });
          const readout = element('output', '', show(analysis[key]));
          const control = element('span', 'range-control');
          slider.setAttribute('aria-label', label);
          slider.oninput = () => { readout.textContent = show(Number(slider.value)); update({ [key]: Number(slider.value) }); };
          control.append(slider, readout);
          body.append(field(label, control));
        }
        body.append(field('La curva sigue el nivel', checkbox(analysis.targetFollow, targetFollow => update({ targetFollow }))));
      }
      if (analysis.targetPreset === 'Custom') {
        const curve = Object.assign(element('textarea'), { rows: 4, maxLength: 16000, value: analysis.targetCurve,
          placeholder: 'Frecuencia en Hz y nivel en dB' });
        const status = element('p', 'muted');
        status.setAttribute('role', 'status');
        body.append(field('Puntos de la curva', curve), status);
        this.actions(body, [['Guardar curva', () => {
          try {
            parseCurve(curve.value);
            update({ targetCurve: curve.value });
            status.textContent = 'Curva guardada.';
          } catch { status.textContent = 'Introduce al menos dos frecuencias distintas con niveles válidos.'; }
        }]]);
      }
      body.append(field('Resolución FFT compartida (muestras)', select(['2048', '4096', '8192', '16384'], String(this.live.inputs.fftSize ?? 8192),
          resolution => {
            try { this.live.setResolution(Number(resolution)); }
            catch (error) { this.notify(error.message); }
          })),
        field('Interpolación gráfica', select([['curve', 'Curva acotada'], ['linear', 'Lineal']], analysis.interpolation,
          interpolation => update({ interpolation }))),
        field('Retención de pico', checkbox(analysis.peakHold, peakHold => update({ peakHold }))),
        element('p', 'muted', 'El suavizado fraccional actúa en pico/bin y densidad. Los marcadores usan la resolución completa de la FFT.'));
      if (analysis.feedback) this.actions(body, [['Avisos recientes', () => this.livePanels.recentFeedback()],
        ['Etiquetar espectro', () => this.livePanels.dataset()]]);
    }
    if (module.type === 'target') {
      body.append(element('p', 'muted', 'Los puntos objetivo representan la forma relativa de la densidad espectral de potencia. La comparación quita la diferencia de nivel global.'));
      const curve = Object.assign(element('textarea'), { rows: 4, maxLength: 16000, value: targetCurveFor(analysis.targetPreset, analysis.targetCurve),
        placeholder: '20 -6\n1000 0\n20000 -6' });
      const status = element('p', 'muted');
      status.setAttribute('role', 'status');
      const preset = select(targetPresets, analysis.targetPreset, targetPreset => {
        update({ targetPreset });
        curve.value = targetCurveFor(targetPreset, this.workspace.find(module.id).config.analysis.targetCurve);
        status.textContent = '';
      });
      body.append(field('Preset de curva objetivo', preset));
      if (kind !== 'bands') body.append(field('Suavizar también la referencia', checkbox(analysis.smoothTarget,
        smoothTarget => update({ smoothTarget }))));
      body.append(field('Tolerancia visual (dB)', numeric('number', analysis.tolerance,
        tolerance => update({ tolerance }), { min: .5, max: 12, step: .5 })),
        field('Curva objetivo (Hz y dB)', curve),
        field('Umbral mínimo de señal (dBFS)', numeric('number', analysis.signalFloor,
          signalFloor => update({ signalFloor }), { min: -100, max: -25, step: 1 })),
        element('p', 'muted', 'Una frecuencia y un nivel por línea. La comparación usa una referencia estable en la parte activa del espectro.'),
        status);
      this.actions(body, [['Guardar curva objetivo', () => {
        try {
          if (curve.value.trim()) parseCurve(curve.value);
          update({ targetCurve: curve.value, targetPreset: 'Custom' });
          preset.value = 'Custom';
          status.textContent = curve.value.trim() ? 'Curva guardada.' : 'Curva eliminada.';
        } catch { status.textContent = 'Introduce al menos dos frecuencias distintas con niveles válidos.'; }
      }]]);
    }
    if ('seconds' in analysis) body.append(field('Historial (s)', select(['6', '12', '30', '60'], analysis.seconds, seconds => update({ seconds }))));
    if (module.type === 'waterfall') body.append(field('Estilo del Waterfall', select(['Malla', 'Capas', 'Superficie'], analysis.style, style => update({ style }))));
    if ('metric' in analysis) {
      const metric = metrics[analysis.metric];
      body.append(field('Métrica', select(Object.keys(metrics), analysis.metric, value => {
        update({ metric: value }); this.module(module.id, 'Analysis');
      })), field('Ponderación frecuencial', element('strong', '', metric.weighting)));
      if (module.type === 'meter') {
        const show = value => value ? value + ' %' : 'Normal';
        const slider = numeric('range', analysis.textSize, textSize => update({ textSize }), { min: 0, max: 100, step: 1 });
        const readout = element('output', '', show(analysis.textSize));
        const control = element('span', 'range-control');
        slider.setAttribute('aria-label', 'Tamaño de la cifra');
        slider.oninput = () => { readout.textContent = show(Number(slider.value)); update({ textSize: Number(slider.value) }); };
        control.append(slider, readout);
        body.append(field('Tamaño de la cifra', control));
      }
      if (metric.time) body.append(field('Respuesta temporal', element('strong', '', metric.time)));
      if (metric.integration) body.append(field('Integración', select([
        ['1', '1 s'], ['10', '10 s'], ['30', '30 s'], ['60', '1 min'], ['300', '5 min'], ['900', '15 min'], ['session', 'Sesión'],
      ], analysis.integration, integration => update({ integration }))));
      body.append(field('Límite visual inferior', numeric('number', analysis.lower, lower => update({ lower }), { min: 20, max: 139 })),
        field('Límite visual superior', numeric('number', analysis.upper, upper => update({ upper }), { min: analysis.lower + 1, max: 140 })),
        element('p', 'muted', 'Sin perfil de sensibilidad se muestran dBFS. El SPL validado requiere evidencia física y rango verificado.'));
    }
    if (kind) body.append(element('h3', 'analysis-visual-heading', 'Controles visuales'));
    if (kind) {
      body.append(field('Sensibilidad visual (dB)', decimalWheel('Sensibilidad visual (dB)', analysis.visualSensitivity, {
        min: -30, max: 60, increment: 1, digits: 0, onChange: visualSensitivity => { update({ visualSensitivity }); this.module(module.id, 'Analysis'); },
      }).node), element('p', 'muted', 'Desplaza solo la escala del gráfico. No modifica el PCM, la ganancia de captura, los niveles espectrales en dBFS ni el SPL; las etiquetas del eje conservan el nivel real.'));
    }
    if (module.type === 'diagnostics') {
      body.append(field('Escala vertical', select([['auto', 'Automática'], ['manual', 'Manual']], analysis.rangeMode, rangeMode => {
        update({ rangeMode }); this.module(module.id, 'Analysis');
      })));
    }
    if ('minimum' in analysis && analysis.rangeMode !== 'auto') {
      const scale = (label, key, min, max) => field(label,
        numeric('number', analysis[key] + shift,
          value => { update({ [key]: value - shift }); this.module(module.id, 'Analysis'); },
          { min: min + shift, max: max + shift, step: 1 }));
      body.append(scale('Escala mínima (dB)', 'minimum', module.type === 'diagnostics' && analysis.mode === 'stability' ? 0 : -150, analysis.maximum - 1),
        scale('Escala máxima (dB)', 'maximum', analysis.minimum + 1, module.type === 'diagnostics' ? 120 : 30));

    }
    if (module.type === 'spectrogram') {
      const limit = (label, key, min, max) => field(label,
        numeric('number', analysis[key] + shift, displayValue => {
          const value = displayValue - shift;
          const next = key === 'floor' && analysis.threshold === analysis.floor ? { floor: value, threshold: value } : { [key]: value };
          update(next); this.module(module.id, 'Analysis');
        }, { min: min + shift, max: max + shift, step: 1 }));
      if (!['difference', 'feedback'].includes(analysis.mode)) body.append(limit(`Piso (${unit})`, 'floor', -120, analysis.ceiling - 1),
        limit(`Techo (${unit})`, 'ceiling', analysis.floor + 1, 0),
        limit(`Umbral de color (${unit})`, 'threshold', analysis.floor, analysis.ceiling));
      body.append(
        field('Interpolación visual', select([['smooth', 'Suave'], ['nearest', 'Por banda']], analysis.interpolation,
          interpolation => update({ interpolation }))));
    }
  }

  moduleActions(body, module) {
    const { workspace, views } = this;
    const { id } = module;
    const layout = (action) => () => { action(); this.commit(); this.dialog.close(); };
    this.actions(body, [
      [views.frozen.has(id) ? 'Unfreeze' : 'Freeze', () => { views.freeze(id); this.dialog.close(); }],
      ['Duplicate', layout(() => workspace.duplicate(id)), !workspace.editing],
      [module.floating ? 'Dock' : 'Float', layout(() => workspace.float(id)), !workspace.editing],
      [workspace.maximized === id ? 'Restore' : 'Maximize', layout(() => workspace.maximize(id))],
      ['Rename', () => this.name('Renombrar módulo', module.name, name => {
        workspace.rename(id, name); this.commit(); this.dialog.close();
      }, () => this.module(id, 'Module'))],
      ['Save preset', () => this.name('Guardar preset de módulo', module.name, name => {
        const list = workspace.data.modulePresets;
        const index = list.findIndex(item => item.type === module.type && item.name === name.trim());
        const record = { type: module.type, name: name.trim(), config: structuredClone(module.config) };
        if (index >= 0) list[index] = record;
        else if (list.length < 100) list.push(record);
        else return this.notify('Límite de presets alcanzado.');
        this.commit(); this.dialog.close();
      }, () => this.module(id, 'Module'))],
      ['Load preset', () => this.show('Cargar preset de módulo', panel => {
        const list = element('div', 'list');
        for (const preset of workspace.data.modulePresets.filter(item => item.type === module.type)) {
          list.append(button(preset.name, layout(() => workspace.configure(id, preset.config))));
        }
        panel.append(list);
      }), !workspace.data.modulePresets.some(item => item.type === module.type)],
      ['Remove', () => this.show('Eliminar módulo', panel => {
        panel.append(element('p', '', module.name));
        this.actions(panel, [['Cancelar', () => this.module(id, 'Module')],
          ['Eliminar', layout(() => workspace.remove(id)), false, 'danger']]);
      }), !workspace.editing, 'danger'],
    ]);
    if (!workspace.editing) body.append(element('p', 'muted', 'Activa Edit para cambiar la distribución.'));
    if (workspace.editing && module.floating) {
      this.actions(body, [
        ['Traer al frente', layout(() => workspace.stack(id))],
        ['Enviar al fondo', layout(() => workspace.stack(id, false))],
      ]);
    }
    if (workspace.editing && !module.floating) {
      const columns = this.views.columns();
      const box = workspace.layout(columns).get(id);
      const position = (column, row) => {
        if (!workspace.moveDock(id, column, row, columns)) this.notify('La ubicación está ocupada o fuera de la cuadrícula.');
        this.commit(); this.module(id, 'Module');
      };
      const resize = (span, rows) => {
        if (!workspace.resizeDock(id, span, rows, columns)) this.notify('No hay espacio libre para ese tamaño.');
        this.commit(); this.module(id, 'Module');
      };
      const columnInput = numeric('number', box.column + 1, () => {}, { min: 1, max: columns, required: true });
      const rowInput = numeric('number', box.row + 1, () => {}, { min: 1, max: 2049, required: true });
      if (columns > 1) body.append(field('Columna', columnInput));
      body.append(field('Fila', rowInput));
      this.actions(body, [['Mover a esta celda', () => {
        if (columnInput.reportValidity() && rowInput.reportValidity()) {
          position(columnInput.valueAsNumber - 1, rowInput.valueAsNumber - 1);
        }
      }]]);
      if (columns > 1) body.append(field('Ancho en columnas',
        numeric('number', module.span, span => resize(span, module.rows), { min: 1, max: columns })));
      body.append(field('Alto en filas', numeric('number', module.rows, rows => resize(module.span, rows), { min: 2, max: 12 })));
    }
  }

  settings() {
    const data = this.workspace.data;
    this.show('Ajustes', body => {
      body.append(field('Tema', select([['dark', 'Precision Glass'], ['daylight', 'Outdoor Daylight']], data.theme, theme => {
        data.theme = theme; this.commit();
      })), field('Ocultar cabecera en Live', checkbox(data.autoHide, enabled => {
        data.autoHide = enabled; this.commit();
      })));
      this.actions(body, [['Resumen de medición', () => this.livePanels.summary()], ['Calibración SPL', () => this.calibration()],
        ['Entrada de audio', () => this.livePanels.input()], ['Ejemplos espectrales', () => this.livePanels.dataset()]]);
    });
  }

  calibration(edit = false) {
    const stored = this.workspace.data.calibrationDraft;
    this.show('Calibración SPL', body => {
      const status = this.live.sample().calibration?.status;
      const pending = this.live.pendingInputProfile;
      if (pending) {
        body.append(element('p', 'muted', 'Confirma el perfil solo en la misma unidad, micrófono y ganancia en los que se calibró.'));
        this.actions(body, [['Confirmar ' + pending.name + ' para esta captura', () => {
          if (this.live.confirmInputProfile()) this.calibration();
        }]]);
      }
      this.livePanels.appleGeneralControls(body, () => this.calibration());
      const offset = this.live.appleGeneralActive ? this.live.run.calibration.offset : this.live.profile?.offset;
      body.append(element('p', '', status === 'valid' ? 'Perfil con verificación física registrada' :
        status === 'estimated' ? 'SPL estimado' : 'Sin calibración SPL'),
        element('p', 'muted', Number.isFinite(offset) ? 'Offset guardado: ' +
          (offset > 0 ? '+' : '') + offset.toFixed(1) + ' dB' : 'Introduce el offset manual en Perfil y offset.'),
        element('p', 'muted', offsetConvention(offset)));
      let reference = stored.reference;
      if (edit) body.append(field('Referencia del borrador (dB SPL)', numeric('number', reference, value => {
        reference = value;
      }, { min: 50, max: 140, step: .1 })));
      this.actions(body, edit ? [
        ['Cancel', () => this.calibration()],
        ['Apply · guardar borrador', () => { stored.reference = reference; this.commit(); this.calibration(); }, false, 'primary'],
      ] : [['Volver', () => this.settings()], ['Edit', () => this.calibration(true)],
        ['Perfil y offset', () => this.livePanels.profile()], ['Apple General', () => this.livePanels.appleGeneral()]]);
    });
  }
}

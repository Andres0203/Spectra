import { parseCurve } from '../dsp/spectra-calibration.mjs';
import { button, checkbox, decimalWheel, element, field, numeric, select } from '../ui.js';
import { metrics } from '../registry.js';
import { parseCalibrationFile } from './calibration-file.js';
import { inputProfile, offsetConvention, sameProfileRoute } from './profiles.js';

const levelText = db => Number.isFinite(db) ? db.toFixed(1) + ' dBFS' : 'sin energía';
const powerText = value => levelText(10 * Math.log10(value));
const amplitudeText = value => levelText(20 * Math.log10(Math.abs(value)));
const reported = value => value === false ? 'desactivado' : value === true ? 'activo' : 'sin informar';

function table(rows) {
  const node = element('table', 'summary-table');
  for (const [index, cells] of rows.entries()) {
    const row = element('tr');
    row.append(...cells.map(cell => element(index ? 'td' : 'th', '', cell)));
    node.append(row);
  }
  return node;
}

function measurementSummary(live, frame, spectrum) {
  const { offset, status, provenance } = frame.calibration ?? {};
  const calibrated = Number.isFinite(offset);
  const shift = calibrated ? offset : 0;
  const number = value => Number.isFinite(value) ? (value + shift).toFixed(1) : '—';
  const leq = (meter, seconds) => {
    const item = meter.rolling.find(entry => Math.abs(entry.seconds - seconds) < .005);
    return item ? number(item.level) + (item.ready ? '' : ' *') : '—';
  };
  const profile = provenance === 'apple-general' ? 'Apple General' : live.run?.profile?.name ?? 'sin perfil';
  const evidence = live.run?.captureEvidence;
  const processing = [['AGC', 'autoGainControl'], ['Eco', 'echoCancellation'], ['Ruido', 'noiseSuppression']]
    .map(([label, key]) => label + ': ' + reported(evidence?.requested?.[key]) + ' → ' + reported(evidence?.reported?.[key]));
  const { rateHz, gaps, invalidObservations, missingMessages } = live.diagnostics ?? {};
  const lines = [
    new Date().toLocaleString('es-ES') + ' · ' + (live.run?.source?.routeLabel || 'Ruta de audio del sistema') +
      ' · ganancia: ' + (live.inputs.gain || 'sin identificar'),
    rateHz + ' Hz · FFT ' + frame.fftSize + ' · discontinuidades ' + gaps + ' · inválidas ' + invalidObservations +
      ' · reportes perdidos ' + missingMessages,
    frame.digital ? 'Señal de prueba digital: ' + frame.digital : 'Solicitado → reportado · ' + processing.join(' · '),
    'Perfil: ' + profile + ' · ' + (calibrated ? 'offset ' + offset.toFixed(2) + ' dB · SPL ' +
      (status === 'valid' ? 'con verificación registrada' : 'estimado') : 'sin offset'),
  ];
  const references = (live.references ?? []).map((item, index) => (index + 1) + ') ' + item.offset.toFixed(2) +
    ' dB · ref. ' + item.referenceDb.toFixed(1) + ' ' + item.weighting);
  const unit = calibrated ? 'dB (dBFS + offset)' : 'dBFS';
  return [
    ...lines.map(line => element('p', 'summary-line', line)),
    element('h3', '', 'Niveles · ' + unit),
    table([['', 'Fast', 'Slow', 'Leq 10 s', 'Leq 30 s', 'Pico'],
      ...['A', 'C', 'Z'].map(key => {
        const meter = frame.meters[key];
        return ['L' + key, number(meter.fast), number(meter.slow), leq(meter, 10), leq(meter, 30), number(meter.peak)];
      })]),
    element('p', 'muted', '* Integración todavía incompleta. Pico: máximo desde el inicio de la captura.'),
    element('h3', '', 'Bandas de 1/3 de octava · ' + unit + ' · media de ' + spectrum.seconds.toFixed(0) + ' s' +
      (spectrum.curveApplied ? ' · con curva de corrección' : '')),
    bandList(spectrum.bands, number),
    element('p', 'muted', 'Las bandas de 20 Hz y 20 kHz están recortadas al rango de análisis.'),
    element('h3', '', 'Referencias medidas en esta sesión'),
    element('p', 'summary-line', references.join('  |  ') || 'Ninguna'),
  ];
}

// ISO 266 nominal labels, so bands line up with other analysers.
const nominalHz = [20, 25, 31.5, 40, 50, 63, 80, 100, 125, 160, 200, 250, 315, 400, 500, 630, 800, 1000,
  1250, 1600, 2000, 2500, 3150, 4000, 5000, 6300, 8000, 10000, 12500, 16000, 20000];
function nominalLabel(hz) {
  const value = nominalHz.reduce((best, item) => Math.abs(Math.log(item / hz)) < Math.abs(Math.log(best / hz)) ? item : best);
  return value < 1000 ? String(value).replace('.', ',') + ' Hz' : String(value / 1000).replace('.', ',') + ' kHz';
}

function bandList(bands, number) {
  const list = element('div', 'summary-bands');
  for (const { hz, dbfs } of bands) {
    const cell = element('div');
    cell.append(element('span', 'muted', nominalLabel(hz)),
      element('strong', '', number(dbfs)));
    list.append(cell);
  }
  return list;
}

function textInput(value, placeholder = '') {
  return Object.assign(element('input'), { value, placeholder, maxLength: 100 });
}

const noticeLabels = { feedback: 'Feedback', 'non-feedback': 'Falso positivo', uncertain: 'Dudoso' };
const noticeFrequency = event => event.hz.toLocaleString('es-ES', { maximumFractionDigits: 1 }) + ' Hz';
const noticeTime = event => event.time.toLocaleString('es-ES', { maximumFractionDigits: 1 }) + ' s';

export class LivePanels {
  constructor(dialogs, live) { Object.assign(this, { dialogs, live }); }

  // Static page meant to be screenshotted: every figure is taken at one instant.
  summary() {
    const { live, dialogs } = this;
    dialogs.show('Resumen de medición', body => {
      dialogs.dialog.classList.add('summary-dialog');
      const status = element('p', 'muted', 'Leyendo la captura…');
      status.setAttribute('role', 'status');
      body.append(status);
      const render = async () => {
        try {
          const spectrum = await live.summary();
          if (!status.isConnected) return;
          body.replaceChildren(...measurementSummary(live, live.sample(), spectrum));
          dialogs.actions(body, [['Volver', () => dialogs.settings()], ['Actualizar', () => this.summary(), false, 'primary']]);
        } catch (error) {
          status.textContent = error.message + ' Inicia una captura y vuelve a abrir el resumen.';
          dialogs.actions(body, [['Volver', () => dialogs.settings()]]);
        }
      };
      void render();
    });
  }

  input() {
    const { live, dialogs } = this;
    dialogs.show('Entrada de audio', body => {
      const { deviceId, gain, selected, profiles } = live.inputs;
      const choices = [['', 'Entrada del sistema']];
      if (deviceId) choices.push([deviceId, 'Entrada guardada']);
      const picker = select(choices, deviceId, () => {});
      const gainInput = textInput(gain, 'Identifica el ajuste físico de ganancia');
      const profilePicker = select([['', 'Automático'], ['off', 'Sin perfil'], ...profiles.map(({ id, name }) => [id, name])], selected, () => {});
      const controls = [picker, gainInput, profilePicker];
      for (const control of controls) control.disabled = live.active;
      body.append(field('Dispositivo', picker), field('Identificador de ganancia', gainInput), field('Perfil de entrada', profilePicker));
      const available = element('p', 'muted');
      available.setAttribute('role', 'status');
      body.append(available);
      const populate = items => {
        const selection = picker.value;
        picker.replaceChildren(new Option('Entrada del sistema', ''));
        if (selection && !items.some(item => item.deviceId === selection)) {
          picker.append(new Option('Entrada guardada · sin verificar', selection));
        }
        for (const { deviceId: id, label } of items) {
          if (!id) continue;
          const option = Array.from(picker.options).find(item => item.value === id);
          if (option) option.textContent = label ?? 'Entrada guardada';
          else picker.append(new Option(label ?? 'Entrada ' + picker.options.length, id));
        }
        picker.value = selection;
        const count = items.filter(item => item.deviceId && item.deviceId !== 'default').length;
        available.textContent = count ? count + (count === 1 ? ' entrada identificada por el navegador.' : ' entradas identificadas por el navegador.') :
          'Solo está disponible la selección del sistema. Consulta con permiso para actualizar la lista.';
      };
      void live.listDevices().then(populate).catch(error => { available.textContent = error.message; });
      if (!live.active) {
        const grant = button('Consultar entradas con permiso', async () => {
          grant.disabled = true;
          try { populate(await live.listDevices({ permission: true })); }
          catch (error) { dialogs.notify(error.message); }
          finally { grant.disabled = false; }
        });
        body.append(grant);
      }
      if (!live.active) {
        const signals = [['silence', 'Silencio digital'], ['white', 'Ruido blanco'], ['pink', 'Ruido rosa'], ['tone', 'Tono']];
        const frequency = numeric('number', 60, () => {}, { min: 1, max: 20000, step: .1 });
        frequency.disabled = true;
        const kind = select(signals, 'silence', value => { frequency.disabled = value !== 'tone'; });
        body.append(field('Señal de prueba digital', kind), field('Frecuencia del tono (Hz)', frequency));
        dialogs.actions(body, [['Iniciar prueba digital', () => {
          if (kind.value === 'tone' && (!frequency.checkValidity() || !Number.isFinite(frequency.valueAsNumber))) {
            dialogs.notify('Introduce una frecuencia válida.');
            return;
          }
          dialogs.dialog.close();
          void dialogs.startTest({ kind: kind.value, frequencyHz: frequency.valueAsNumber });
        }]]);
      }
      body.append(element('p', 'muted', 'Safari solo permite elegir las entradas que enumera. Si iPadOS presenta los micrófonos internos como una sola entrada, no se puede seleccionar ni verificar frontal o trasero. Las interfaces externas usan el canal 1.'));
      if (live.run?.source) body.append(element('p', 'muted', 'Entrada activa: ' +
        (live.run.source.routeLabel || 'Ruta de audio del sistema')));
      if (live.pendingInputProfile) {
        dialogs.actions(body, [['Confirmar ' + live.pendingInputProfile.name + ' para esta captura', () => {
          if (live.confirmInputProfile()) this.input();
        }]]);
        body.append(element('p', 'muted', 'Comprueba que esta es la misma unidad, micrófono y ganancia del perfil antes de aplicarlo.'));
      }
      this.appleGeneralControls(body, () => this.input());
      const diagnostics = live.diagnostics;
      if (diagnostics?.rateHz) {
        body.append(element('p', 'muted', [
          'Canal 1 · ' + diagnostics.rateHz + ' Hz de contexto',
          diagnostics.validFrames + ' muestras válidas',
          diagnostics.gaps + ' discontinuidades',
          diagnostics.invalidObservations + ' observaciones inválidas',
          diagnostics.missingMessages + ' reportes perdidos',
        ].join(' · ')));
      }
      const evidence = live.run?.captureEvidence;
      if (evidence) {
        const options = [['autoGainControl', 'Ganancia automática'], ['echoCancellation', 'Cancelación de eco'],
          ['noiseSuppression', 'Reducción de ruido']];
        for (const [key, label] of options) {
          body.append(element('p', 'muted', label + ' · solicitado: ' + reported(evidence.requested?.[key]) +
            ' · reportado: ' + reported(evidence.reported?.[key])));
        }
        body.append(element('p', 'muted', 'Los ajustes reportados describen la pista Web Audio. El sistema puede aplicar procesamiento adicional.'));
      }
      const signal = live.sample();
      if (signal.status === 'real' && signal.inputSpectrum) {
        const { dc, subBassDbfs, infrasonicPower, binHz, enbwHz, hop, dcDelay, warnings } = signal.inputSpectrum;
        body.append(element('p', 'muted', 'Canal 1 · DC estimada: ' + amplitudeText(dc) +
          ' · 0–20 Hz: ' + powerText(infrasonicPower) + ' · 20–80 Hz: ' + levelText(subBassDbfs) +
          ' · Tras separar DC y antes del perfil.'));
        body.append(element('p', 'muted', `Δf ${binHz.toFixed(2)} Hz · ENBW ${enbwHz.toFixed(2)} Hz · hop ${hop} muestras` +
          (dcDelay ? ` · Centrado de DC con ${dcDelay} muestras de retardo espectral` : '')));
        if (warnings.length) body.append(element('p', 'muted', warnings.map(warning => ({
          'possible-leakage-at-20-hz': 'Posible fuga de energía en torno a 20 Hz',
          'insufficient-resolution-below-20-hz': 'Resolución insuficiente para discriminar infrasonidos',
        })[warning]).join(' · ')));
        const result = element('p', 'muted');
        result.setAttribute('role', 'status');
        result.setAttribute('aria-label', 'Diagnóstico PCM');
        const audit = button('Comprobar PCM y subgraves', async () => {
          audit.disabled = true;
          result.textContent = 'Contrastando el cálculo FFT y la energía del PCM…';
          try {
            const window = await live.audit();
            const dsp = 10 * Math.log10(window.fftBandPower);
            const dft = 10 * Math.log10(window.bandPower);
            const difference = (a, b) => Math.max(a, b) < -120 ? 'por debajo de −120 dBFS' :
              Number.isFinite(a - b) ? Math.abs(a - b).toFixed(2) + ' dB de diferencia' : 'diferencia fuera de escala';
            const alternate = window.independent;
            result.textContent = 'PCM ' + window.startSample + '–' + (window.endSample - 1) + ' · ' +
              window.samples + ' muestras a ' + window.sampleRate + ' Hz · RMS ' + amplitudeText(window.rms) +
              ' · pico ' + amplitudeText(window.peak) + ' · media propia del cuadro ' + amplitudeText(window.mean) +
              ' · 20–80 Hz FFT ' + levelText(dsp) + ' · DFT equivalente ' + levelText(dft) + ' · ' + difference(dsp, dft) +
              '. FFT/DFT verifica el cálculo con la misma ventana. Balance Parseval: ' +
              difference(10 * Math.log10(window.fftPower), 10 * Math.log10(window.windowedPower)) +
              (alternate ? '. Periodograma independiente Blackman/Goertzel de ' + alternate.seconds.toFixed(2) +
                ' s · bin ' + alternate.binHz.toFixed(2) + ' Hz · DC ' + amplitudeText(alternate.mean) +
                ' · 0–20 Hz ' + powerText(alternate.infrasonicPower) + ' · 20–80 Hz ' + powerText(alternate.bassPower) :
                '. Espera más PCM continuo para la estimación independiente.') + ' El diagnóstico no determina el origen físico.';

          } catch (error) { result.textContent = error.message; }
          finally { audit.disabled = false; }
        });
        body.append(audit, result);
      }
      body.append(element('p', 'muted', live.active
        ? 'Detén la captura para cambiar la entrada. Los perfiles dependen del dispositivo, la ganancia y los ajustes reportados.'
        : 'Usa el mismo identificador solo cuando mantengas la cadena física y su ganancia.'));
      dialogs.actions(body, [
        ['Volver', () => dialogs.settings()],
        ['Guardar', () => {
          try {
            live.updateInputs({ deviceId: picker.value, gain: gainInput.value.trim(), selected: profilePicker.value });
            dialogs.settings();
          } catch (error) { dialogs.notify(error.message); }
        }, live.active, 'primary'],
      ]);
    });
  }

  appleGeneralControls(body, reopen) {
    const { live, dialogs } = this;
    const pending = live.pendingAppleGeneral;
    if (live.appleGeneralActive) {
      body.append(element('p', 'muted', 'Apple General activo · SPL estimado; incertidumbre aún no determinada.'));
      dialogs.actions(body, [['Retirar Apple General', () => {
        if (live.clearAppleGeneral()) reopen();
      }]]);
    } else if (pending) {
      body.append(element('p', 'muted', 'Respaldo provisional: confirma que utilizas el micrófono interno del iPhone o iPad. No sirve como calibración validada.'));
      dialogs.actions(body, [['Usar Apple General (' + (pending.offset > 0 ? '+' : '') + pending.offset.toFixed(1) + ' dB) en esta captura', () => {
        if (live.confirmAppleGeneral()) reopen();
      }]]);
    }
  }

  appleGeneral() {
    const { live, dialogs } = this;
    dialogs.show('Apple General', body => {
      const convention = element('p', 'muted', offsetConvention(live.inputs.appleGeneralOffset));
      const offset = decimalWheel('Offset provisional (dB)', live.inputs.appleGeneralOffset, { min: -100, max: 200,
        onChange: value => { convention.textContent = offsetConvention(value); } });
      const feedback = element('p', 'muted');
      feedback.setAttribute('role', 'status');
      body.append(element('p', 'muted', 'Perfil de respaldo para micrófonos internos de iPhone e iPad identificables. El valor inicial de +126 dB es provisional; falta caracterizar la variación entre dispositivos y el rango.'),
        field('Offset provisional (dB)', offset.node), convention,
        element('p', 'muted', 'Solo se activa por confirmación en cada captura sin perfil individual coincidente. No aplica corrección frecuencial ni se utiliza con interfaces externas. Siempre muestra SPL estimado.'), feedback);
      dialogs.actions(body, [
        ['Volver', () => dialogs.calibration()],
        ['Guardar', () => {
          try {
            if (!offset.valid()) throw new RangeError('Introduce un offset válido.');
            live.setAppleGeneralOffset(offset.value);
            dialogs.calibration();
          } catch (error) { feedback.textContent = error.message; }
        }, false, 'primary'],
      ]);
    });
  }

  profile() {
    const { live, dialogs } = this;
    const source = live.profileSource;
    if (!source) {
      dialogs.show('Perfil y offset SPL', body => {
        body.append(element('p', '', 'Inicia una captura una vez para vincular el offset con la entrada activa.'));
        dialogs.actions(body, [['Volver', () => dialogs.calibration()]]);
      });
      return;
    }
    const prior = live.profile && sameProfileRoute(live.profile, source) ? live.profile : null;
    dialogs.show('Perfil y offset SPL', body => {
      const name = textInput(prior?.name ?? (live.inputs.deviceId ? 'Entrada seleccionada' : 'Micrófono interno'));
      const offsetNote = element('p', 'muted', offsetConvention(prior?.offset));
      const offset = decimalWheel('Offset (dB)', prior?.offset, { min: -100, max: 200,
        onChange: value => { offsetNote.textContent = offsetConvention(value); } });
      offset.input.id = 'live-offset';
      const offsetField = element('div', 'field');
      const offsetLabel = element('label', '', 'Offset (dB)');
      offsetLabel.htmlFor = offset.input.id;
      offsetField.append(offsetLabel, offset.node, offsetNote);
      let measurement = prior?.measurement ?? null;
      let measuredOffset = null;
      const reference = numeric('number', measurement?.referenceDb ?? dialogs.workspace.data.calibrationDraft.reference, () => {}, { min: 50, max: 140, step: .1 });
      const weighting = select([['A', 'A (dBA)'], ['C', 'C (dBC)'], ['Z', 'Z (sin ponderar)']],
        measurement?.weighting ?? 'Z', () => {});
      const referenceMode = select([['room', 'Nivel de referencia (Leq)'], ['calibrator', 'Calibrador a 1 kHz']],
        measurement?.mode ?? 'room', () => {});
      const curve = Object.assign(element('textarea'), {
        rows: 3, maxLength: 16000, value: prior?.curve.map(point => point.join(' ')).join('\n') ?? '',
        placeholder: 'Frecuencia en Hz y corrección aditiva en dB',
      });
      const microphone = textInput(prior?.microphone ?? '', 'Modelo del micrófono');
      const serial = textInput(prior?.serial ?? '');
      const orientation = textInput(prior?.orientation ?? '', 'Por ejemplo, trasero, 0° o 90°');
      const chain = textInput(prior?.chain ?? '', 'Interfaz, canal y ajuste físico');
      const file = Object.assign(element('input'), { type: 'file', accept: '.cal,.txt,.csv' });
      let imported = prior?.calibrationFile ?? null;
      let readingFile = false;
      const enableCurve = checkbox(prior?.curveEnabled !== false, () => {});
      const plot = element('canvas', 'calibration-curve');
      plot.width = 800;
      plot.height = 220;
      plot.setAttribute('role', 'img');
      const preview = points => {
        plot.hidden = !points?.length;
        if (plot.hidden) return;
        const ctx = plot.getContext('2d');
        const [first, last] = [points[0][0], points.at(-1)[0]];
        const extent = Math.max(3, ...points.map(([, gain]) => Math.abs(gain)));
        const x = hz => 76 + 698 * Math.log(hz / first) / Math.log(last / first);
        const y = db => 97 - 75 * db / extent;
        const style = getComputedStyle(body);
        ctx.clearRect(0, 0, 800, 220);
        ctx.strokeStyle = style.getPropertyValue('--muted');
        ctx.beginPath(); ctx.moveTo(76, y(0)); ctx.lineTo(774, y(0)); ctx.stroke();
        ctx.fillStyle = style.getPropertyValue('--text');
        ctx.font = '20px monospace';
        for (const db of [extent, 0, -extent]) ctx.fillText(db.toFixed(1), 6, y(db) + 7);
        ctx.fillText(first + ' Hz', 76, 209);
        ctx.textAlign = 'right'; ctx.fillText(last + ' Hz', 774, 209); ctx.textAlign = 'left';
        ctx.strokeStyle = style.getPropertyValue('--action');
        ctx.lineWidth = 3;
        ctx.beginPath();
        points.forEach(([hz, db], i) => i ? ctx.lineTo(x(hz), y(db)) : ctx.moveTo(x(hz), y(db)));
        ctx.stroke();
        plot.setAttribute('aria-label', `Corrección de ${first} a ${last} Hz, escala ±${extent.toFixed(1)} dB`);
      };
      const convention = select([['correction', 'Corrección aditiva (+dB suma)'],
        ['response', 'Respuesta medida (se invierte el signo)']], imported?.convention ?? 'correction', () => {
        if (imported) loadCalibration(imported.name, imported.text);
      });
      const fileStatus = element('p', 'muted', imported ? 'Archivo asociado: ' + imported.name : '');
      const loadCalibration = (filename, text) => {
        const parsed = parseCalibrationFile(filename, text, convention.value);
        imported = { name: parsed.name, text: parsed.text, convention: parsed.convention };
        curve.value = parsed.points.map(point => point.join(' ')).join('\n');
        preview(parsed.points);
        fileStatus.textContent = 'Archivo asociado: ' + parsed.name + ' · ' + parsed.points.length + ' frecuencias';
      };
      curve.addEventListener('input', () => {
        imported = null;
        file.value = '';
        fileStatus.textContent = 'Curva manual.';
        try { preview(parseCurve(curve.value)); } catch { plot.hidden = true; }
      });
      file.onchange = async () => {
        const choice = file.files?.[0];
        if (!choice) return;
        readingFile = true;
        file.disabled = true;
        try {
          if (choice.size > 32768) throw new Error('El archivo debe tener como máximo 32 KB.');
          loadCalibration(choice.name, await choice.text());
        } catch (error) { fileStatus.textContent = error.message; }
        finally { readingFile = false; file.disabled = false; }
      };
      const evidence = textInput(prior?.checked?.evidence ?? '', 'Referencia física y fecha');
      const verifiedMetric = select(Object.keys(metrics), prior?.checked?.metric ?? 'LAeq', () => {});
      const lower = numeric('number', prior?.checked?.lower ?? '', () => {}, { min: 50, max: 139, step: .1 });
      const upper = numeric('number', prior?.checked?.upper ?? '', () => {}, { min: 51, max: 140, step: .1 });
      const saveNote = element('p', 'muted', 'La curva corrige el espectro. El sonómetro usa la ponderación temporal y el offset. El perfil se aplica a la entrada vinculada. Cambiar la curva reinicia solo el historial espectral.');
      const feedback = element('p', 'muted');
      feedback.setAttribute('role', 'status');
      const measureButton = button('Medir referencia durante 1 s', async () => {
        measureButton.disabled = true;
        feedback.textContent = 'Midiendo la referencia…';
        try {
          measurement = await live.measure(reference.valueAsNumber, { weighting: weighting.value, mode: referenceMode.value });
          offset.set(measurement.offset);
          offsetNote.textContent = offsetConvention(measurement.offset);
          measuredOffset = offset.value;
          evidence.value = lower.value = upper.value = '';
          feedback.textContent = 'Offset estimado con ponderación ' + measurement.weighting +
            (measurement.mode === 'calibrator' ? ' · ' + measurement.toneHz.toFixed(1) + ' Hz · ' +
              (measurement.toneShare * 100).toFixed(0) + ' % de potencia en el tono.' : '.');
        } catch (error) { feedback.textContent = error.message; }
        finally { measureButton.disabled = false; }
      });
      measureButton.disabled = live.sample().status !== 'real';
      if (source.defaultRoute || source.sourceId.startsWith('["system-input"')) {
        body.append(element('p', 'muted', 'El navegador no identifica físicamente esta entrada. Confirma que el micrófono, la interfaz y la ganancia coinciden con el perfil.'));
      }
      preview(prior?.curve);
      body.append(field('Nombre', name), field('Referencia acústica (dB SPL)', reference),
        field('Método de referencia', referenceMode), field('Ponderación de la referencia', weighting), measureButton,
        element('p', 'muted', 'Usa la misma ponderación que la referencia externa. Z abarca el PCM digital, incluidos DC e infrasonidos. Su límite superior es Nyquist. La medición conserva el PCM y no valida la respuesta acústica de la cadena.'),
        offsetField, field('Micrófono', microphone), field('Número de serie', serial), field('Orientación declarada', orientation),
        field('Cadena de ganancia', chain), field('Formato de valores del archivo', convention),
        field('Importar CAL, TXT o CSV', file), fileStatus, field('Aplicar corrección espectral', enableCurve), plot, field('Curva de corrección', curve), saveNote,
        element('p', 'muted', 'Introduce evidencia y rango solo si comparaste físicamente esta misma cadena con una referencia. Si dejas los tres campos vacíos, el SPL será estimado.'),
        field('Evidencia de validación física', evidence), field('Métrica verificada', verifiedMetric), field('Límite validado inferior (dB SPL)', lower),
        field('Límite validado superior (dB SPL)', upper), feedback);
      dialogs.actions(body, [
        ['Cancelar', () => dialogs.calibration()],
        ['Guardar perfil', () => {
          try {
            if (readingFile) throw new Error('Espera a que termine la lectura del archivo.');
            if (live.profileSource !== source) throw new Error('La entrada cambió. Vuelve a abrir el perfil.');
            if ((offset.input.value.trim() && !offset.valid()) || !lower.checkValidity() || !upper.checkValidity()) {
              throw new RangeError('Comprueba el offset y los límites.');
            }
            const changedOffset = prior?.offset !== offset.value;
            const sameEvidence = prior?.checked && evidence.value.trim() === prior.checked.evidence;
            const checked = (evidence.value || lower.value || upper.value) && !(changedOffset && sameEvidence) ? {
              evidence: evidence.value, metric: verifiedMetric.value, lower: lower.valueAsNumber, upper: upper.valueAsNumber,
            } : null;
            const record = { id: prior?.id ?? crypto.randomUUID(), ...inputProfile({ ...source, knownUnprocessed: source.knownUnprocessed ?? Boolean(prior?.checked && sameEvidence) },
              { name: name.value, offset: offset.input.value.trim() ? offset.value : null, curveText: curve.value, checked,
                microphone: microphone.value, serial: serial.value, orientation: orientation.value,
                chain: chain.value, calibrationFile: imported, curveEnabled: enableCurve.checked,
                measurement: offset.value === (measuredOffset ?? prior?.offset) ? measurement : null }) };
            live.saveProfile(record);
            dialogs.calibration();
            dialogs.notify('Perfil local guardado.');
          } catch (error) { feedback.textContent = error.message; }
        }, false, 'primary'],
      ]);
    });
  }

  labelFeedback(event, previousLabel) {
    const { dialogs, live } = this;
    dialogs.show('Etiquetar aviso · ' + noticeFrequency(event), body => {
      const status = element('p', 'muted');
      status.setAttribute('role', 'status');
      const actions = element('div', 'actions');
      let saving = false;
      const controls = Object.entries(noticeLabels).map(([value, label]) => {
        const control = button(label, async () => {
          if (saving) return;
          saving = true;
          for (const item of controls) item.disabled = true;
          try {
            await live.label(event.hz, value, event);
            if (body.isConnected) dialogs.dialog.close();
            dialogs.notify('Etiqueta guardada · ' + label);
          } catch (error) {
            status.textContent = error.message;
          } finally {
            saving = false;
            for (const item of controls) item.disabled = false;
          }
        });
        actions.append(control);
        return control;
      });
      const mark = value => {
        if (saving || !body.isConnected) return;
        for (const [index, control] of controls.entries()) {
          const selected = Object.keys(noticeLabels)[index] === value;
          control.classList.toggle('primary', selected);
          control.setAttribute('aria-pressed', String(selected));
        }
      };
      body.append(status, actions);
      dialogs.actions(body, [['Avisos recientes', () => this.recentFeedback()]]);
      mark(previousLabel);
      if (!previousLabel) void live.archive.noticeLabel(event).then(mark).catch(error => {
        status.textContent = error.message;
      });
    });
  }

  recentFeedback() {
    const { dialogs, live } = this;
    dialogs.show('Avisos recientes', body => {
      const status = element('p', 'muted', 'Leyendo avisos…');
      status.setAttribute('role', 'status');
      const list = element('div', 'list recent-feedback');
      body.append(status, list);
      dialogs.actions(body, [['Ejemplos espectrales', () => this.dataset()]]);
      void live.recentFeedback().then(notices => {
        status.textContent = notices.length ? '' : 'Todavía no hay avisos disponibles.';
        for (const { event, label, labelSource } of notices) {
          const control = button('', () => this.labelFeedback(event, label));
          control.append(element('span', '', noticeFrequency(event) + ' · ' + noticeTime(event)),
            element('span', 'muted', (noticeLabels[label] ?? 'Sin etiqueta') + (labelSource ? ' · automático' : '')));
          list.append(control);
        }
      }).catch(error => { status.textContent = error.message; });
    });
  }

  dataset() {
    const { dialogs, live } = this;
    dialogs.show('Ejemplos espectrales locales', body => {
      const status = element('p', 'muted', 'Leyendo el archivo local…');
      const refresh = () => live.archive.count().then(count => {
        status.textContent = count + ' de 1024 ejemplos locales · Solo espectros etiquetados';
      }).catch(error => { status.textContent = error.message; });
      const feedback = element('p', 'muted');
      feedback.setAttribute('role', 'status');
      const frame = live.sample();
      const choices = frame.status === 'real' ? (frame.feedback ?? []).filter(item => item.event) : [];
      const descriptions = { rising: 'Crecimiento tonal', suspected: 'Posible feedback', high: 'Riesgo alto' };
      const detail = element('p', 'muted', 'Introduce una frecuencia para guardar el espectro más reciente.');
      const hz = numeric('number', '', () => {}, { min: 20, max: 20000, step: .1 });
      const candidates = select([['', 'Indicar frecuencia'], ...choices.map(item => [
        item.event.hz.toFixed(1), item.event.hz.toFixed(1) + ' Hz · ' + descriptions[item.status],
      ])], '', value => {
        if (value) hz.value = value;
        const selected = choices[candidates.selectedIndex - 1];
        const eq = selected?.recommendation;
        detail.textContent = selected
          ? 'Se guardará el espectro del primer aviso.' +
            (eq ? ` EQ manual de prueba: ${eq.frequencyHz.toFixed(1)} Hz, ${eq.gainDb} dB. Q sin estimar.` : '')
          : 'Introduce una frecuencia para guardar el espectro más reciente.';
      });
      hz.addEventListener('input', () => {
        candidates.value = '';
        candidates.onchange();
      });
      const label = select([['', 'Elegir etiqueta manual'], ['feedback', 'Feedback confirmado'],
        ['non-feedback', 'Sin feedback'], ['uncertain', 'Incierto']], '', () => {});
      body.append(status, field('Candidato RTA', candidates),
        field('Frecuencia del ejemplo (Hz)', hz), field('Etiqueta manual', label), detail);
      const save = button('Guardar ejemplo', async () => {
        if (!label.value || !hz.value || !hz.checkValidity()) {
          feedback.textContent = 'Indica una frecuencia y una etiqueta.';
          return;
        }
        save.disabled = true;
        try {
          const selected = choices[candidates.selectedIndex - 1];
          await live.label(hz.valueAsNumber, label.value, selected?.event);
          feedback.textContent = 'Ejemplo guardado.';
          await refresh();
        } catch (error) { feedback.textContent = error.message; }
        finally { save.disabled = false; }
      }, 'primary');
      save.disabled = frame.status !== 'real' || Boolean(frame.digital);
      body.append(save, feedback);
      dialogs.actions(body, [
        ['Volver', () => dialogs.settings()],
        ['Avisos recientes', () => this.recentFeedback()],
        ['Exportar JSON', async () => {
          try {
            const url = URL.createObjectURL(new Blob([await live.archive.export()], { type: 'application/json' }));
            const link = Object.assign(element('a'), { href: url, download: 'spectra-feedback.json' });
            document.body.append(link);
            link.click();
            link.remove();
            setTimeout(() => URL.revokeObjectURL(url), 10000);
          } catch (error) { dialogs.notify(error.message); }
        }],
        ['Borrar ejemplos', () => dialogs.show('Borrar ejemplos', panel => {
          panel.append(element('p', '', 'Se eliminarán los ejemplos espectrales de este dispositivo.'));
          dialogs.actions(panel, [['Cancelar', () => this.dataset()], ['Borrar', async () => {
            try { await live.archive.clear(); this.dataset(); }
            catch (error) { dialogs.notify(error.message); }
          }, false, 'danger']]);
        })],
      ]);
      void refresh();
    });
  }
}

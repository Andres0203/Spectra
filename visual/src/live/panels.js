import { button, element, field, numeric, select } from '../ui.js';
import { metrics } from '../registry.js';
import { inputProfile } from './profiles.js';

function textInput(value, placeholder = '') {
  return Object.assign(element('input'), { value, placeholder, maxLength: 100 });
}

export class LivePanels {
  constructor(dialogs, live) { Object.assign(this, { dialogs, live }); }

  input() {
    const { live, dialogs } = this;
    dialogs.show('Entrada de audio', body => {
      const { deviceId, gain, selected, profiles } = live.inputs;
      const choices = [['', 'Entrada del sistema']];
      if (deviceId) choices.push([deviceId, 'Entrada guardada']);
      const picker = select(choices, deviceId, () => {});
      const gainInput = textInput(gain, 'Identifica el ajuste físico de ganancia');
      const profilePicker = select([['', 'Sin perfil'], ...profiles.map(({ id, name }) => [id, name])], selected, () => {});
      const controls = [picker, gainInput, profilePicker];
      for (const control of controls) control.disabled = live.active;
      body.append(field('Dispositivo', picker), field('Identificador de ganancia', gainInput), field('Perfil de entrada', profilePicker));
      if (!live.active) void live.listDevices().then(items => {
        for (const { deviceId: id, label } of items) {
          if (!id) continue;
          const option = Array.from(picker.options).find(item => item.value === id);
          if (option) option.textContent = label ?? 'Entrada guardada';
          else picker.append(new Option(label ?? 'Entrada ' + picker.options.length, id));
        }
      });
      const diagnostics = live.diagnostics;
      if (diagnostics?.rateHz) {
        body.append(element('p', 'muted', [
          'Canal 1 · ' + diagnostics.rateHz + ' Hz de contexto',
          diagnostics.validFrames + ' muestras válidas',
          diagnostics.gaps + ' discontinuidades',
          diagnostics.invalidObservations + ' observaciones inválidas',
        ].join(' · ')));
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

  profile() {
    const { live, dialogs } = this;
    const source = live.run?.source;
    if (!source?.sourceId || !source.gainId) {
      dialogs.notify('Configura el identificador de ganancia y conecta una entrada que reporte su identidad.');
      return;
    }
    const prior = live.profile?.sourceId === source.sourceId && live.profile.gainId === source.gainId &&
      live.profile.sampleRate === source.sampleRate ? live.profile : null;
    dialogs.show('Perfil y offset SPL', body => {
      const name = textInput(prior?.name ?? 'Entrada principal');
      const offset = numeric('number', prior?.offset ?? '', () => {}, { min: -100, max: 200, step: .01 });
      const reference = numeric('number', dialogs.workspace.data.calibrationDraft.reference, () => {}, { min: 50, max: 140, step: .1 });
      const curve = Object.assign(element('textarea'), {
        rows: 3, maxLength: 16000, value: prior?.curve.map(point => point.join(' ')).join('\n') ?? '',
        placeholder: 'Frecuencia en Hz y corrección aditiva en dB',
      });
      const evidence = textInput(prior?.checked?.evidence ?? '', 'Referencia física y fecha');
      const verifiedMetric = select(Object.keys(metrics), prior?.checked?.metric ?? 'LAeq', () => {});
      const lower = numeric('number', prior?.checked?.lower ?? '', () => {}, { min: 50, max: 139, step: .1 });
      const upper = numeric('number', prior?.checked?.upper ?? '', () => {}, { min: 51, max: 140, step: .1 });
      const saveNote = element('p', 'muted', 'La curva corrige el espectro. El sonómetro usa la ponderación temporal y el offset. El perfil se aplica al reiniciar la captura.');
      const feedback = element('p', 'muted');
      feedback.setAttribute('role', 'status');
      const measureButton = button('Medir referencia durante 1 s', async () => {
        measureButton.disabled = true;
        feedback.textContent = 'Midiendo la referencia…';
        try {
          const value = await live.measure(reference.valueAsNumber);
          offset.value = value.toFixed(2);
          evidence.value = lower.value = upper.value = '';
          feedback.textContent = 'Offset estimado a partir de la referencia.';
        } catch (error) { feedback.textContent = error.message; }
        finally { measureButton.disabled = false; }
      });
      body.append(field('Nombre', name), field('Referencia acústica (dB SPL)', reference), measureButton,
        field('Offset (dB)', offset), field('Curva de corrección', curve), saveNote,
        element('p', 'muted', 'Introduce evidencia y rango solo si comparaste físicamente esta misma cadena con una referencia. Si dejas los tres campos vacíos, el SPL será estimado.'),
        field('Evidencia de validación física', evidence), field('Métrica verificada', verifiedMetric), field('Límite validado inferior (dB SPL)', lower),
        field('Límite validado superior (dB SPL)', upper), feedback);
      dialogs.actions(body, [
        ['Cancelar', () => dialogs.calibration()],
        ['Guardar perfil', () => {
          try {
            if (live.run?.source !== source) throw new Error('La entrada cambió. Vuelve a abrir el perfil.');
            if ((offset.value && !offset.checkValidity()) || !lower.checkValidity() || !upper.checkValidity()) {
              throw new RangeError('Comprueba el offset y los límites.');
            }
            const validPrior = prior?.checked && evidence.value.trim() === prior.checked.evidence;
            if (validPrior && (offset.valueAsNumber !== prior.offset || verifiedMetric.value !== prior.checked.metric ||
                lower.valueAsNumber !== prior.checked.lower || upper.valueAsNumber !== prior.checked.upper)) throw new Error('Actualiza la evidencia física tras cambiar el offset o deja los campos de validación vacíos.');
            const checked = evidence.value || lower.value || upper.value ? {
              evidence: evidence.value, metric: verifiedMetric.value, lower: lower.valueAsNumber, upper: upper.valueAsNumber,
            } : null;
            const record = { id: prior?.id ?? crypto.randomUUID(), ...inputProfile(source,
              { name: name.value, offset: offset.value ? offset.valueAsNumber : null, curveText: curve.value, checked }) };
            live.saveProfile(record);
            dialogs.calibration();
            dialogs.notify('Perfil local guardado. Se aplicará al reiniciar la captura.');
          } catch (error) { feedback.textContent = error.message; }
        }, false, 'primary'],
      ]);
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
      const hz = numeric('number', '', () => {}, { min: 20, max: 20000, step: .1 });
      const candidates = select([['', 'Indicar frecuencia'], ...(live.sample().feedback ?? [])
        .filter(() => live.sample().status === 'real').map(item => [item.hz.toFixed(1), item.hz.toFixed(1) + ' Hz · candidato'])],
      '', value => { if (value) hz.value = value; });
      const label = select([['', 'Elegir etiqueta manual'], ['feedback', 'Feedback confirmado'],
        ['non-feedback', 'Sin feedback'], ['uncertain', 'Incierto']], '', () => {});
      body.append(status, element('p', 'muted', 'Mantén la captura estable durante al menos dos segundos antes de guardar.'),
        field('Candidato RTA', candidates), field('Frecuencia del ejemplo (Hz)', hz), field('Etiqueta manual', label));
      const save = button('Guardar ejemplo', async () => {
        if (!label.value || !hz.value || !hz.checkValidity()) {
          feedback.textContent = 'Indica una frecuencia y una etiqueta.';
          return;
        }
        save.disabled = true;
        try {
          await live.label(hz.valueAsNumber, label.value);
          feedback.textContent = 'Ejemplo guardado.';
          await refresh();
        } catch (error) { feedback.textContent = error.message; }
        finally { save.disabled = false; }
      }, 'primary');
      save.disabled = live.sample().status !== 'real';
      body.append(save, feedback);
      dialogs.actions(body, [
        ['Volver', () => dialogs.settings()],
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

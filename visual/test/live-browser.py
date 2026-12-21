"""End-to-end live pipeline with a known stereo stream, without a physical microphone."""
import json
import os
import re
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from playwright.sync_api import expect, sync_playwright


class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, *_args):
        pass


dist = Path(__file__).resolve().parents[2] / 'dist'
with ThreadingHTTPServer(('127.0.0.1', 0), partial(QuietHandler, directory=dist)) as server:
    Thread(target=server.serve_forever, daemon=True).start()
    url = f'http://127.0.0.1:{server.server_port}/Spectra/visual/'
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=os.environ.get('SPECTRA_CHROMIUM'),
                                    args=['--no-sandbox', '--autoplay-policy=no-user-gesture-required'])
        page = browser.new_page(viewport={'width': 1366, 'height': 1024}, reduced_motion='reduce', has_touch=True)
        errors, external = [], []
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.on('request', lambda request: external.append(request.url)
                if not request.url.startswith((url, 'blob:', 'data:')) else None)
        page.add_init_script("""(() => {
          const media = navigator.mediaDevices;
          const settings = { sampleRate: 48000, channelCount: 2,
            autoGainControl: false, echoCancellation: false, noiseSuppression: false };
          media.enumerateDevices = async () => [{ kind: 'audioinput', deviceId: 'fixture-stereo', label: 'Stereo fixture' }];
          media.getUserMedia = async constraints => {
            window.requestedAudio = constraints.audio;
            window.captureRequests = (window.captureRequests ?? 0) + 1;
            if (window.denyCapture) throw new DOMException('Fixture denied', 'NotAllowedError');
            const context = new AudioContext({ sampleRate: 48000 });
            window.fixture = context;
            window.fixtureState = 'running';
            await context.resume();
            const channels = context.createChannelMerger(2);
            for (const [index, hz, amplitude] of [[0, 1000, .25], [0, 60, .13], [1, 3000, .65]]) {
              const oscillator = new OscillatorNode(context, { frequency: hz });
              oscillator.connect(new GainNode(context, { gain: amplitude })).connect(channels, 0, index);
              oscillator.start();
            }
            const destination = context.createMediaStreamDestination();
            channels.connect(destination);
            const track = destination.stream.getAudioTracks()[0];
            track.getSettings = () => settings;
            Object.defineProperty(track, 'label', { value: 'Micrófono interno' });
            const stop = track.stop.bind(track);
            track.stop = () => {
              stop();
              void context.close().then(() => { window.fixtureState = track.readyState + '/closed'; });
            };
            return destination.stream;
          };
        })()""")

        def settings(name):
            page.locator('#settings').click()
            page.get_by_role('button', name=name, exact=True).click()

        def close():
            page.get_by_role('button', name='Cerrar', exact=True).click()

        def begin():
            page.locator('#capture').click()
            try:
                expect(page.locator('#signal')).to_have_text('Captura real', timeout=10000)
            except AssertionError as error:
                raise AssertionError(f'{error}\nPage errors: {errors}\n'
                                     f'Capture state: {page.locator("#capture").text_content()}\n'
                                     f'Diagnostic: {page.locator("#signal").get_attribute("title")}') from error

        def stop():
            page.locator('#capture').click()
            expect(page.locator('#capture')).to_have_text('Capturar')
            expect(page.locator('#signal')).to_have_text('Sin señal')
            page.wait_for_function("window.fixtureState === 'ended/closed'")

        page.goto(url)
        # Simulate an installed app with a version-1 archive and an existing manual example.
        legacy = page.evaluate("""async () => {
          const example = { sessionId: 'legacy-manual', label: 'uncertain', frequencyHz: 420,
            binHz: 5, centerBin: 84, frames: 2, bins: 3, times: [-.04, 0], db: [-62, -42, -70, -63, -40, -71] };
          await new Promise((resolve, reject) => {
            const request = indexedDB.open('spectra-feedback-dataset-v1', 1);
            request.onupgradeneeded = () =>
              request.result.createObjectStore('examples', { keyPath: 'key', autoIncrement: true });
            request.onerror = () => reject(request.error);
            request.onsuccess = () => {
              const db = request.result;
              const tx = db.transaction('examples', 'readwrite');
              tx.onabort = () => reject(tx.error);
              tx.oncomplete = () => { db.close(); resolve(); };
              tx.objectStore('examples').add(example);
            };
          });
          return example;
        }""")

        def exported():
            with page.expect_download() as download:
                page.get_by_role('button', name='Exportar JSON', exact=True).click()
            examples = json.loads(download.value.path().read_text())['examples']
            old = next(item for item in examples if item['sessionId'] == 'legacy-manual')
            assert {key: value for key, value in old.items() if key != 'id'} == legacy, old
            return [item for item in examples if 'candidate' in item]

        page.locator('#workspace-picker').click()
        page.get_by_role('button', name='Feedback', exact=True).click()
        begin()
        expect(page.locator('.meter-value').first).to_contain_text('dBFS')
        expect(page.locator('[data-type=spectrogram] .graph-foot')).to_contain_text('dBFS/Hz')
        page.wait_for_function("""() => {
          const canvas = document.querySelector('[data-type=spectrogram] canvas');
          const { width } = canvas.getBoundingClientRect();
          const scale = canvas.width / width;
          const ctx = canvas.getContext('2d');
          const colored = hz => {
            const x = Math.round((42 + (width - 89) * Math.log(hz / 20) / Math.log(1000)) * scale);
            const pixels = ctx.getImageData(x, Math.ceil(16 * scale), 1, 16).data;
            return pixels.some((value, index) => index % 4 < 3 && value > 110);
          };
          return colored(60) && colored(1000) && !colored(3000);
        }""", timeout=10000)

        expect(page.get_by_text('Posible feedback')).to_be_visible(timeout=12000)

        settings('Entrada de audio')
        expect(page.get_by_text('Ganancia automática · solicitado: desactivado · reportado: desactivado')).to_be_visible()
        page.get_by_role('button', name='Comprobar PCM y subgraves').click()
        expect(page.get_by_role('dialog').get_by_role('status', name='Diagnóstico PCM')).to_contain_text('DFT equivalente')
        expect(page.get_by_role('dialog').get_by_role('status', name='Diagnóstico PCM')).to_contain_text('0.00 dB de diferencia')
        expect(page.get_by_role('dialog').get_by_role('status', name='Diagnóstico PCM')).to_contain_text('Balance Parseval')
        close()

        marker = page.get_by_role('button', name=re.compile(r'^Etiquetar aviso de (99[4-9]|100[0-6])\.\d Hz$')).first
        marker.tap(timeout=10000)
        expect(page.get_by_role('heading', name=re.compile('Etiquetar aviso'))).to_be_visible()
        for label in ['Feedback', 'Falso positivo', 'Dudoso']:
            expect(page.get_by_role('dialog').get_by_role('button', name=label, exact=True)).to_be_visible()
        page.get_by_role('dialog').get_by_role('button', name='Feedback', exact=True).tap()
        expect(page.locator('#notice')).to_have_text('Etiqueta guardada · Feedback')

        settings('Ejemplos espectrales')
        [first_notice] = exported()
        assert first_notice['label'] == 'feedback'
        page.get_by_label('Etiqueta manual').select_option('non-feedback')
        candidate = page.get_by_label('Candidato RTA')
        choices = candidate.locator('option').evaluate_all('(items) => items.map(item => item.value).filter(Boolean)')
        assert any(abs(float(hz) - 1000) <= 6 for hz in choices), choices
        assert all(abs(float(hz) - 3000) > 20 for hz in choices), choices
        candidate.select_option(next(hz for hz in choices if abs(float(hz) - 1000) <= 6))
        expect(page.get_by_text('Se guardará el espectro del primer aviso.', exact=False)).to_be_visible()
        save_example = page.get_by_role('button', name='Guardar ejemplo', exact=True)
        page.wait_for_timeout(2200)
        save_example.click()
        expect(page.get_by_text('2 de 1024 ejemplos locales', exact=False)).to_be_visible()
        [corrected] = exported()
        assert corrected == {**first_notice, 'label': 'non-feedback'}, corrected
        close()

        page.locator('#workspace-picker').click()
        page.get_by_role('button', name='FOH Master', exact=True).click()
        meters = page.locator('.meter-value')
        expect(meters).to_have_count(3)
        for meter in meters.all():
            expect(meter).to_contain_text('dBFS')
        raw = [float(meter.text_content().split()[0]) for meter in meters.all()]
        settings('Calibración SPL')
        page.get_by_role('button', name='Perfil y offset', exact=True).click()
        offset = page.get_by_label('Offset (dB)', exact=True)
        offset.fill('+125,9')
        page.get_by_role('button', name='Subir 0,1 dB').click()
        expect(offset).to_have_value('+126.0')
        page.get_by_label('Importar CAL, TXT o CSV').set_input_files({
            'name': 'fixture.cal', 'mimeType': 'text/plain', 'buffer': b'* fixture\n20 -2\n1000 1\n20000 0'
        })
        expect(page.get_by_text('Archivo asociado: fixture.cal · 3 frecuencias')).to_be_visible()
        expect(page.get_by_role('img', name=re.compile('Corrección de 20 a 20000 Hz'))).to_be_visible()
        page.get_by_label('Aplicar corrección espectral').uncheck()
        page.get_by_label('Orientación declarada').fill('Trasero')
        page.get_by_role('button', name='Guardar perfil', exact=True).click()
        expect(page.get_by_text('Offset guardado: +126.0 dB')).to_be_visible()
        close()
        for index, meter in enumerate(meters.all()):
            expect(meter).to_contain_text('dB SPL estimado')
            value = float(meter.text_content().split()[0])
            assert abs(value - raw[index] - 126) < .8, (value, raw)
        expect(page.locator('#capture')).to_have_text('Detener')
        stop()
        page.reload()
        settings('Ejemplos espectrales')
        page.get_by_role('button', name='Avisos recientes', exact=True).tap()
        page.get_by_role('button', name=re.compile('Falso positivo$')).tap()
        expect(page.get_by_role('dialog').get_by_role('button', name='Falso positivo', exact=True)).to_have_attribute('aria-pressed', 'true')
        page.get_by_role('dialog').get_by_role('button', name='Dudoso', exact=True).tap()
        expect(page.locator('#notice')).to_have_text('Etiqueta guardada · Dudoso')
        begin()
        for meter in meters.all():
            expect(meter).to_contain_text('dBFS')
        settings('Calibración SPL')
        expect(page.get_by_text('Offset guardado: +126.0 dB')).to_be_visible()
        page.get_by_role('button', name='Confirmar Micrófono interno para esta captura').click()
        page.get_by_role('button', name='Perfil y offset', exact=True).click()
        expect(page.get_by_text('Archivo asociado: fixture.cal')).to_be_visible()
        expect(page.get_by_label('Orientación declarada')).to_have_value('Trasero')
        expect(page.get_by_label('Aplicar corrección espectral')).not_to_be_checked()
        page.get_by_label('Aplicar corrección espectral').check()
        page.get_by_role('button', name='Guardar perfil', exact=True).click()
        close()
        for meter in meters.all():
            expect(meter).to_contain_text('dB SPL estimado')
        def analysis(module_name):
            page.get_by_role('button', name='Menú de ' + module_name, exact=True).click()
            page.get_by_role('button', name='Analysis', exact=True).click()

        rta = page.locator('[data-type=rta]').first
        for size in [2048, 4096, 16384, 8192]:
            analysis('RTA')
            page.get_by_label('Resolución FFT compartida').select_option(str(size))
            close()
            expect(rta.locator('.graph-foot')).to_contain_text('FFT ' + str(size))
            expect(page.locator('.meter-value').first).to_contain_text('dB SPL estimado')
        assert page.evaluate('window.captureRequests') == 1
        analysis('RTA')
        view = page.get_by_label('Visualización')
        expect(view).to_have_value('band-curve')
        view.select_option('bands')
        page.get_by_role('dialog').get_by_role('combobox', name=re.compile('^Bandas')).select_option('48')
        close()
        expect(rta.locator('.graph-foot')).to_contain_text('dBFS/banda · 1/48')
        analysis('RTA')
        page.get_by_label('Visualización').select_option('continuous')
        close()
        expect(rta.locator('.graph-foot')).to_contain_text('dBFS pico/bin')
        analysis('RTA')
        page.get_by_label('Visualización').select_option('psd')
        close()
        expect(rta.locator('.graph-foot')).to_contain_text('dBFS/Hz')
        analysis('RTA')
        page.get_by_label('Average (segundos; 0 = Off)').fill('0')
        page.get_by_label('Sensibilidad visual (dB)').fill('30')
        page.get_by_label('Sensibilidad visual (dB)').press('Tab')
        close()
        assert abs(float(meters.first.text_content().split()[0]) - raw[0] - 126) < .8

        target = page.locator('[data-type=target]')
        expect(target.locator('.graph-note')).to_contain_text('Requiere una curva objetivo')
        analysis('Target Curve')
        preset = page.get_by_label('Preset de curva objetivo')
        curve = page.get_by_label('Curva objetivo (Hz y dB)')
        preset.select_option('FOH Warm')
        warm = curve.input_value()
        assert '80 5' in warm
        page.get_by_label('Suavizado (octavas)').select_option('1/12')
        page.get_by_label('Suavizar también la referencia').check()
        page.get_by_label('Average (segundos; 0 = Off)').fill('0.5')
        curve.fill('20 -6\n1000 0\n20000 -6')
        page.get_by_role('button', name='Guardar curva objetivo').click()
        expect(preset).to_have_value('Custom')
        preset.select_option('FOH Warm')
        expect(curve).to_have_value(warm)
        preset.select_option('Custom')
        expect(curve).to_have_value('20 -6\n1000 0\n20000 -6')
        close()
        expect(target.locator('canvas')).not_to_have_attribute('aria-description', 'Requiere una curva objetivo (Hz y dB) · Analysis')

        spectrogram = page.locator('[data-type=spectrogram]')
        slider = spectrogram.get_by_role('slider', name='Intensidad mínima')
        slider.focus()
        slider.press('ArrowUp')
        expect(slider).to_have_attribute('aria-valuetext', '-111 dBFS/Hz')
        slider_box = slider.bounding_box()
        x = slider_box['x'] + slider_box['width'] / 2
        page.mouse.move(x, slider_box['y'] + slider_box['height'] * .92)
        page.mouse.down()
        page.mouse.move(x, slider_box['y'] + slider_box['height'] * .84, steps=4)
        page.mouse.up()
        floor = slider.input_value()
        assert -103 <= int(floor) <= -98, floor
        analysis('Spectrogram 2D')
        expect(page.get_by_label('Piso (dBFS/Hz)')).to_have_value(floor)
        page.get_by_label('Visualización').select_option('bands')
        page.get_by_role('dialog').get_by_role('combobox', name=re.compile('^Bandas')).select_option('6')
        close()
        expect(spectrogram.locator('.graph-foot')).to_contain_text('dBFS/banda · 1/6')
        band_floor = int(floor) + 21  # Equivalent level at the nominal width of a 1/6-octave band around 1 kHz.
        expect(slider).to_have_attribute('aria-valuetext', f'{band_floor} dBFS/banda')
        analysis('Spectrogram 2D')
        page.get_by_label('Visualización').select_option('difference')
        close()
        expect(spectrogram.locator('.graph-note')).to_contain_text('espectro de referencia del canal 1')
        analysis('Spectrogram 2D')
        page.get_by_role('button', name='Tomar espectro de referencia', exact=True).click()
        expect(page.get_by_text('Referencia capturada.')).to_be_visible()
        close()
        expect(spectrogram.locator('.graph-note')).to_be_empty()
        analysis('Spectrogram 2D')
        page.get_by_label('Representación espectral').select_option('narrowband')
        close()
        expect(spectrogram.locator('.graph-note')).to_contain_text('espectro de referencia del canal 1')
        analysis('Spectrogram 2D')
        page.get_by_label('Representación espectral').select_option('bands')
        close()
        expect(spectrogram.locator('.graph-note')).to_be_empty()

        page.locator('#workspace-picker').click()
        page.get_by_role('button', name='SPL Monitor', exact=True).click()
        expect(page.locator('[data-type=history] .graph-foot')).to_contain_text('dB SPL estimado')

        settings('Ejemplos espectrales')
        expect(page.get_by_text('2 de 1024 ejemplos locales', exact=False)).to_be_visible()
        [record] = exported()
        assert record == {**first_notice, 'label': 'uncertain'}, record
        assert len(record['db']) == record['frames'] * record['bins']
        assert record['candidate']['detectorVersion'] == 2
        assert record['candidate']['hz'] == record['frequencyHz']
        assert record['firstBin'] <= record['centerBin'] < record['firstBin'] + record['bins']
        assert not {'pcm', 'audio', 'deviceId'}.intersection(record)
        assert record['analysis']['fftSize'] == 8192 and record['analysis']['channel'] == 1
        assert record['analysis']['source'] == 'unidentified-system-input'
        assert len(record['quality']) == record['frames']
        assert all(item['enbwHz'] > item['binHz'] > 0 and item['hop'] == 2048 for item in record['quality'])
        close()
        stop()
        settings('Ejemplos espectrales')
        page.get_by_role('button', name='Avisos recientes', exact=True).tap()
        page.get_by_role('button', name=re.compile('Sin etiqueta$')).first.tap()
        page.get_by_role('dialog').get_by_role('button', name='Feedback', exact=True).tap()
        expect(page.locator('#notice')).to_have_text('Etiqueta guardada · Feedback')
        previous_requests = page.evaluate('window.captureRequests')
        settings('Entrada de audio')
        page.get_by_label('Señal de prueba digital').select_option('tone')
        page.get_by_label('Frecuencia del tono (Hz)').fill('12')
        page.get_by_role('button', name='Iniciar prueba digital').click()
        expect(page.locator('#signal')).to_have_text('Prueba digital')
        assert page.evaluate('window.captureRequests') == previous_requests
        page.wait_for_timeout(1500)
        settings('Entrada de audio')
        page.get_by_role('button', name='Comprobar PCM y subgraves').click()
        result = page.get_by_role('dialog').get_by_role('status', name='Diagnóstico PCM')
        expect(result).to_contain_text('Periodograma independiente Blackman/Goertzel')
        expect(result).to_contain_text('0–20 Hz')
        close()
        stop()
        settings('Entrada de audio')
        page.get_by_label('Dispositivo').select_option('fixture-stereo')
        page.get_by_role('button', name='Guardar', exact=True).click()
        close()
        begin()
        assert page.evaluate('window.requestedAudio.deviceId.exact') == 'fixture-stereo'
        stop()
        page.evaluate('window.denyCapture = true')
        page.locator('#capture').click()
        expect(page.locator('#signal')).to_have_text('Señal inválida')
        expect(page.locator('#capture')).to_have_text('Capturar')
        assert not errors, errors
        assert not external, external
        browser.close()
        print('chromium: channel 1, feedback, FFT changes, sensitivity, live color gestures, CAL import, +126 dB, touch labelling, snapshot preservation and correction after reload, digital source, release and denied permission passed')

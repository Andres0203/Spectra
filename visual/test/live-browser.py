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
        page = browser.new_page(viewport={'width': 1366, 'height': 1024}, reduced_motion='reduce')
        errors, external = [], []
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.on('request', lambda request: external.append(request.url)
                if not request.url.startswith((url, 'blob:', 'data:')) else None)
        page.add_init_script("""(() => {
          const media = navigator.mediaDevices;
          const settings = { deviceId: 'fixture-stereo', sampleRate: 48000, channelCount: 2,
            autoGainControl: false, echoCancellation: false, noiseSuppression: false };
          media.enumerateDevices = async () => [{ kind: 'audioinput', deviceId: settings.deviceId, label: 'Stereo fixture' }];
          media.getUserMedia = async () => {
            if (window.denyCapture) throw new DOMException('Fixture denied', 'NotAllowedError');
            const context = new AudioContext({ sampleRate: 48000 });
            window.fixture = context;
            window.fixtureState = 'running';
            await context.resume();
            const channels = context.createChannelMerger(2);
            for (const [index, hz, amplitude] of [[0, 1000, .25], [1, 3000, .65]]) {
              const oscillator = new OscillatorNode(context, { frequency: hz });
              oscillator.connect(new GainNode(context, { gain: amplitude })).connect(channels, 0, index);
              oscillator.start();
            }
            const destination = context.createMediaStreamDestination();
            channels.connect(destination);
            const track = destination.stream.getAudioTracks()[0];
            track.getSettings = () => settings;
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
        settings('Entrada de audio')
        page.get_by_label('Identificador de ganancia').fill('fixture 4')
        page.get_by_role('button', name='Guardar', exact=True).click()
        close()
        page.locator('#workspace-picker').click()
        page.get_by_role('button', name='Feedback', exact=True).click()
        begin()
        expect(page.locator('.meter-value').first).to_contain_text('dBFS')
        expect(page.locator('[data-type=spectrogram] .graph-foot')).to_contain_text('dBFS/Hz')
        expect(page.get_by_text('Posible feedback')).to_be_visible(timeout=12000)

        settings('Ejemplos espectrales')
        page.get_by_label('Etiqueta manual').select_option('non-feedback')
        candidate = page.get_by_label('Candidato RTA')
        choices = candidate.locator('option').evaluate_all('(items) => items.map(item => item.value).filter(Boolean)')
        assert any(abs(float(hz) - 1000) <= 6 for hz in choices), choices
        assert all(abs(float(hz) - 3000) > 20 for hz in choices), choices
        page.get_by_label('Frecuencia del ejemplo').fill('1000')
        save_example = page.get_by_role('button', name='Guardar ejemplo', exact=True)
        page.wait_for_timeout(2200)
        save_example.click()
        expect(page.get_by_text('1 de 1024 ejemplos locales', exact=False)).to_be_visible()
        close()

        settings('Calibración SPL')
        page.get_by_role('button', name='Perfil y offset', exact=True).click()
        page.get_by_role('button', name='Medir referencia durante 1 s').click()
        offset = page.get_by_label('Offset (dB)')
        expect(offset).to_have_value(re.compile(r'109\.0[0-9]|109\.1[0-9]'), timeout=7000)
        page.get_by_role('button', name='Guardar perfil', exact=True).click()
        close()
        stop()
        page.reload()
        begin()
        expect(page.locator('.meter-value').first).to_contain_text('dB SPL estimado', timeout=8000)
        settings('Ejemplos espectrales')
        expect(page.get_by_text('1 de 1024 ejemplos locales', exact=False)).to_be_visible()
        with page.expect_download() as download:
            page.get_by_role('button', name='Exportar JSON', exact=True).click()
        record = json.loads(download.value.path().read_text())['examples'][0]
        assert record['label'] == 'non-feedback' and len(record['db']) == record['frames'] * record['bins']
        assert not {'pcm', 'audio', 'deviceId'}.intersection(record)
        close()
        stop()
        page.evaluate('window.denyCapture = true')
        page.locator('#capture').click()
        expect(page.locator('#signal')).to_have_text('Señal inválida')
        expect(page.locator('#capture')).to_have_text('Capturar')
        assert not errors, errors
        assert not external, external
        browser.close()
        print('chromium: channel 1, feedback, levels, local calibration, archive after reload, capture release and denied permission passed')

import os
import re
import sys
import traceback
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from playwright.sync_api import sync_playwright, expect

def report_exception(kind, value, trace):
    if os.environ.get('GITHUB_ACTIONS') == 'true':
        message = ''.join(traceback.format_exception(kind, value, trace))
        message = message.replace('%', '%25').replace('\r', '%0D').replace('\n', '%0A')
        print('::error title=Spectra browser verification::' + message, flush=True)
    sys.__excepthook__(kind, value, trace)


sys.excepthook = report_exception


class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, *_args):
        pass


pages_root = os.environ.get('SPECTRA_PAGES_ROOT')
dist = Path(pages_root) if pages_root else Path(__file__).resolve().parents[2] / 'dist'
server = ThreadingHTTPServer(('127.0.0.1', 0), partial(QuietHandler, directory=dist))
Thread(target=server.serve_forever, daemon=True).start()
url = f'http://127.0.0.1:{server.server_port}/Spectra/visual/'

engine = sys.argv[1] if len(sys.argv) > 1 else 'chromium'
with sync_playwright() as p:
    if engine == 'webkit':
        browser = p.webkit.launch()
    else:
        browser = p.chromium.launch(executable_path=os.environ.get('SPECTRA_CHROMIUM'),args=['--no-sandbox','--disable-dev-shm-usage'])
    context = browser.new_context(viewport={'width': 1366, 'height': 1024}, device_scale_factor=2, has_touch=True)
    lab_url = url.removesuffix('visual/')
    if pages_root:
        lab_page = context.new_page()
        lab_page.goto(lab_url)
        expect(lab_page.get_by_role('heading', name='Spectra Lab')).to_be_visible()
        assert lab_page.evaluate("""async () => {
          const manifestURL = document.querySelector('link[rel=manifest]').href;
          const manifest = await (await fetch(manifestURL)).json();
          const endpoints = [...manifest.icons.map(icon => new URL(icon.src, manifestURL)),
            new URL('./src/processor.js', location.href), new URL('./revision.json', location.href)];
          const responses = await Promise.all(endpoints.map(endpoint => fetch(endpoint)));
          await caches.open('spectra-lab-isolation-test');
          return manifest.display === 'standalone' && responses.every(response => response.ok);
        }"""), 'LAB-A manifest or resources failed to load'
    page = context.new_page()
    page.bring_to_front()
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.add_init_script(r"""(() => {
      const state = window.launchCheck = {};
      const observer = new MutationObserver(() => {
        const splash = document.querySelector('#startup');
        if (!splash && state.start) {
          state.duration = performance.now() - state.start;
          observer.disconnect();
          return;
        }
        const path = splash?.querySelector('path');
        if (!path || splash.hidden) return;
        state.start ||= performance.now();
        const d = path.getAttribute('d');
        if (!state.wave) state.wave = d;
        if ((d.match(/L/g) || []).length > 50) {
          const coordinates = d.match(/-?[0-9]+(?:\.[0-9]+)?/g).map(Number);
          const y = coordinates.filter((_, index) => index % 2);
          const height = Math.max(...y) - Math.min(...y);
          if (height > (state.morphHeight || 0)) {
            state.morph = d;
            state.morphHeight = height;
          }
        }
        if (Number(splash.querySelector('circle').getAttribute('r')) > 5) state.logo = d;
      });
      observer.observe(document, { subtree: true, childList: true, attributes: true,
        attributeFilter: ['d', 'r', 'hidden'] });
    })()""")
    def verify_splash():
        expect(page.locator('#startup')).to_have_count(0, timeout=4000)
        result = page.evaluate('window.launchCheck')
        assert 1700 <= result['duration'] <= 2150, result.get('duration')
        assert result['wave'].startswith('M') and result['wave'].count('L') > 50
        assert result.get('morphHeight', 0) > 16 and result.get('morph') != result['wave'], result.get('morphHeight')
        assert 'Q' in result.get('logo', '') and result['logo'] != result['morph']

    page.goto(url, wait_until='domcontentloaded')
    expect(page.locator('.module')).to_have_count(6)
    verify_splash()
    expect(page.locator('#signal')).to_have_text('Sin señal')
    assert page.locator('#add').is_disabled()
    expect(page.locator('.meter-value').first).to_have_text('—')
    page.locator('#demo').click()
    expect(page.locator('#signal')).to_contain_text('datos sintéticos')
    expect(page.locator('.feedback-marker')).to_have_count(0)
    assert page.evaluate("""async () => {
      const { SpectralArchive } = await import('./src/live/dataset.js');
      const factory = { open: (name, version) => indexedDB.open(name + '-browser-test', version) };
      const original = {
        sessionId: 'archive-fixture', label: 'uncertain', frequencyHz: 500, frames: 2, bins: 3,
        db: [-50, -30, -52, -46, -28, -53], times: [-.042, 0], candidate: { id: 1, time: .4, hz: 500 },
        analysis: { segment: 0 },
      };
      await new Promise((resolve, reject) => {
        const request = factory.open('spectra-feedback-dataset-v1', 1);
        request.onupgradeneeded = () => {
          request.result.createObjectStore('examples', { keyPath: 'key', autoIncrement: true }).add(original);
        };
        request.onsuccess = () => { request.result.close(); resolve(); };
        request.onerror = () => reject(request.error);
      });
      const archive = new SpectralArchive(factory);
      const [{ event }] = await archive.recentNotices();
      await archive.labelNotice(event, 'feedback');
      const next = { ...event, id: 2, time: 1 };
      const spectrum = { ...original, candidate: { id: next.id, time: next.time, hz: next.hz } };
      await Promise.all([archive.labelNotice(next, 'feedback', spectrum), archive.labelNotice(next, 'non-feedback', spectrum)]);
      const { examples } = JSON.parse(await archive.export());
      return examples.length === 2 && examples[0].id === 1 && examples[0].label === 'feedback' &&
        examples[1].label === 'non-feedback' && examples.every(item => JSON.stringify(item.db) === JSON.stringify(original.db));
    }"""), 'The migrated archive must retain the original spectrum and one record per warning'
    page.set_viewport_size({'width': 390, 'height': 844})
    page.locator('#mode').tap()
    expect(page.locator('#compact')).to_be_visible()
    assert page.evaluate("""() => [...document.querySelectorAll('.toolbar > button:not([hidden])')]
      .map(button => button.getBoundingClientRect())
      .every((box, i, boxes) => box.left >= 0 && box.right <= innerWidth + 1 &&
        boxes.slice(i + 1).every(other => box.right <= other.left || other.right <= box.left ||
          box.bottom <= other.top || other.bottom <= box.top))"""), 'Toolbar controls overlap at 390px'
    page.locator('#mode').tap()
    page.set_viewport_size({'width': 1366, 'height': 1024})
    expect(page.locator('.meter-value').first).to_have_text('—')
    assert page.evaluate('window.isSecureContext')
    timing = page.evaluate("""async () => {
      const { LiveAnalysis } = await import('./src/live/analysis.js');
      const { TestSource } = await import('./src/capture/test-source.js');
      const fs = 48000;
      const source = new TestSource({ kind: 'pink' }, fs);
      const input = Float32Array.from({ length: 2048 * 48 }, () => source.sample());
      const analysis = new LiveAnalysis({ fs, bandRequests: [
        { fraction: 3, seconds: .3 }, { fraction: 24, seconds: 1 }, { fraction: 48, seconds: .2 }
      ] });
      let result;
      const start = performance.now();
      for (let i = 0; i < input.length; i += 2048) result = analysis.push(input.subarray(i, i + 2048), i);
      return { elapsed: performance.now() - start, pcmMs: input.length / fs * 1000,
        frames: analysis.engine.fftCount, band: result.frame.bandTraces['48:0.2'].levels.length,
        expected: analysis.expected, length: input.length };
    }""")
    assert timing['frames'] == 45 and timing['band'] > 400 and timing['expected'] == timing['length'], timing
    assert timing['elapsed'] < timing['pcmMs'], timing
    print(f"{engine}: processed {timing['pcmMs']} ms of PCM in {timing['elapsed']:.1f} ms", flush=True)
    assert page.evaluate("""async () => {
      const { drawSpectrogram } = await import('./src/spectrogram.js');
      const { createInstance } = await import('./src/workspace.js');
      const { appearance, analysis } = createInstance('spectrogram').config;
      analysis.seconds = '6';
      analysis.interpolation = 'nearest';
      const canvas = document.createElement('canvas');
      canvas.width = 180;
      canvas.height = 60;
      const ctx = canvas.getContext('2d');
      const box = { x: 0, y: 0, w: 160, h: 60 };
      const cache = {};
      const frequencies = Array.from({ length: 512 }, (_, i) => 20 * 1000 ** (i / 511));
      const tone = center => Float32Array.from(frequencies,
        hz => Math.abs(Math.log2(hz / center)) < .1 ? -23 : -120);
      const silence = new Float32Array(512).fill(NaN);
      const history = [tone(60)];
      const paint = index => drawSpectrogram(ctx, box, {
        status: 'real', history: history.slice(), frequencies, historyStepMs: 100,
        historyIndex: index, historyEndMs: 0, epoch: 1,
      }, appearance, analysis, cache, 0, {});
      const colored = (hz, row) => {
        const x = Math.round(160 * Math.log(hz / 20) / Math.log(1000));
        return Math.max(...ctx.getImageData(x, row, 1, 1).data.slice(0, 3)) > 80;
      };
      paint(0);
      if (!colored(60, 0)) return false;
      history.push(silence, tone(1000), tone(3000));
      paint(3);
      if (cache.head !== 57 || !colored(3000, 0) || !colored(1000, 1) ||
          colored(60, 2) || !colored(60, 3)) return false;
      for (let i = 4; i < 64; i++) {
        history.push(i === 63 ? tone(60) : silence);
        if (history.length > 60) history.shift();
        // Keep the history step continuous even when the ring wraps.
        paint(i);
      }
      return cache.head === 57 && colored(60, 0) && !colored(60, 1);
    }"""), 'Spectrogram did not preserve the newest sub-bass row, skipped slots and raster position'
    assert page.evaluate("""async () => {
      const url = document.querySelector('link[rel="manifest"]').href;
      const manifest = await (await fetch(url)).json();
      return manifest.display === 'standalone' && manifest.scope === './' &&
        (await Promise.all(manifest.icons.map(icon => fetch(new URL(icon.src, url))))).every(response => response.ok);
    }""")
    assert page.evaluate("""async () => {
      const manifestURL = document.querySelector('link[rel=manifest]').href;
      const manifest = await (await fetch(manifestURL)).json();
      const mark = document.querySelector('#wordmark');
      const assets = [
        [mark.src, 288, 60, false, true],
        [document.querySelector('link[rel=icon]').href, 32, 32, true, false],
        [document.querySelector('link[rel=apple-touch-icon]').href, 180, 180, true, true],
        ...manifest.icons.map(icon => [new URL(icon.src, manifestURL).href, parseInt(icon.sizes), parseInt(icon.sizes), true, true])
      ];
      for (const [url, width, height, opaque, wordmark] of assets) {
        if (!new URL(url).pathname.startsWith('/Spectra/visual/assets/spectra-')) return false;
        const response = await fetch(url);
        if (!response.ok || !response.headers.get('Content-Type')?.startsWith('image/png')) return false;
        const image = new Image();
        image.src = url;
        await image.decode();
        if (image.naturalWidth !== width || image.naturalHeight !== height) return false;
        const canvas = document.createElement('canvas');
        canvas.width = width; canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(image, 0, 0);
        const pixels = ctx.getImageData(0, 0, width, height).data;
        let cyan = 0, white = 0, clear = 0;
        for (let i = 0; i < pixels.length; i += 4) {
          if (pixels[i + 3] < 250) clear++;
          else if (pixels[i] < 40 && pixels[i + 1] > 170 && pixels[i + 2] > 200) cyan++;
          else if (pixels[i] > 180 && pixels[i + 1] > 180 && pixels[i + 2] > 180) white++;
        }
        if (cyan < width * height * .018 || (wordmark && white < width * height * .01) || (opaque && clear)) return false;
      }
      const rect = mark.getBoundingClientRect();
      return rect.width >= 72 && rect.height >= 16 &&
        document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2) === mark &&
        getComputedStyle(mark).visibility === 'visible';
    }"""), 'The displayed brand and PNG icons must contain the cyan mark at the correct size and MIME'
    card = page.locator('.dock .module[data-type=rta]').first
    card.get_by_role('button', name='Menú de RTA').click()
    page.get_by_role('button', name='Module', exact=True).click()
    page.get_by_role('button', name='Freeze', exact=True).click()
    canvas = card.locator('canvas')
    other = page.locator('.dock .module[data-type=target] canvas')
    start = canvas.evaluate('(canvas) => canvas.toDataURL()')
    changing = other.evaluate('(canvas) => canvas.toDataURL()')
    spectrogram = page.locator('.dock .module[data-type=spectrogram]')
    heat = spectrogram.locator('canvas')
    assert heat.evaluate('(canvas) => canvas.width >= canvas.clientWidth * 1.9'), 'Canvas must match the retina viewport'
    initial_heat = heat.evaluate('(canvas) => canvas.toDataURL()')
    page.wait_for_timeout(260)
    assert start == canvas.evaluate('(canvas) => canvas.toDataURL()')
    assert changing != other.evaluate('(canvas) => canvas.toDataURL()')
    assert initial_heat != heat.evaluate('(canvas) => canvas.toDataURL()'), 'The heat map must scroll while RTA is frozen'
    indicators = spectrogram.locator('.spectrogram-handle')
    expect(indicators).to_have_count(2)
    for label, index in [('Intensidad mínima', 0), ('Intensidad máxima', 1)]:
        slider = spectrogram.get_by_role('slider', name=label)
        previous = indicators.nth(index).bounding_box()['y']
        slider.focus()
        slider.press('ArrowUp')
        assert indicators.nth(index).bounding_box()['y'] < previous
        slider.press('ArrowDown')
    spectrogram.locator('.module-menu').click()
    page.get_by_role('button', name='Appearance', exact=True).click()
    palette = page.get_by_label('Paleta')
    original_palette = palette.input_value()
    palette.select_option('Smaart')
    expect(palette).to_have_value('Smaart')
    palette.select_option(original_palette)
    page.get_by_role('button', name='Analysis', exact=True).click()
    page.get_by_label('Historial (s)').select_option('12')
    page.get_by_label('Interpolación visual').select_option('nearest')
    expect(page.get_by_label('Historial (s)')).to_have_value('12')
    page.locator('dialog').get_by_role('button', name='Cerrar', exact=True).click()
    page.locator('#mode').click()

    # Drag two independently positioned windows over the same part of the docked RTA.
    # Chromium supplies real touch events; WebKit exercises the same PointerEvent path with a mouse.
    touch = context.new_cdp_session(page) if engine == 'chromium' else None
    def move_window(window, origin_x, origin_y):
        card_box = window.bounding_box()
        handle = window.locator('.module-grip').bounding_box()
        start_x = handle['x'] + 22 if handle else card_box['x'] + 22
        start_y = handle['y'] + 22 if handle else card_box['y'] + 20
        end_x, end_y = origin_x + start_x - card_box['x'], origin_y + start_y - card_box['y']
        if touch:
            touch.send('Input.dispatchTouchEvent', {'type': 'touchStart', 'touchPoints': [{'x': start_x, 'y': start_y}]})
            for i in range(1, 9):
                touch.send('Input.dispatchTouchEvent', {'type': 'touchMove', 'touchPoints': [
                    {'x': start_x + (end_x - start_x) * i / 8, 'y': start_y + (end_y - start_y) * i / 8}]})
            touch.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': []})
        else:
            page.mouse.move(start_x, start_y)
            page.mouse.down()
            page.mouse.move(end_x, end_y, steps=8)
            page.mouse.up()

    first, second = (page.locator('.floats .module[data-type=meter]').nth(i) for i in range(2))
    first_id, second_id = (item.get_attribute('data-module') for item in (first, second))
    rta_box = card.bounding_box()
    x, y = rta_box['x'] + 64, rta_box['y'] + 126
    move_window(first, x, y)
    move_window(second, x + 58, y + 14)
    def hit(px, py):
        return page.evaluate('([x, y]) => document.elementFromPoint(x, y)?.closest("[data-module]")?.dataset.module', [px, py])

    assert hit(x + 90, y + 39) == second_id, 'The second SPL window must cover both the RTA and the first window'
    page.mouse.click(x + 15, y + 80)
    assert hit(x + 90, y + 39) == first_id, 'Selecting a window must bring it in front without reordering the dock'
    page.locator('#mode').click()
    fixed = first.bounding_box()
    move_window(first, x + 44, y + 36)
    locked = first.bounding_box()
    assert abs(fixed['x'] - locked['x']) < 1 and abs(fixed['y'] - locked['y']) < 1, 'Live must lock position'
    page.locator('#mode').click()
    handle = first.locator('.resize').bounding_box()
    page.mouse.move(handle['x'] + 28, handle['y'] + 28)
    page.mouse.down()
    page.mouse.move(handle['x'] + 79, handle['y'] + 58, steps=8)
    page.mouse.up()
    assert first.bounding_box()['width'] > locked['width'] + 20, 'A floating window must resize independently'

    target_before = page.locator('.dock .module[data-type=target]').bounding_box()
    card.locator('.module-menu').click()
    page.get_by_role('button', name='Module', exact=True).click()
    page.get_by_role('button', name='Float', exact=True).click()
    assert page.locator('.dock .module[data-type=target]').bounding_box() == target_before, 'Floating a docked card changed its neighbour'
    page.locator('.floats .module[data-type=rta] .module-menu').click()
    page.get_by_role('button', name='Module', exact=True).click()
    page.get_by_role('button', name='Dock', exact=True).click()
    assert page.locator('.dock .module[data-type=target]').bounding_box() == target_before, 'Docking changed the neighbouring slot'
    page.locator('#add').click()
    page.get_by_role('button', name='SPL Meter').click()
    expect(page.locator('.module')).to_have_count(7)
    meter = page.locator('.dock .module[data-type=meter]').first
    meter.locator('.module-menu').click()
    page.get_by_role('button', name='Analysis', exact=True).click()
    page.get_by_label('Métrica').select_option('LCpeak')
    expect(page.get_by_text('Ponderación frecuencial', exact=True)).to_be_visible()
    page.get_by_role('button', name='Module', exact=True).click()
    page.get_by_role('button', name='Duplicate', exact=True).click()
    expect(page.locator('.module')).to_have_count(8)
    twin = page.locator('.dock .module[data-type=meter]').last
    twin.locator('.module-menu').click()
    page.get_by_role('button', name='Analysis', exact=True).click()
    expect(page.get_by_label('Métrica')).to_have_value('LCpeak')
    page.get_by_label('Métrica').select_option('LAS')
    page.get_by_role('button', name='Module', exact=True).click()
    page.get_by_role('button', name='Float', exact=True).click()
    expect(page.locator('.floats .module')).to_have_count(4)
    floating = page.locator('.floats .module[data-type=meter]').last
    floating.locator('.module-menu').click()
    page.get_by_role('button', name='Module', exact=True).click()
    page.get_by_role('button', name='Dock', exact=True).click()
    expect(page.locator('.floats .module')).to_have_count(3)
    card.locator('.module-menu').click()
    page.get_by_role('button', name='Appearance', exact=True).click()
    page.get_by_role('button', name='Editar colores').click()
    page.get_by_role('button', name='Agregar punto').click()
    assert page.locator('.stop').count() == 8
    page.get_by_role('button', name='Cancelar', exact=True).click()
    page.get_by_role('button', name='Editar colores').click()
    assert page.locator('.stop').count() == 7
    page.get_by_role('button', name='Agregar punto').click()
    page.get_by_role('button', name='Aplicar', exact=True).click()
    expect(page.get_by_label('Paleta')).to_have_value('Custom')
    page.get_by_role('button', name='Cerrar', exact=True).click()
    # Drag a docked card by its dedicated handle onto a neighboring card.
    target = page.locator('.dock .module[data-type=target]')
    source_box = target.locator('.module-grip').bounding_box()
    target_box = card.bounding_box()
    page.mouse.move(source_box['x'] + 22, source_box['y'] + 20)
    page.mouse.down()
    page.mouse.move(target_box['x'] + 100, target_box['y'] + 40, steps=12)
    page.mouse.up()
    assert page.locator('.dock .module').first.get_attribute('data-type') == 'target'
    handle = card.locator('.resize').bounding_box()
    page.mouse.move(handle['x'] + 20, handle['y'] + 20)
    page.mouse.down()
    page.mouse.move(handle['x'] - 110, handle['y'] + 20, steps=7)
    page.mouse.up()
    assert card.evaluate("(el) => el.style.getPropertyValue('--span')") != '6'
    # Physical iPad reproduction: two meters share the upper row with the RTA.
    page.locator('#workspace-picker').click()
    page.get_by_role('button', name='Custom', exact=True).click()
    for name in ['SPL Meter', 'SPL Meter', 'RTA']:
        page.locator('#add').click()
        page.locator('dialog').get_by_role('button', name=name).click()
    custom_rta = page.locator('.dock .module[data-type=rta]')
    upper = page.locator('.dock .module[data-type=meter]').first.bounding_box()
    before = custom_rta.bounding_box()
    assert before['x'] > upper['x'] and before['y'] == upper['y']
    for _ in range(2):
        page.locator('.dock .module[data-type=meter]').first.locator('.module-menu').click()
        page.get_by_role('button', name='Module', exact=True).click()
        page.get_by_role('button', name='Float', exact=True).click()
    expect(page.locator('.dock > *')).to_have_count(1)
    assert custom_rta.bounding_box() == before, 'Floating cannot move an existing docked card'
    move_window(custom_rta, upper['x'], upper['y'])
    assert abs(custom_rta.bounding_box()['x'] - upper['x']) < 1, 'The RTA must be draggable into the released cells'
    custom_rta.locator('.module-menu').click()
    page.get_by_role('button', name='Module', exact=True).click()
    width = page.get_by_label('Ancho en columnas')
    width.fill('12')
    width.press('Tab')
    page.locator('dialog').get_by_role('button', name='Cerrar', exact=True).click()
    expanded = custom_rta.bounding_box()
    assert expanded['width'] > before['width'] * 1.8 and expanded['y'] == before['y']
    page.locator('.floats .module[data-type=meter]').last.locator('.module-menu').click()
    page.get_by_role('button', name='Module', exact=True).click()
    page.get_by_role('button', name='Dock', exact=True).click()
    docked_meter = page.locator('.dock .module[data-type=meter]')
    assert docked_meter.bounding_box()['y'] >= expanded['y'] + expanded['height']
    assert custom_rta.bounding_box() == expanded
    custom_rta.locator('.module-menu').click()
    page.get_by_role('button', name='Module', exact=True).click()
    page.get_by_label('Fila', exact=True).fill('9')
    page.get_by_role('button', name='Mover a esta celda', exact=True).click()
    page.locator('dialog').get_by_role('button', name='Cerrar', exact=True).click()
    assert custom_rta.evaluate("(card) => card.style.getPropertyValue('--row')") == '9'
    compact = page.get_by_role('button', name='Compactar distribución', exact=True)
    expect(compact).to_be_visible()
    floating_before = page.locator('.floats .module').first.bounding_box()
    compact.tap()
    page.get_by_role('button', name='Vertical', exact=True).tap()
    assert int(custom_rta.evaluate("(card) => card.style.getPropertyValue('--row')")) < 9
    assert page.locator('.floats .module').first.bounding_box() == floating_before
    compact.tap()
    page.get_by_role('button', name='Deshacer última compactación').tap()
    assert custom_rta.evaluate("(card) => card.style.getPropertyValue('--row')") == '9'
    compact.tap()
    page.get_by_role('button', name='Automática', exact=True).tap()
    page.set_viewport_size({'width': 820, 'height': 1180})
    expect(compact).to_be_in_viewport()
    docked_meter.locator('.module-menu').tap()
    page.get_by_role('button', name='Module', exact=True).tap()
    page.get_by_label('Columna', exact=True).fill('5')
    page.get_by_role('button', name='Mover a esta celda', exact=True).tap()
    page.locator('dialog').get_by_role('button', name='Cerrar', exact=True).tap()
    read_column = "(card) => card.style.getPropertyValue('--col')"
    assert docked_meter.evaluate(read_column) == '5'
    portrait_float = page.locator('.floats .module').first.bounding_box()
    compact.tap()
    page.get_by_role('button', name='Horizontal', exact=True).tap()
    assert docked_meter.evaluate(read_column) == '1'
    assert page.locator('.floats .module').first.bounding_box() == portrait_float
    compact.tap()
    page.get_by_role('button', name='Deshacer última compactación').tap()
    assert docked_meter.evaluate(read_column) == '5'
    page.set_viewport_size({'width': 1366, 'height': 1024})

    # Every visual family is reachable through Add and every variant through Analysis.
    catalog = [
        ('rta', None, ['bands', 'continuous']),
        ('target', 'Target Curve', ['deviation', 'curve']),
        ('spectrogram', 'Spectrogram 2D', ['horizontal', 'bands', 'difference', 'radial', 'feedback', 'vertical']),
        ('persistence', 'Spectral Persistence', ['density', 'traces']),
        ('waterfall', 'Waterfall 3D', []),
        ('diagnostics', 'Diagnóstico espectral', ['balance', 'drift', 'stability']),
        ('history', 'SPL History', []),
    ]
    spectral = {'target', 'spectrogram', 'persistence', 'waterfall', 'diagnostics'}
    persistence_id = None
    for kind, label, variants in catalog:
        if label:
            page.locator('#add').click()
            page.locator('dialog').get_by_role('button', name=label).click()
        module = page.locator(f'.dock .module[data-type="{kind}"]').first
        expect(module.locator('canvas')).to_be_visible()
        if variants or kind in spectral:
            module.locator('.module-menu').click()
            page.get_by_role('button', name='Analysis', exact=True).click()
            for mode in variants:
                page.get_by_label('Visualización').select_option(mode)
                expect(module).to_have_attribute('data-visualization', mode)
                page.wait_for_timeout(100)
            if kind in spectral:
                representation = page.get_by_label('Representación espectral')
                representation.select_option('narrowband')
                if kind in {'spectrogram', 'waterfall', 'target', 'persistence'}:
                    expect(module.locator('.graph-foot')).to_contain_text('dBFS pico/bin')
                representation.select_option('bands')
                page.get_by_role('dialog').get_by_role('combobox', name=re.compile('^Bandas')).select_option('48')
                expect(module.locator('.graph-foot')).to_contain_text('1/48 oct')
                if kind == 'persistence':
                    persistence_id = module.get_attribute('data-module')
                    page.get_by_label('Visualización').select_option('density')
                    page.get_by_label('Sensibilidad visual (dB)').fill('9')
                    page.get_by_label('Sensibilidad visual (dB)').press('Tab')
            page.locator('dialog').get_by_role('button', name='Cerrar', exact=True).click()
    assert page.evaluate("""async id => {
      const { load } = await import('./src/storage.js');
      const state = load(localStorage);
      return Object.values(state.layouts).some(workspace => workspace.modules.some(module => module.id === id &&
        module.config.analysis.representation === 'bands' && module.config.analysis.bandWidth === '48' &&
        module.config.analysis.visualSensitivity === 9 && module.config.analysis.mode === 'density'));
    }""", persistence_id), 'Spectral settings must persist together'
    page.locator('#mode').click()
    expect(custom_rta).to_have_attribute('data-header', 'auto')
    chart = custom_rta.locator('canvas')
    menu = custom_rta.locator('.module-menu')
    assert menu.bounding_box()['width'] >= 44 and menu.bounding_box()['height'] >= 44
    auto_height = chart.bounding_box()['height']
    menu.tap()
    page.get_by_role('button', name='Appearance', exact=True).tap()
    page.get_by_label('Encabezado').select_option('compact')
    page.locator('dialog').get_by_role('button', name='Cerrar', exact=True).tap()
    compact_height = chart.bounding_box()['height']
    assert compact_height <= auto_height - 25
    menu.tap()
    page.get_by_role('button', name='Appearance', exact=True).tap()
    page.get_by_label('Encabezado').select_option('hidden')
    page.locator('dialog').get_by_role('button', name='Cerrar', exact=True).tap()
    assert chart.bounding_box()['height'] >= compact_height + 25
    page.wait_for_function("(id) => { const c = document.querySelector('[data-module=' + CSS.escape(id) + '] canvas'); return Math.abs(c.height - c.clientHeight * devicePixelRatio) <= 3; }",
                           arg=custom_rta.get_attribute('data-module'))
    expect(compact).to_be_hidden()
    expect(custom_rta).to_have_attribute('data-header', 'hidden')
    menu.tap()
    expect(page.locator('dialog')).to_be_visible()
    page.locator('dialog').get_by_role('button', name='Cerrar', exact=True).tap()
    page.locator('#mode').click()
    initial_box = custom_rta.bounding_box()
    menu.tap()
    page.locator('dialog').get_by_role('button', name='Cerrar', exact=True).tap()
    assert custom_rta.bounding_box() == initial_box
    expect(custom_rta.locator('.resize')).to_be_visible()
    page.locator('#workspace-picker').click()
    page.get_by_role('button', name='FOH Master', exact=True).click()
    page.locator('#settings').click()
    page.get_by_label('Tema').select_option('daylight')
    page.get_by_role('button', name='Calibración SPL', exact=True).click()
    page.locator('dialog').get_by_role('button', name='Edit', exact=True).click()
    page.get_by_label('Referencia del borrador').fill('96')
    page.get_by_role('button', name='Apply · guardar borrador', exact=True).click()
    expect(page.get_by_text('Sin calibración SPL', exact=True).last).to_be_visible()
    page.get_by_role('button', name='Cerrar', exact=True).click()
    page.set_viewport_size({'width': 820, 'height': 1180})
    page.wait_for_timeout(250)
    expect(compact).to_be_in_viewport()
    expect(page.locator('#wordmark')).to_be_in_viewport()
    expect(page.locator('#wordmark')).to_have_attribute('src', './assets/spectra-wordmark-day-v4.png')
    assert page.evaluate("""() => [...document.querySelectorAll('.floats .module')].every(card => {
      const bounds = document.querySelector('#workspace').getBoundingClientRect(), rect=card.getBoundingClientRect();
      return rect.left >= bounds.left && rect.top >= bounds.top && rect.right <= bounds.right+.5 && rect.bottom <= bounds.bottom+.5;
    })""")
    page.locator('#workspace-picker').click()
    page.get_by_role('button', name='Soundcheck', exact=True).click()
    expect(page.locator('.dock .module[data-type=rta]')).to_have_count(2)
    view = page.locator('.dock .module[data-type=rta]').first
    view.locator('.module-menu').click()
    page.get_by_role('button', name='Module', exact=True).click()
    page.get_by_role('button', name='Maximize', exact=True).click()
    expect(page.locator('#maximized .module')).to_have_count(1)
    page.locator('#maximized .module-menu').click()
    page.get_by_role('button', name='Module', exact=True).click()
    page.get_by_role('button', name='Restore', exact=True).click()
    expect(page.locator('#maximized')).to_be_hidden()
    page.locator('#settings').click()
    page.get_by_label('Ocultar cabecera en Live').check()
    page.locator('dialog').get_by_role('button', name='Cerrar', exact=True).click()
    page.locator('#mode').click()
    expect(page.locator('#reveal')).to_be_visible(timeout=7500)
    expect(page.locator('#mini-signal')).to_have_text('Demo')
    page.locator('#reveal').click()
    expect(page.locator('#toolbar')).to_be_visible()
    page.wait_for_function('navigator.serviceWorker.controller !== null')
    assert page.evaluate("""async () => {
      const { scope } = await navigator.serviceWorker.ready;
      const version = (await caches.keys()).find(name => name.startsWith('spectra-visual:' + scope + ':'));
      const cache = await caches.open(version);
      const requests = await cache.keys();
      return ['spectra-wordmark-v4.png', 'spectra-wordmark-day-v4.png', 'spectra-favicon-v4.png',
        'spectra-touch-v4.png', 'spectra-icon-v4-192.png', 'spectra-icon-v4-512.png']
        .every(name => requests.some(request => request.url === scope + 'assets/' + name)) &&
        !requests.some(request => request.url.includes('-v3'));
    }"""), 'The active service worker must cache the versioned graphics'
    if pages_root:
        assert page.evaluate("""async () => {
          const registration = await navigator.serviceWorker.ready;
          if (registration.scope !== location.origin + '/Spectra/visual/') return false;
          const names = await caches.keys();
          const visual = names.filter(name => name.startsWith('spectra-visual:' + registration.scope + ':'));
          if (visual.length !== 1 || !names.includes('spectra-lab-isolation-test')) return false;
          const cache = await caches.open(visual[0]);
          const entries = await cache.keys();
          const revision = await (await fetch('./revision.json')).json();
          const labRevision = await (await fetch('../revision.json')).json();
          return entries.length > 0 && entries.every(entry => entry.url.startsWith(registration.scope)) &&
            /^[0-9a-f]{40}$/.test(revision.commit) && revision.labCommit === labRevision.commit;
        }"""), 'Visual service-worker scope, cache contents or source revisions do not match'
        lab_page.reload()
        assert lab_page.evaluate('navigator.serviceWorker.controller === null')
        assert lab_page.evaluate('async () => !(await navigator.serviceWorker.getRegistration())'), 'LAB-A has an overlapping service-worker registration'
        lab_page.close()
    reduced = context.new_page()
    reduced.emulate_media(reduced_motion='reduce')
    reduced.goto(url, wait_until='domcontentloaded')
    expect(reduced.locator('.module')).to_have_count(3)
    expect(reduced.locator('#startup')).to_have_count(0)
    reduced.close()
    page.bring_to_front()
    # Make offline verification deterministic in engines that do not emulate offline mode.
    server.shutdown()
    server.server_close()
    page.reload(wait_until='domcontentloaded')
    verify_splash()
    expect(page.locator('#workspace-name')).to_have_text('Soundcheck')
    expect(page.locator('html')).to_have_attribute('data-theme','daylight')
    expect(page.locator('#signal')).to_have_text('Sin señal')
    expect(page.locator('.module')).to_have_count(3)
    assert not errors, errors
    print(engine + ': 6-panel demo, Freeze, Edit, geometry, independent SPL settings, gradients, theme, calibration draft, rotation and offline reload passed')

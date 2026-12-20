import os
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
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.goto(url)
    expect(page.locator('.module')).to_have_count(6)
    expect(page.locator('#signal')).to_have_text('Sin señal')
    assert page.locator('#add').is_disabled()
    expect(page.locator('.meter-value').first).to_have_text('—')
    page.locator('#demo').click()
    expect(page.locator('#signal')).to_contain_text('datos sintéticos')
    expect(page.locator('.meter-value').first).to_have_text('—')
    assert page.evaluate('window.isSecureContext')
    assert page.evaluate("""async () => {
      const url = document.querySelector('link[rel="manifest"]').href;
      const manifest = await (await fetch(url)).json();
      return manifest.display === 'standalone' && manifest.scope === './' &&
        (await Promise.all(manifest.icons.map(icon => fetch(new URL(icon.src, url))))).every(response => response.ok);
    }""")
    card = page.locator('.dock .module[data-type=rta]').first
    card.get_by_role('button', name='Menú de RTA').click()
    page.get_by_role('button', name='Module', exact=True).click()
    page.get_by_role('button', name='Freeze', exact=True).click()
    canvas = card.locator('canvas')
    other = page.locator('.dock .module[data-type=target] canvas')
    start = canvas.evaluate('(canvas) => canvas.toDataURL()')
    changing = other.evaluate('(canvas) => canvas.toDataURL()')
    page.wait_for_timeout(260)
    assert start == canvas.evaluate('(canvas) => canvas.toDataURL()')
    assert changing != other.evaluate('(canvas) => canvas.toDataURL()')
    page.locator('#mode').click()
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
    # Drag a docked header onto a neighboring card and resize through its handle.
    target = page.locator('.dock .module[data-type=target]')
    source_box = target.locator('.module-head').bounding_box()
    target_box = card.locator('.module-head').bounding_box()
    page.mouse.move(source_box['x'] + 30, source_box['y'] + 20)
    page.mouse.down()
    page.mouse.move(target_box['x'] + 100, target_box['y'] + 20, steps=12)
    page.mouse.up()
    assert page.locator('.dock .module').first.get_attribute('data-type') == 'target'
    handle = card.locator('.resize').bounding_box()
    page.mouse.move(handle['x'] + 20, handle['y'] + 20)
    page.mouse.down()
    page.mouse.move(handle['x'] - 110, handle['y'] + 120, steps=7)
    page.mouse.up()
    assert card.evaluate("(el) => el.style.getPropertyValue('--span')") != '6'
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
    # Make offline verification deterministic in engines that do not emulate offline mode.
    server.shutdown()
    server.server_close()
    page.reload(wait_until='domcontentloaded')
    expect(page.locator('#workspace-name')).to_have_text('Soundcheck')
    expect(page.locator('html')).to_have_attribute('data-theme','daylight')
    expect(page.locator('#signal')).to_have_text('Sin señal')
    expect(page.locator('.module')).to_have_count(3)
    assert not errors, errors
    print(engine + ': 6-panel demo, Freeze, Edit, geometry, independent SPL settings, gradients, theme, calibration draft, rotation and offline reload passed')

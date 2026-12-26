import { Dialogs } from './dialogs.js';
import { createDemoProvider, frameLabels, noSignal } from './providers.js';
import { load, save } from './storage.js';
import { Views } from './views.js';
import { startSplash } from './splash.js';
import { LiveProvider } from './live/provider.js';
import { Workspace } from './workspace.js';

const get = id => document.getElementById(id);
startSplash(get('startup'));
let storage;
try { storage = window.localStorage; } catch { storage = null; }
const workspace = new Workspace(load(storage));
const toolbar = get('toolbar');
let demo = false, currentStatus = 'none', hideTimer, noticeTimer, storageWarning = false;
let keyboardNavigation = false;
document.addEventListener('pointerdown', () => { keyboardNavigation = false; }, { capture: true });
document.addEventListener('keydown', event => {
  if (event.key === 'Tab') keyboardNavigation = true;
}, { capture: true });
const notify = message => {
  const node = get('notice');
  node.hidden = false;
  node.textContent = message;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { node.hidden = true; }, 4000);
};

function reveal() {
  toolbar.hidden = false;
  get('reveal').hidden = true;
  clearTimeout(hideTimer);
  if (!workspace.editing && workspace.data.autoHide) {
    hideTimer = setTimeout(() => {
      if (get('dialog').open || (keyboardNavigation && toolbar.contains(document.activeElement))) {
        reveal();
        return;
      }
      toolbar.hidden = true;
      get('reveal').hidden = false;
    }, 4500);
  }
}

function render() {
  const { data, editing } = workspace;
  document.documentElement.dataset.theme = data.theme;
  document.documentElement.dataset.mode = data.mode;
  document.querySelector('meta[name=theme-color]').content = data.theme === 'daylight' ? '#eef2f7' : '#080b12';
  get('workspace-name').textContent = workspace.current.title;
  get('mode-name').textContent = editing ? 'Edit' : 'Live';
  get('mode').setAttribute('aria-pressed', String(editing));
  get('add').disabled = !editing;
  get('compact').hidden = !editing;
  const mark = get('wordmark');
  const path = './assets/spectra-wordmark' + (data.theme === 'daylight' ? '-day' : '') + '-v4.png';
  if (mark.getAttribute('src') !== path) mark.src = path;
  get('empty').hidden = workspace.current.modules.length > 0;
  views.reconcile();
  reveal();
}

function persist() {
  if (!save(storage, workspace.data) && !storageWarning) {
    storageWarning = true;
    notify('El almacenamiento local no está disponible.');
  }
}

function commit() {
  persist();
  render();
}

const views = new Views({
  workspace, root: get('workspace'), dock: get('dock'), floats: get('floats'), full: get('maximized'),
  onMenu: id => dialogs.module(id), onFeedback: event => dialogs.livePanels.labelFeedback(event),
  onFeedbackExpired: event => void live.autoLabel(event).catch(error => notify(error.message)), commit, persist,
  onFrame: frame => {
    const label = frame.digital ? 'Prueba digital' : frameLabels[frame.status];
    if (currentStatus === label) return;
    currentStatus = label;
    document.documentElement.dataset.source = frame.status;
    get('signal').textContent = label;
    get('signal').title = frame.reason ?? '';
    get('mini-signal').textContent = frame.status === 'demo' ? 'Demo' : label;
  },
});
const live = new LiveProvider({ storage, notify, changed: () => {
  get('capture').textContent = live.active ? 'Detener' : 'Capturar';
  get('capture').setAttribute('aria-pressed', String(live.active));
  get('demo').disabled = live.active;
  views.invalidate();
} });
const dialogs = new Dialogs({ dialog: get('dialog'), workspace, views, commit, notify, live, startTest: startCapture });

async function startCapture(testSignal) {
  if (live.active) return live.stop();
  demo = false;
  get('demo').setAttribute('aria-pressed', 'false');
  views.use(live);
  try { await live.start(testSignal); }
  catch (error) { views.use(noSignal); notify(error.message); }
}
get('capture').onclick = () => startCapture();
document.addEventListener('visibilitychange', () => { if (document.hidden) void live.stop(); });
window.addEventListener('pagehide', () => { void live.stop(); });

get('workspace-picker').onclick = () => dialogs.workspaces();
get('settings').onclick = () => dialogs.settings();
get('add').onclick = () => dialogs.add();
get('compact').onclick = () => dialogs.compaction();
get('empty-add').onclick = () => { workspace.setMode('edit'); commit(); dialogs.add(); };
get('mode').onclick = () => { workspace.setMode(workspace.editing ? 'live' : 'edit'); commit(); };
get('reveal').onclick = () => { reveal(); get('workspace-picker').focus(); };
get('mini-signal').textContent = frameLabels.none;
get('demo').onclick = () => {
  demo = !demo;
  get('demo').setAttribute('aria-pressed', String(demo));
  views.use(demo ? createDemoProvider() : noSignal);
};
toolbar.addEventListener('pointerdown', reveal);
toolbar.addEventListener('focusout', () => queueMicrotask(() => {
  if (!toolbar.hidden) reveal();
}));
get('dialog').addEventListener('close', reveal);
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !get('dialog').open && workspace.maximized) {
    workspace.maximized = null;
    render();
  }
});
render();

if ('serviceWorker' in navigator && isSecureContext) {
  navigator.serviceWorker.register('./sw.js').then(registration => {
    const offer = () => {
      if (!registration.waiting || !navigator.serviceWorker.controller) return;
      const node = get('notice');
      clearTimeout(noticeTimer);
      node.hidden = false;
      const apply = document.createElement('button');
      apply.textContent = 'Actualizar';
      apply.onclick = () => {
        navigator.serviceWorker.addEventListener('controllerchange', () => location.reload(), { once: true });
        registration.waiting?.postMessage('activate');
      };
      node.replaceChildren('Actualización disponible ', apply);
    };
    registration.addEventListener('updatefound', () => {
      registration.installing?.addEventListener('statechange', offer);
    });
    offer();
  }).catch(() => notify('La interfaz sin conexión no se pudo preparar.'));
}

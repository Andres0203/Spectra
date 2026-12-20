import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Workspace, floatingBox, recover } from '../src/workspace.js';
import { load, save, storageKey } from '../src/storage.js';
import { normalizeStops, colorAt, paletteStops } from '../src/gradient.js';
import { absoluteLevel, createDemoProvider, frameLabels, noSignal, sourceFrame } from '../src/providers.js';

test('create, duplicate and remove retain independent configs and stable IDs', () => {
  const workspace = new Workspace();
  workspace.setMode('edit');
  const meter = workspace.add('meter', { metric: 'LCpeak' });
  const twin = workspace.duplicate(meter.id);
  assert.notEqual(meter.id, twin.id);
  assert.notEqual(meter.config.appearance.stops, twin.config.appearance.stops);
  workspace.configure(twin.id, { ...twin.config, analysis: { metric: 'LAS' } });
  assert.equal(meter.config.analysis.metric, 'LCpeak');
  assert.equal(twin.config.analysis.metric, 'LAS');
  workspace.remove(twin.id);
  assert.equal(workspace.find(twin.id), undefined);
  assert.equal(workspace.find(meter.id), meter);
});

test('Live locks layout changes while retaining per-module configuration', () => {
  const workspace = new Workspace();
  const module = workspace.current.modules[0];
  assert.equal(workspace.add('meter'), null);
  workspace.float(module.id);
  workspace.resizeDock(module.id, 10, 8);
  workspace.remove(module.id);
  assert.equal(module.floating, false);
  assert.equal(module.span, 6);
  workspace.rename(module.id, 'RTA PA');
  workspace.maximize(module.id);
  assert.equal(workspace.maximized, module.id);
  assert.equal(module.name, 'RTA PA');
  workspace.configure(module.id, { analysis: { feedback: true } });
  assert.equal(module.config.analysis.feedback, true);
});

test('Edit moves and resizes docked instances and clamps floating geometry', () => {
  const workspace = new Workspace();
  workspace.setMode('edit');
  const first = workspace.current.modules[0], second = workspace.current.modules[1];
  workspace.reorder(second.id, first.id);
  assert.equal(workspace.layout().get(second.id).column, 0);
  assert.equal(workspace.resizeDock(first.id, 18, 1), false);
  assert.equal(workspace.resizeDock(first.id, 4, 2), true);
  assert.deepEqual([first.span, first.rows], [4, 2]);
  workspace.float(first.id);
  assert.equal(first.config.appearance.background, .82);
  const area = { width: 800, height: 560 };
  workspace.setBox(first.id, { left: 900, top: -3, width: 300, height: 100 }, area);
  assert.deepEqual(floatingBox(first.rect, area), { left: 500, top: 0, width: 300, height: 100 });
  assert.deepEqual(floatingBox(first.rect, { width: 220, height: 90 }), { left: 0, top: 0, width: 220, height: 90 });
  workspace.float(first.id);
  assert.equal(first.floating, false);
  assert.equal(first.span, 4);
});

test('workspace presets, custom reset, theme, layout and configuration survive reload', () => {
  const storage = new Map();
  storage.getItem = storage.get.bind(storage);
  storage.setItem = storage.set.bind(storage);
  const workspace = new Workspace();
  workspace.select('soundcheck');
  assert.equal(workspace.current.modules.filter(module => module.type === 'rta').length, 2);
  workspace.setMode('edit');
  const key = workspace.saveLayout('Sala');
  const first = workspace.current.modules[0];
  workspace.remove(first.id);
  workspace.data.theme = 'daylight';
  assert.ok(save(storage, workspace.data));
  const restored = new Workspace(load(storage));
  assert.equal(restored.data.active, key);
  assert.equal(restored.data.theme, 'daylight');
  assert.equal(restored.current.modules.length, 2);
  restored.reset();
  assert.equal(restored.current.modules[0].id, first.id);
  restored.select('foh');
  restored.select('soundcheck');
  assert.equal(restored.current.modules.length, 3);
  storage.setItem(storageKey, 'broken json');
  assert.equal(load(storage).active, 'foh');
});

test('invalid state is repaired without rendering unknown types or duplicate IDs', () => {
  const data = recover({ version: 1, active: 'foh', layouts: {
    foh: { modules: [{ id: 'same', type: 'meter', span: 900, rect: { x: 5 }, config: { analysis: { metric: 'fake', lower: 139, upper: 30 } } },
      { id: 'same', type: 'rta' }, { id: 'rogue', type: '__proto__' }, null] },
  } });
  const [meter, rta] = data.layouts.foh.modules;
  assert.equal(data.layouts.foh.modules.length, 2);
  assert.notEqual(meter.id, rta.id);
  assert.equal(meter.rect.x, 1);
  assert.equal(meter.span, 12);
  assert.equal(meter.config.analysis.metric, 'LAeq');
  assert.equal(meter.config.analysis.upper, 140);
});

test('gradient positions are normalized and stepped and smooth colors differ', () => {
  const stops = normalizeStops([{ color: '#ffffff', position: 3 }, { color: '#000000', position: -.2 }]);
  assert.deepEqual(stops.map(stop => stop.position), [0, 1]);
  assert.equal(colorAt(stops, .5, 'smooth'), '#808080');
  assert.equal(colorAt(stops, .5, 'stepped'), '#000000');
  assert.equal(paletteStops('Spectral').length, 7);
});

test('provenance gates absolute levels even if demo or uncalibrated frames carry numbers', () => {
  assert.equal(noSignal.sample().status, 'none');
  assert.equal(sourceFrame({ status: 'unknown' }).status, 'none');
  const demo = createDemoProvider();
  const first = demo.sample(1000);
  assert.notEqual(demo.sample(1200), first);
  assert.equal(first.status, 'demo');
  assert.match(frameLabels[first.status], /sintéticos/);
  const reading = { calibration: { status: 'valid' }, levels: { LAeq: { unit: 'dBSPL', value: 85, integration: '60' } } };
  assert.equal(absoluteLevel({ status: 'demo', ...reading }, 'LAeq', '60'), null);
  assert.equal(absoluteLevel({ status: 'invalid', ...reading }, 'LAeq', '60'), null);
  assert.equal(absoluteLevel({ status: 'real', levels: reading.levels }, 'LAeq', '60'), null);
  assert.equal(absoluteLevel({ status: 'real', ...reading }, 'LAeq', '10'), null);
  assert.equal(absoluteLevel({ status: 'real', ...reading }, 'LAeq', '60'), 85);
});

test('floating order is independent of dock order and survives recovery', () => {
  const workspace = new Workspace();
  const ids = workspace.current.modules.map(item => item.id);
  const windows = workspace.current.modules.filter(item => item.floating);
  assert.ok(workspace.stack(windows[0].id));
  assert.deepEqual(workspace.current.modules.map(item => item.id), ids);
  const restored = new Workspace(recover(JSON.parse(JSON.stringify(workspace.data))));
  assert.ok(restored.find(windows[0].id).z > restored.find(windows[2].id).z);
  restored.setMode('edit');
  restored.float(ids[0]);
  assert.equal(restored.layout().has(ids[0]), false);
  restored.float(ids[0]);
  assert.deepEqual(restored.current.modules.map(item => item.id), ids);
});


test('floating top meters releases their cells; the RTA can move and widen without shifting neighbours', () => {
  const workspace = new Workspace();
  workspace.select('custom');
  workspace.setMode('edit');
  const meters = [workspace.add('meter'), workspace.add('meter')];
  const rta = workspace.add('rta');
  const target = workspace.add('target');
  assert.ok(workspace.moveDock(target.id, 0, 4));
  const targetBefore = workspace.layout().get(target.id);
  assert.equal(workspace.layout().get(rta.id).column, 6);
  assert.equal(workspace.moveDock(rta.id, 0, 0), false);
  meters.forEach(meter => workspace.float(meter.id));
  assert.equal(workspace.layout().has(meters[0].id), false);
  assert.equal(workspace.layout().get(rta.id).column, 6);
  assert.ok(workspace.moveDock(rta.id, 0, 0));
  assert.ok(workspace.resizeDock(rta.id, 12, 4));
  assert.deepEqual(workspace.layout().get(target.id), targetBefore);
  workspace.float(meters[0].id);
  assert.ok(workspace.layout().get(meters[0].id).row >= 4);
  const persisted = new Workspace(recover(JSON.parse(JSON.stringify(workspace.data))));
  assert.deepEqual(persisted.layout().get(rta.id), { column: 0, row: 0, span: 12, rows: 4 });
});

test('old slot flags are ignored and compaction is opt-in in Edit', () => {
  const workspace = new Workspace();
  const [rta, target] = workspace.current.modules;
  const legacy = JSON.parse(JSON.stringify(workspace.data));
  const floater = legacy.layouts.foh.modules.find(module => module.floating);
  floater.dockSlot = true;
  const restored = new Workspace(recover(legacy));
  assert.equal(restored.layout().has(floater.id), false);
  restored.setMode('edit');
  assert.ok(restored.moveDock(rta.id, 0, 15));
  restored.setMode('live');
  restored.compact();
  assert.equal(restored.layout().get(rta.id).row, 15);
  assert.equal(restored.layout().get(target.id).row, 0);
  restored.setMode('edit');
  restored.compact();
  assert.ok(restored.layout().get(rta.id).row < 15);
});

test('legacy top placeholders migrate to free cells without moving pinned neighbours', () => {
  const workspace = new Workspace();
  workspace.select('custom');
  workspace.setMode('edit');
  const meters = [workspace.add('meter'), workspace.add('meter')];
  const rta = workspace.add('rta');
  const legacy = JSON.parse(JSON.stringify(workspace.data));
  for (const module of legacy.layouts.custom.modules) {
    delete module.dock;
    delete module.narrowDock;
    if (module.type === 'meter') Object.assign(module, { floating: true, dockSlot: true });
  }
  const restored = new Workspace(recover(legacy));
  assert.deepEqual(restored.layout().get(rta.id), { column: 6, row: 0, span: 6, rows: 4 });
  assert.ok(meters.every(meter => !restored.layout().has(meter.id)));
  assert.ok(restored.moveDock(rta.id, 0, 0));
  assert.ok(restored.resizeDock(rta.id, 12, 4));
});

test('compaction has three directions, restores exact dock geometry after reload and leaves floats untouched', () => {
  for (const columns of [12, 1]) {
    for (const mode of ['vertical', 'horizontal', 'auto']) {
      const workspace = new Workspace();
      workspace.select('custom');
      workspace.setMode('edit');
      const left = workspace.add('rta');
      const right = workspace.add('meter');
      const floating = workspace.add('meter', { floating: true });
      assert.ok(workspace.moveDock(left.id, columns === 12 ? 3 : 0, 8, columns));
      assert.ok(workspace.moveDock(right.id, columns === 12 ? 9 : 0, 15, columns));
      const before = workspace.layout(columns);
      const snapshot = structuredClone(floating);
      const changed = workspace.compact(columns, mode);
      if (mode === 'horizontal' && columns === 1) {
        assert.equal(changed, false);
        continue;
      }
      assert.ok(changed);
      const compacted = workspace.layout(columns);
      for (const [id, box] of compacted) {
        assert.equal(box.span, before.get(id).span);
        assert.equal(box.rows, before.get(id).rows);
        if (mode === 'vertical') assert.equal(box.column, before.get(id).column);
        if (mode === 'horizontal') assert.equal(box.row, before.get(id).row);
      }
      assert.deepEqual(floating, snapshot);
      const restored = new Workspace(recover(JSON.parse(JSON.stringify(workspace.data))));
      assert.deepEqual(restored.layout(columns), compacted);
      assert.ok(restored.undoCompaction());
      assert.deepEqual(restored.layout(columns), before);
      assert.deepEqual(restored.find(floating.id), snapshot);
      assert.equal(restored.undoCompaction(), false);
    }
  }
});

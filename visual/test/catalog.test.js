import test from 'node:test';
import assert from 'node:assert/strict';
import { bandMean, frequencyBands, modes } from '../src/catalog.js';
import { normalizeConfig, registry } from '../src/registry.js';
import { frequencies } from '../src/providers.js';

test('catalogue choices, headings and variant settings round-trip per instance', () => {
  assert.deepEqual(Object.keys(registry), ['rta', 'target', 'spectrogram', 'persistence', 'diagnostics', 'waterfall', 'meter', 'history']);
  for (const [type, variants] of Object.entries(modes)) {
    assert.equal(normalizeConfig(type).analysis.mode, variants[0][0]);
    assert.equal(normalizeConfig(type).header, 'auto');
    for (const [mode] of variants) {
      const saved = normalizeConfig(type, { header: 'hidden', analysis: { mode, bandWidth: '12' } });
      assert.deepEqual(normalizeConfig(type, JSON.parse(JSON.stringify(saved))), saved);
      assert.equal(saved.header, 'hidden');
      assert.equal(saved.analysis.mode, mode);
    }
  }
});

test('logarithmic bands count every input bin once and mean power preserves flat levels', () => {
  for (const divisions of [3, 6, 12]) {
    const bands = frequencyBands(frequencies, divisions);
    const flat = frequencies.map(() => -24);
    assert.equal(bands.reduce((sum, band) => sum + band.end - band.start, 0), frequencies.length);
    assert.equal(bands[0].start, 0);
    assert.equal(bands.at(-1).end, frequencies.length);
    assert.ok(bands.every(band => Math.abs(bandMean(flat, band.start, band.end) + 24) < 1e-10));
  }
});

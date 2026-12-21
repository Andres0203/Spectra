import test from 'node:test';
import assert from 'node:assert/strict';
import { modes } from '../src/catalog.js';
import { normalizeConfig, registry } from '../src/registry.js';
import { frequencies } from '../src/providers.js';
import { octaveBands } from '../src/dsp/spectra-rta.mjs';
import { densityProjection } from '../src/spectral-display.js';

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

test('band projection of constant density integrates the actual bandwidth without gaps', () => {
  for (const divisions of [3, 6, 12, 24, 48]) {
    const bands = octaveBands(8192, 48000, divisions);
    const flat = frequencies.map(() => -24);
    const integrated = densityProjection(frequencies, bands)(flat);
    const total = integrated.reduce((sum, level) => sum + 10 ** (level / 10), 0);
    assert.ok(Math.abs(total / ((20000 - 20) * 10 ** (-24 / 10)) - 1) < 1e-6);
    for (const [index, band] of bands.entries()) {
      assert.ok(Math.abs(integrated[index] - (-24 + 10 * Math.log10(band.high - band.low))) < 1e-5);
    }
  }
});

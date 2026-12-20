const { test } = require('node:test');
const assert = require('node:assert/strict');
const { buildSync } = require('esbuild');
const path = require('node:path');
const Module = require('node:module');

const filename = path.join(__dirname, 'profiles-bundle.cjs');
const bundle = buildSync({
  entryPoints: [path.join(__dirname, '../src/profiles.ts')],
  platform: 'node', bundle: true, format: 'cjs', write: false,
});
const compiled = new Module(filename, module);
compiled._compile(bundle.outputFiles[0].text, filename);
const { diff, newProfile, needsCalibration, format } = compiled.exports;

test('new local profiles are independent and never inherit an account', () => {
  const first = newProfile('');
  const second = newProfile('');
  assert.equal(first.user_id, '');
  assert.equal(second.user_id, '');
  assert.notEqual(first.id, second.id);
  first.dpi = 2400;
  const next = newProfile('');
  assert.notEqual(next.id, first.id);
  assert.equal(next.dpi, 800);
  assert.equal(newProfile('owner').user_id, 'owner');
});

test('visible changes include only editable settings and ignore timestamps', () => {
  const profile = newProfile('owner');
  const updated = { ...profile, updated_at: '2026-12-20T12:00:00Z' };
  assert.deepEqual(diff(profile, updated), []);
  assert.deepEqual(diff(profile, { ...updated, game: 'Valorant', dpi: 1600, scaling_mode: 'aspect' }),
    ['game', 'dpi', 'scaling_mode']);
});

test('the editor distinguishes manual calibration from built-in yaw and unavailable values', () => {
  const cs = newProfile('owner');
  const valorant = { ...cs, game: 'Valorant' };
  assert.equal(needsCalibration(cs), false);
  assert.equal(needsCalibration(valorant), false);
  for (const game of ['Roblox', 'Fortnite', 'Custom title', 'constructor']) assert.equal(needsCalibration({ ...cs, game }), true);
  assert.equal(format(null), '–');
  assert.equal(format(NaN), '–');
  assert.equal(format(0.15714, 4), '0,1571');
});

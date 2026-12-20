const { test } = require('node:test');
const assert = require('node:assert/strict');
const { buildSync } = require('esbuild');
const path = require('node:path');
const Module = require('node:module');

const filename = path.join(__dirname, 'config-history-bundle.cjs');
const bundle = buildSync({
  entryPoints: [path.join(__dirname, '../src/config-history.ts')],
  platform: 'node', bundle: true, format: 'cjs', write: false,
});
const compiled = new Module(filename, module);
compiled._compile(bundle.outputFiles[0].text, filename);
const { versionOf, sameConfig, loadConfigs, backupConfigs, importConfigs, prependConfigs, maxConfigBytes } = compiled.exports;

function storage() {
  const records = new Map();
  global.localStorage = {
    getItem: key => records.get(key) ?? null,
    setItem: (key, value) => records.set(key, value),
  };
  return records;
}

const a = versionOf({ crosshair: 'aim-1', autoexec: 'sensitivity 1\r\n// α' }, 'Original');
const b = versionOf({ crosshair: 'aim-2', autoexec: '' }, 'Second');

test('rollback adds a new config revision without replacing the original or leaking across profiles or users', () => {
  storage();
  prependConfigs('local', 'game-1', [], [b, a]);
  const original = loadConfigs('local', 'game-1');
  const restored = versionOf(original[1], 'Restored');
  prependConfigs('local', 'game-1', original, [restored]);
  const versions = loadConfigs('local', 'game-1');
  assert.deepEqual(versions, [restored, b, a]);
  assert.notEqual(versions[0].id, a.id);
  assert.equal(sameConfig(versions[0], a), true);
  assert.deepEqual(loadConfigs('local', 'game-2'), []);
  assert.deepEqual(loadConfigs('account', 'game-1'), []);
});

test('backup preserves line endings and only imports new versions', () => {
  const json = backupConfigs([b, a]);
  assert.deepEqual(importConfigs(json, []), [b, a]);
  assert.deepEqual(importConfigs(json, [a]), [b]);
  assert.deepEqual(importConfigs(json, [b, a]), []);
  assert.throws(() => importConfigs(json, [{ ...a, autoexec: 'different' }]));
});

test('import rejects malformed or oversized data and duplicate IDs', () => {
  for (const versions of [[null], [a, a], [{ ...a, savedAt: '-' }], [{ ...a, autoexec: '\0' }],
    [{ ...a, crosshair: 'a\nb' }], [{ ...a, autoexec: 'ș'.repeat(maxConfigBytes) }]]) {
    assert.throws(() => importConfigs(backupConfigs(versions), []));
  }
  assert.throws(() => importConfigs('{}', []));
  assert.throws(() => versionOf({ crosshair: '', autoexec: ' ' }, ''));
});

test('a stale tab, unreadable history or a full local store never replaces existing data', () => {
  const records = storage();
  prependConfigs('local', 'p', [], [a]);
  assert.throws(() => prependConfigs('local', 'p', [], [b]), /stale/);
  global.localStorage.setItem = () => { throw new Error('quota'); };
  assert.throws(() => prependConfigs('local', 'p', [a], [b]), /quota/);
  assert.deepEqual(loadConfigs('local', 'p'), [a]);
  records.set('gear-vault:local:config:p', '{');
  assert.throws(() => loadConfigs('local', 'p'));
  assert.throws(() => prependConfigs('local', 'p', [], [b]), /stale/);
  assert.equal(records.get('gear-vault:local:config:p'), '{');
});

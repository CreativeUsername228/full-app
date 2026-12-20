const { test } = require('node:test');
const assert = require('node:assert/strict');
const { buildSync } = require('esbuild');
const path = require('node:path');
const Module = require('node:module');

const file = path.join(__dirname, 'controls-bundle.cjs');
const bundle = buildSync({
  entryPoints: [path.join(__dirname, '../src/nexus/control-model.ts')],
  platform: 'node', bundle: true, format: 'cjs', write: false,
});
const compiled = new Module(file, module);
compiled._compile(bundle.outputFiles[0].text, file);
const { capture, historyLimit, playhead } = compiled.exports;

test('clipboard keeps exact formatting, skips whitespace and deduplicates without losing pins', () => {
  const text = 'if (ok) {\n  run();\n}\n';
  const first = [{ id: '1', text: 'url', pinned: false }, { id: '2', text, pinned: true }];
  assert.equal(capture(first, '  \t\n', 'empty'), first);
  const result = capture(first, text, '3');
  assert.deepEqual(result, [first[1], first[0]]);
  assert.equal(first[1].id, '2');
});

test('clipboard removes the oldest unpinned copy, never exceeds 20 and protects a fully pinned list', () => {
  assert.equal(historyLimit, 20);
  const items = Array.from({ length: historyLimit }, (_, i) => ({ id: String(i), text: String(i), pinned: i !== 6 }));
  const next = capture(items, 'new', 'new');
  assert.equal(next.length, 20);
  assert.equal(next[0].text, 'new');
  assert.ok(!next.some(item => item.id === '6'));
  const pinned = items.map(item => ({ ...item, pinned: true }));
  assert.deepEqual(capture(pinned, 'new', 'new'), pinned);
});

test('SMTC progress follows rate, respects pause and clamps to track boundaries', () => {
  const track = { position: 12, playing: true, rate: 1.5, duration: 30 };
  assert.equal(playhead(track, 4), 18);
  assert.equal(playhead(track, 90), 30);
  assert.equal(playhead(track, -10), 12);
  assert.equal(playhead({ ...track, playing: false }, 4), 12);
  assert.equal(playhead({ ...track, rate: -1 }, 45), 0);
});

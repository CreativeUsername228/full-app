const { test } = require('node:test');
const assert = require('node:assert/strict');
const { buildSync } = require('esbuild');
const path = require('node:path');
const Module = require('node:module');

const file = path.join(__dirname, 'rules-bundle.cjs');
const bundle = buildSync({
  entryPoints: [path.join(__dirname, '../src/nexus/rules.ts')],
  platform: 'node', bundle: true, format: 'cjs', write: false,
});
const compiled = new Module(file, module);
compiled._compile(bundle.outputFiles[0].text, file);
const { blankScene, buildRequest, edges, matches, parseScenes, processNames, shouldRestore, validScene } = compiled.exports;

const now = new Date(2026, 0, 5, 9, 0);
const signals = { running: ['my game.exe'], battery: 24, plugged: false };
const base = {
  ...blankScene(), name: 'Low power', changes: { volume: 0 },
  conditions: [{ kind: 'below', value: 25 }, { kind: 'battery' }],
};

test('strict thresholds, AND and OR, and unknown readings', () => {
  assert.equal(matches(base, signals, now), true);
  assert.equal(matches(base, { ...signals, battery: 25 }, now), false);
  assert.equal(matches(base, { ...signals, battery: null }, now), null);
  assert.equal(matches(base, { ...signals, plugged: true, battery: null }, now), false);
  assert.equal(matches({ ...base, any: true }, { ...signals, plugged: true }, now), true);
  assert.equal(matches({ ...base, any: true }, { ...signals, plugged: true, battery: null }, now), null);
  assert.equal(matches({ ...base, conditions: [] }, signals, now), false);
});

test('rules fire once on initial match and rearm only after a definite mismatch', () => {
  const previous = new Map();
  const check = battery => edges([base], { ...signals, battery }, now, previous);
  assert.deepEqual(check(24).start, [base]);
  assert.deepEqual(check(23).start, []);
  assert.deepEqual(check(null), { start: [], stop: [] });
  assert.deepEqual(check(22).start, []);
  assert.deepEqual(check(25).stop, [base]);
  assert.deepEqual(check(24).start, [base]);
  assert.deepEqual(edges([{ ...base, enabled: false }], signals, now, new Map()).start, []);
});

test('overnight windows use inclusive start, exclusive end and local weekdays', () => {
  const night = { ...base, conditions: [{ kind: 'hours', start: '23:00', end: '06:00' }, { kind: 'days', days: [1] }] };
  assert.equal(matches(night, signals, new Date(2026, 0, 5, 23, 0)), true);
  assert.equal(matches(night, signals, new Date(2026, 0, 5, 5, 59)), true);
  assert.equal(matches(night, signals, new Date(2026, 0, 5, 6, 0)), false);
  assert.equal(matches(night, signals, new Date(2026, 0, 6, 5, 59)), false);
});

test('temporary sessions reconcile on reload, account switch, rule removal and lost conditions', () => {
  const rule = { ...base, restore: true };
  const status = { id: rule.id, owner: 'local', game: false, temporary: true, failed: false };
  const check = (rules, stop = []) => shouldRestore(status, 'local', rules, stop);
  assert.equal(check([]), true);
  assert.equal(check([{ ...rule, enabled: false }]), true);
  assert.equal(shouldRestore(status, 'another', [rule], []), true);
  assert.equal(check([rule]), false);
  const first = edges([rule], { ...signals, plugged: true }, now, new Map());
  assert.equal(check([rule], first.stop), true);
  assert.equal(shouldRestore({ ...status, game: true }, 'another', [], []), false);
  assert.equal(shouldRestore({ ...status, failed: true }, 'local', [], []), false);
});

test('game and process rules use exact case-insensitive names and enable native restoration', () => {
  const rule = { ...base, restore: true, conditions: [{ kind: 'running', value: 'My Game.EXE' }] };
  assert.deepEqual(processNames([rule, rule]), ['my game.exe']);
  assert.equal(matches(rule, signals, now), true);
  assert.equal(matches(rule, { ...signals, running: ['game.exe'] }, now), false);
  assert.equal(matches(rule, { ...signals, running: null }, now), null);
  assert.equal(buildRequest(rule, true).watch, 'My Game.EXE');
  assert.equal(buildRequest(rule, false).watch, null);
  const game = { ...rule, game: { kind: 'steam', value: '730', process: 'cs2.exe' } };
  const request = buildRequest(game, false);
  assert.deepEqual(request.game, { kind: 'steam', value: 730 });
  assert.equal(request.watch, 'cs2.exe');
  assert.equal(request.temporary, true);
});

test('validation allows zero volume and ordinary URLs, rejects command lines, invalid conditions and schemes', () => {
  assert.ok(validScene(base));
  const valid = { ...base, open: [{ kind: 'url', value: 'example.com' }, { kind: 'program', value: 'C:\\My Apps\\Editor.exe' }] };
  assert.ok(validScene(valid));
  assert.equal(buildRequest(valid, true).open[0].value, 'https://example.com/');
  for (const row of [
    { open: [{ kind: 'program', value: 'C:\\tool.exe --arg' }] },
    { open: [{ kind: 'url', value: 'file:///C:/Users' }] },
    { open: [{ kind: 'action', value: 'display' }] },
    { changes: { brightness: 110 } },
    { conditions: [{ kind: 'running', value: '*.exe' }] },
    { conditions: [{ kind: 'days', days: [] }] },
    { game: { kind: 'steam', value: '730/evil', process: 'game.exe' } },
  ]) assert.equal(validScene({ ...base, ...row }), false);
});

test('legacy modes retain useful actions, timer, plan and zero volume without Settings links', () => {
  const [scene] = parseScenes([{ id: 'one', name: 'Example', volume: 0, minutes: 50, power: { id: 'plan' },
    actions: ['downloads', 'audio', 'refresh', 'notepad'] }]);
  assert.deepEqual(scene.changes, { volume: 0, minutes: 50, power: 'plan' });
  assert.deepEqual(scene.open.map(item => item.value), ['downloads', 'notepad']);
  assert.equal(scene.enabled, false);
  assert.deepEqual(parseScenes([scene]), [scene]);
  assert.throws(() => parseScenes([scene, scene]));
});

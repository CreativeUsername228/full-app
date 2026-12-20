const { test } = require('node:test');
const assert = require('node:assert/strict');
const { buildSync } = require('esbuild');
const path = require('node:path');
const Module = require('node:module');

const file = path.join(__dirname, 'nexus-bundle.cjs');
const bundle = buildSync({
  stdin: {
    contents: "export * from './model'; export * from './backup'; export * from './pairing-qr';",
    resolveDir: path.join(__dirname, '../src/nexus'),
    loader: 'ts',
  },
  platform: 'node', bundle: true, format: 'cjs', write: false,
});
const compiled = new Module(file, module);
compiled._compile(bundle.outputFiles[0].text, file);
const {
  layout, reorder, resetTimer, toggleTimer, remaining, duration, localDay, monthGrid,
  sortedTasks, inAgenda, webUrl, bytes, ruleMap, additions, merge, encodeBackup, decodeBackup,
  restoreLayout, latencyStats, validHost, pairingQR,
} = compiled.exports;

test('upgrading a customized layout preserves order and adds missing desktop widgets once', () => {
  const saved = [{key:'notes', hidden:true, wide:false}, {key:'notes', hidden:false, wide:true}, null, {key:'old', hidden:true, wide:false}];
  const restored = restoreLayout(saved, true);
  assert.deepEqual(restored[0], saved[0]);
  assert.equal(restored.filter(x=>x.key === 'notes').length, 1);
  assert.equal(restored.filter(x=>x.key === 'latency').length, 1);
  assert.ok(!restoreLayout(restored,false).some(x=>x.key === 'latency'));
});

test('ping averages ignore timeout samples, retain zero-ms replies and do not fabricate connectivity', () => {
  assert.equal(latencyStats([]).loss, null);
  assert.deepEqual(latencyStats([null,null]), {last:null, peak:1, average:null, loss:100});
  assert.deepEqual(latencyStats([0,null,10,20]), {last:20, peak:20, average:10, loss:25});
  for (const host of ['127.0.0.1', 'eu-1.example.org']) assert.ok(validHost(host));
  for (const bad of ['https://host', 'host:443', '.a', 'a..b', 'a/'.repeat(32), 'x'.repeat(64), {}]) assert.ok(!validHost(bad));
});

test('pairing matrix matches an independent version 4-L mask 0 reference, including padding and parity', () => {
  const url = 'http://192.168.1.10:50000/#0123456789abcdef0123456789abcdef';
  const hash = require('node:crypto').createHash('sha256').update(JSON.stringify(pairingQR(url))).digest('hex');
  assert.equal(hash, '089f1286436c4016e0358e78dc8123da0c15edbf96c8aa8d66265676066632ac');
  assert.throws(() => pairingQR('x'.repeat(79)));
});

test('PC commands never appear in the initial web layout and reordering is immutable', () => {
  const web = layout(false);
  assert.ok(!web.some(x => ['actions','computer'].includes(x.key)));
  assert.ok(layout(true).some(x => x.key === 'computer'));
  assert.equal(reorder(web, 0, -1), web);
  assert.equal(reorder(web, 1, -1)[0], web[1]);
  assert.equal(web[0].key, 'tasks');
});

test('calendar uses local dates and complete Monday through Sunday weeks including leap day', () => {
  assert.equal(localDay(new Date(2026, 0, 1, 0, 1)), '2026-01-01');
  const dates = monthGrid(2024, 1);
  assert.equal(dates[0].getDay(), 1);
  assert.equal(dates.at(-1).getDay(), 0);
  assert.ok(dates.map(localDay).includes('2024-02-29'));
  assert.equal(monthGrid(2026, 2).length, 42);
  assert.equal(monthGrid(2021, 1).length, 28);
});

test('agenda keeps unfinished overdue tasks, orders by importance and hides completed past dates', () => {
  const today = '2026-12-20';
  const yesterday = { day: '2026-12-19', important: false, done: false, time: '' };
  const todayTask = { ...yesterday, day: today };
  const important = { ...todayTask, important: true };
  assert.equal(inAgenda(yesterday, today), true);
  assert.equal(inAgenda({ ...yesterday, done: true }, today), false);
  assert.equal(inAgenda({ ...todayTask, day: '2026-12-21' }, today), false);
  assert.deepEqual(sortedTasks([todayTask, important, yesterday]), [yesterday, important, todayTask]);
});

test('focus countdown uses a deadline, pauses without drift and handles elapsed background time', () => {
  const start = toggleTimer(resetTimer(25), 10000);
  assert.equal(remaining(start, 11000), 1499);
  const paused = toggleTimer(start, 70000);
  assert.equal(duration(remaining(paused, 90000)), '24:00');
  const resumed = toggleTimer(paused, 90000);
  assert.equal(remaining(resumed, 1530000), 0);
  assert.equal(remaining(resumed, 9999999), 0);
});

test('only ordinary web links are accepted in favorites', () => {
  assert.equal(webUrl('example.org'), 'https://example.org/');
  for (const value of ['file:///C:/folder', 'javascript:void(0)', 'data:text/plain,hi', 'https://user:pass@example.com', 'gearvault://auth/callback']) {
    assert.equal(webUrl(value), null);
  }
});

test('sort rules normalize extensions, reject duplicate rules and never accept nested paths', () => {
  const rules = ruleMap('JPG, .png = Poze\npdf=Școală');
  assert.equal(rules.jpg, 'Poze');
  assert.equal(rules.pdf, 'Școală');
  assert.throws(() => ruleMap('jpg=../poze'));
  assert.throws(() => ruleMap('doc=One\nDOC=Two'));
  assert.throws(() => ruleMap('doc=C:\\data'));
  assert.equal(bytes(0), '0 B');
  assert.equal(bytes(1024 ** 3), '1 GB');
});

const data = {
  tasks: [{ id: crypto.randomUUID(), title: 'Plan', day: '2026-12-20', time: '17:00', important: true, done: false }],
  notes: [{ id: crypto.randomUUID(), title: 'Temă', body: 'Text', updated: 1700000000000, pinned: true }],
  favorites: [{ id: crypto.randomUUID(), name: 'Example', url: 'https://example.com/' }],
};

test('personal transfer round-trips and never overwrites a local item with the same id', () => {
  const copy = decodeBackup(encodeBackup(data));
  assert.deepEqual(copy, data);
  copy.notes[0].body = 'new';
  assert.deepEqual(merge(data, additions(data, copy)), data);
  const empty = { tasks: [], notes: [], favorites: [] };
  assert.deepEqual(merge(empty, additions(empty, copy)), copy);
});

test('personal transfer rejects invalid dates, duplicate identifiers and non-web favorites', () => {
  assert.throws(() => decodeBackup('{"version":1}'));
  assert.throws(() => decodeBackup(encodeBackup(data).replace('2026-12-20', '2026-02-30')));
  assert.throws(() => decodeBackup(encodeBackup({ ...data, notes: [...data.notes, ...data.notes] })));
  assert.throws(() => decodeBackup(encodeBackup(data).replace('https://example.com/', 'file:///Documents')));
});

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { buildSync } = require('esbuild');
const Module = require('node:module');
const path = require('node:path');

const result = buildSync({entryPoints:[path.join(__dirname,'../src/lib.ts')],bundle:true,platform:'node',format:'cjs',write:false,define:{'import.meta.env.VITE_SUPABASE_URL':'undefined','import.meta.env.VITE_SUPABASE_ANON_KEY':'undefined','import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY':'undefined'}});
const compiled = new Module(path.join(__dirname,'calculator-bundle.cjs'), module);
compiled.filename = path.join(__dirname,'calculator-bundle.cjs');
compiled.paths = module.paths;
compiled._compile(result.outputFiles[0].text, compiled.filename);
const { cm360, convertSensitivity } = compiled.exports;

test('manual percent and direct scales produce equal rotation when calibrated equally', () => {
  const fortnite = {game:'Fortnite',dpi:800,sensitivity:10};
  const roblox = {game:'Roblox',dpi:800,sensitivity:0.1};
  const percent = {yaw:0.1,scale:1,mode:'percent'};
  const direct = {yaw:0.1,scale:1,mode:'multiplier'};
  assert.ok(Math.abs(cm360(fortnite,percent) - cm360(roblox,direct)) < 1e-10);
  assert.ok(Math.abs(convertSensitivity(fortnite,roblox,percent,direct) - 0.1) < 1e-10);
  assert.ok(Math.abs(convertSensitivity(roblox,fortnite,direct,percent) - 10) < 1e-10);
});

test('missing or invalid calibration does not produce a result', () => {
  const profile = {game:'Roblox',dpi:800,sensitivity:1};
  assert.equal(cm360(profile),null);
  assert.equal(cm360(profile,{yaw:-1,scale:-1,mode:'multiplier'}),null);
});

test('CS2 to Valorant conversion preserves physical rotation', () => {
  const cs = {game:'CS2',dpi:800,sensitivity:1};
  const valorant = {game:'Valorant',dpi:1600,sensitivity:1};
  const converted = convertSensitivity(cs,valorant);
  assert.ok(Math.abs(cm360(cs)-cm360({...valorant,sensitivity:converted})) < 1e-10);
});

test('local game names use manual calibration unless a known yaw matches', () => {
  const game = { game: 'Custom game', dpi: 800, sensitivity: 2 };
  assert.equal(cm360(game), null);
  assert.ok(cm360(game, { yaw: 0.1, scale: 1, mode: 'multiplier' }) > 0);
  assert.equal(cm360({ ...game, game: ' cs2 ' }), cm360({ ...game, game: 'CS2' }));
});

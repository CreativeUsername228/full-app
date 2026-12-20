const { test } = require('node:test');
const assert = require('node:assert/strict');
const { buildSync } = require('esbuild');
const Module = require('node:module');
const path = require('node:path');

const result = buildSync({entryPoints:[path.join(__dirname,'../src/local-data.ts')],bundle:true,platform:'node',format:'cjs',write:false});
const compiled = new Module(path.join(__dirname,'history-bundle.cjs'), module);
compiled._compile(result.outputFiles[0].text, path.join(__dirname,'history-bundle.cjs'));
const { readLocal, saveSnapshot } = compiled.exports;

test('snapshots survive reload and are partitioned by user', () => {
  const data = new Map();
  global.localStorage = {getItem:key => data.get(key) ?? null, setItem:(key,value) => data.set(key,value)};
  saveSnapshot('user-a',{id:'profile',name:'Prima'});
  saveSnapshot('user-a',{id:'profile',name:'A doua'});
  assert.deepEqual(readLocal('user-a','versions',[]).map(v => v.profile.name),['A doua','Prima']);
  assert.deepEqual(readLocal('user-b','versions',[]),[]);
});

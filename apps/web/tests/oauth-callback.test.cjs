const { test } = require('node:test');
const assert = require('node:assert/strict');
const { buildSync } = require('esbuild');
const Module = require('node:module');
const path = require('node:path');

const file = path.join(__dirname, '../src/oauth-callback.ts');
const result = buildSync({entryPoints:[file],bundle:true,platform:'node',format:'cjs',write:false});
const compiled = new Module(path.join(__dirname,'oauth-callback-bundle.cjs'),module);
compiled._compile(result.outputFiles[0].text, path.join(__dirname,'oauth-callback-bundle.cjs'));
const { parseDesktopCallback } = compiled.exports;

test('accepts only the expected desktop callback with one authorization code', () => {
  assert.deepEqual(parseDesktopCallback('gearvault://auth/callback?code=example'),{type:'code',code:'example'});
  for (const value of ['https://auth/callback?code=x','gearvault://other/callback?code=x','gearvault://auth/other?code=x','not a url','gearvault://name@auth/callback?code=x']) {
    assert.equal(parseDesktopCallback(value).type,'ignore');
  }
});

test('rejects missing, duplicate and error callbacks without exposing details', () => {
  for (const value of ['gearvault://auth/callback','gearvault://auth/callback?code=a&code=b','gearvault://auth/callback?error=access_denied&code=a']) {
    assert.deepEqual(parseDesktopCallback(value),{type:'error'});
  }
});

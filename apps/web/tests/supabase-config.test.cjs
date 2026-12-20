const { test } = require('node:test');
const assert = require('node:assert/strict');
const { buildSync } = require('esbuild');
const Module = require('node:module');
const path = require('node:path');

function loadModule(source, define = {}) {
  const output = buildSync({entryPoints:[path.join(__dirname, source)],bundle:true,platform:'node',format:'cjs',write:false,define}).outputFiles[0].text;
  const filename = path.join(__dirname,'config-test-bundle.cjs');
  const compiled = new Module(filename,module);
  compiled.filename = filename;
  compiled.paths = module.paths;
  compiled._compile(output,filename);
  return compiled.exports;
}

const { resolveSupabaseConfig } = loadModule('../src/supabase-config.ts');
test('trims valid input and falls back to the publishable key', () => {
  assert.deepEqual(resolveSupabaseConfig({url:'  https://example.supabase.co  ',anonKey:'  ',publishableKey:'  sb_publishable_example  '}),{ok:true,url:'https://example.supabase.co',key:'sb_publishable_example'});
});
test('rejects missing, malformed or quoted URL without disclosing values', () => {
  for (const url of ['', 'undefined', 'null', 'not-a-url', 'ftp://example.com', '"https://example.com"', 'https://user:pass@example.com']) {
    const result = resolveSupabaseConfig({url,anonKey:'sb_publishable_example'});
    assert.equal(result.ok,false);
    assert.ok(!result.message.includes('user:pass'));
  }
});
test('rejects missing, quoted, secret or whitespace-containing keys', () => {
  for (const anonKey of ['', 'undefined', '"secret"', 'sb_secret_sample', 'with spaces', 'your-publishable-or-anon-key']) {
    const result = resolveSupabaseConfig({url:'https://example.supabase.co',anonKey});
    assert.equal(result.ok,false);
    if (anonKey) assert.ok(!result.message.includes(anonKey));
  }
});
test('invalid configuration never throws when importing the Supabase client', () => {
  const client = loadModule('../src/lib.ts',{'import.meta.env.VITE_SUPABASE_URL':'"not-a-url"','import.meta.env.VITE_SUPABASE_ANON_KEY':'"sb_publishable_example"','import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY':'undefined'});
  assert.equal(client.supabase,null);
  assert.match(client.configurationError,/VITE_SUPABASE_URL/);
});

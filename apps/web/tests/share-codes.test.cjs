const { test } = require('node:test');
const assert = require('node:assert/strict');
const { buildSync } = require('esbuild');
const Module = require('node:module');
const path = require('node:path');

const result = buildSync({entryPoints:[path.join(__dirname,'../src/share-codes.ts')],bundle:true,platform:'node',format:'cjs',write:false,define:{'import.meta.env.VITE_SUPABASE_URL':'undefined','import.meta.env.VITE_SUPABASE_ANON_KEY':'undefined','import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY':'undefined'}});
const filename = path.join(__dirname,'share-codes-bundle.cjs');
const compiled = new Module(filename,module); compiled.filename=filename; compiled.paths=module.paths; compiled._compile(result.outputFiles[0].text,filename);
const {generateShareCode,normalizeShareCode,isValidShareCode,remainingShareTime,SHARE_TTL_MS,shareError,parseSharedProfile} = compiled.exports;

test('codes normalize and exclude ambiguous symbols', () => {
  assert.equal(normalizeShareCode('  gcv-abcd-2345  '),'GCV-ABCD-2345');
  assert.equal(isValidShareCode('  gcv-abcd-2345  '),true);
  for (const value of ['GCV-ABCI-2345','GCV-ABCL-2345','GCV-ABCO-2345','GCV-ABCD-0123','GCV-ABC-2345']) assert.equal(isValidShareCode(value),false);
  const generated = generateShareCode(bytes => {bytes.set([255,0,1,2,3,4,5,6,7]);return bytes;});
  assert.equal(generated,'GCV-ABCD-EFGH');
});
test('remaining time respects the 24 hour boundary', () => {
  const start=Date.parse('2026-01-01T12:00:00Z');
  const end=new Date(start+SHARE_TTL_MS).toISOString();
  assert.equal(remainingShareTime(end,start),86400000);
  assert.equal(remainingShareTime(end,start+SHARE_TTL_MS-1),1);
  assert.equal(remainingShareTime(end,start+SHARE_TTL_MS),0);
  assert.equal(remainingShareTime('invalid',start),null);
});
test('expired and revoked codes have distinct messages', () => {
  assert.match(shareError('expired'),/expirat/);
  assert.match(shareError('revoked'),/revocat/);
  assert.match(shareError('limit_reached'),/limita/);
  assert.match(shareError('invalid'),/valid/);
  assert.match(shareError('rate_limited'),/încercări/);
});
test('preview rejects malformed snapshots', () => {
  assert.equal(parseSharedProfile({name:'test',dpi:-1}),null);
  const valid={name:'Test',game:'CS2',mouse_model:'',dpi:800,polling_rate:1000,sensitivity:1,ads_sensitivity:1,native_width:1920,native_height:1080,custom_width:1920,custom_height:1080,refresh_rate:144,scaling_mode:'native'};
  assert.deepEqual(parseSharedProfile({...valid,user_id:'other',id:'other'}),valid);
  assert.equal(parseSharedProfile({...valid,custom_width:1.5}),null);
});

// Local isolated integration check. Supply PGLITE_MODULE_PATH to an installed PGlite package.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

async function main() {
  if (!process.env.PGLITE_MODULE_PATH) throw new Error('Set PGLITE_MODULE_PATH to the local PGlite package directory.');
  const { PGlite } = require(process.env.PGLITE_MODULE_PATH);
  const db = new PGlite();
  try {
    await db.exec(`create role anon; create role authenticated; create schema auth; create table auth.users(id uuid primary key); create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true),'')::uuid $$; grant usage on schema auth to authenticated;`);
    await db.exec(fs.readFileSync(path.join(__dirname,'../schema.sql'),'utf8'));
    const migration = fs.readFileSync(path.join(__dirname,'../migrations/20261220142620_config_share_codes.sql'),'utf8');
    await db.exec(migration);
    await db.exec(migration);
    const owner='00000000-0000-4000-8000-000000000001', recipient='00000000-0000-4000-8000-000000000002', profile='00000000-0000-4000-8000-000000000003';
    await db.exec(`insert into auth.users(id) values ('${owner}'),('${recipient}'); insert into public.gear_profiles(id,user_id,name,game,mouse_model,dpi,polling_rate,sensitivity,ads_sensitivity,native_width,native_height,custom_width,custom_height,refresh_rate,scaling_mode) values ('${profile}','${owner}','Local test','CS2','',800,1000,1,1,1920,1080,1920,1080,144,'native');`);
    const asUser = async id => db.query("select set_config('request.jwt.claim.sub',$1,false)",[id]);
    const call = async (sql,params=[]) => (await db.query(sql,params)).rows[0].result;
    await asUser(owner);
    const share=await call('select public.create_config_share_code($1,$2,$3,$4) as result',[profile,'GCV-ABCD-2345',true,1]);
    assert.equal(Date.parse(share.expires_at) > Date.now(),true);
    await asUser(recipient);
    const preview=await call('select public.redeem_config_share_code($1) as result',[' gcv-abcd-2345 ']);
    assert.equal(preview.status,'ok');
    assert.equal(preview.payload.name,'Local test');
    assert.equal((await call('select public.redeem_config_share_code($1) as result',['GCV-ABCD-2345'])).status,'limit_reached');
    assert.equal((await call('select public.clone_config_share_code($1) as result',[preview.redemption_id])).status,'ok');
    assert.equal((await call('select public.clone_config_share_code($1) as result',[preview.redemption_id])).status,'invalid');
    await asUser(owner);
    const revoked=await call('select public.create_config_share_code($1,$2,$3,$4) as result',[profile,'GCV-ABCD-2346',true,null]);
    await call('select public.revoke_config_share_code($1) as result',[revoked.id]);
    const expired=await call('select public.create_config_share_code($1,$2,$3,$4) as result',[profile,'GCV-ABCD-2347',true,null]);
    await db.query("update public.config_share_codes set created_at=now()-interval '25 hours',expires_at=now()-interval '1 hour' where id=$1",[expired.id]);
    await asUser(recipient);
    assert.equal((await call('select public.redeem_config_share_code($1) as result',['GCV-ABCD-2346'])).status,'revoked');
    assert.equal((await call('select public.redeem_config_share_code($1) as result',['GCV-ABCD-2347'])).status,'expired');
    await db.exec('set role authenticated');
    assert.equal(Number((await db.query('select count(*) as count from public.config_share_codes')).rows[0].count),0);
    await db.exec('reset role');
    await assert.rejects(db.query("update public.config_share_codes set expires_at=created_at + interval '25 hours' where id=$1",[share.id]));
    console.log('PASS: idempotence, TTL, owner RLS, expiry, revoke, max uses and one-time clone.');
  } finally { await db.close(); }
}
main().catch(error => { console.error(error.message); process.exitCode=1; });

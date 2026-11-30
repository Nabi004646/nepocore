import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const member = '00000000-0000-4000-8000-000000000001';
const other = '00000000-0000-4000-8000-000000000002';
const admin = '00000000-0000-4000-8000-000000000003';
const campaign = '00000000-0000-4000-8000-000000000004';
const session = '00000000-0000-4000-8000-000000000005';
const nextSession = '00000000-0000-4000-8000-000000000006';
const requestKey = '00000000-0000-4000-8000-000000000007';
const secondKey = '00000000-0000-4000-8000-000000000008';

test('migration enforces eligibility, duplicate prevention, reservations, reversals, RLS and admin actions', async () => {
  const db = await PGlite.create();
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role bypassrls;
      create schema auth;
      create table auth.users(id uuid primary key, email_confirmed_at timestamptz, raw_user_meta_data jsonb);
      create function auth.uid() returns uuid language sql as $$ select current_setting('request.jwt.claim.sub',true)::uuid $$;
      grant usage on schema auth to authenticated,service_role;
    `);
    await db.exec(await readFile(new URL('../supabase/migrations/20261130130000_rewards.sql', import.meta.url), 'utf8'));
    await db.exec(`
      insert into auth.users values
        ('${member}',now(),'{"nepocore_rewards_signup":"v1"}'),
        ('${other}',now(),'{"nepocore_rewards_signup":"v1"}'),
        ('${admin}',now(),'{"nepocore_rewards_signup":"v1"}'),
        ('00000000-0000-4000-8000-000000000009',now(),'{}');
      insert into public.nepocore_user_roles values ('${admin}','admin');
      update public.nepocore_profiles set country='NP' where user_id='${member}';
      insert into public.nepocore_campaigns(id,provider,external_id,name,reward_cents,countries,terms_reference,active)
        values ('${campaign}','adscend','test','Test-only campaign',900,array['NP'],'test',true);
      insert into public.nepocore_ad_sessions(id,user_id,campaign_id,country,token_hash,expires_at) values
        ('${session}','${member}','${campaign}','NP','test-first',now()+interval '1 hour'),
        ('${nextSession}','${member}','${campaign}','NP','test-second',now()+interval '1 hour');
    `);
    const profiles = await db.query('select user_id from public.nepocore_profiles');
    assert.equal(profiles.rows.length, 3, 'Portfolio-only signup must not create a rewards wallet');
    const event = (kind: string, id: string, selected = session) => db.query('select public.nepocore_record_ad_event($1,$2,$3,$4,900) as accepted', ['adscend',id,selected,kind]);
    const summary = async () => (await db.query<{ value: Record<string, number> }>('select public.nepocore_wallet_summary($1) as value',[member])).rows[0].value;
    const withdraw = async (key: string) => (await db.query<{ id: string }>(
      'select public.nepocore_request_withdrawal($1,500,$2,$3,$4,$5,$6) as id',
      [member,'esewa','NP','test-only ciphertext','eSewa •••• 5678',key])).rows[0].id;
    const review = (actor: string, id: string, status: string, reference = '') => db.query('select public.nepocore_review_withdrawal($1,$2,$3,$4,$5)',[actor,id,status,reference,'test review']);
    await assert.rejects(event('pending','p1'), /paused/);
    await db.exec(`
      update public.nepocore_provider_configs set approval_reference='test',countries=array['NP'],formats=array['view'],enabled=true;
      update public.nepocore_settings set withdrawals_enabled=true,minimum_cents=500,countries=array['NP'];
      insert into public.nepocore_payout_options values('esewa','NP',true,'test approval');
    `);
    await db.exec('set role service_role');
    await assert.rejects(event('settled','s1'), /Unexpected event order/);
    assert.deepEqual((await event('pending','p1')).rows, [{ accepted: true }]);
    assert.deepEqual((await event('pending','p1')).rows, [{ accepted: false }]);
    assert.deepEqual((await event('pending','p1',nextSession)).rows, [{ accepted: false }]);
    assert.equal((await summary()).pending, 900);
    await assert.rejects(withdraw(requestKey), /Insufficient/);
    await event('settled','s1');
    const withdrawal = await withdraw(requestKey);
    assert.equal(await withdraw(requestKey), withdrawal);
    await assert.rejects(withdraw(secondKey), /already open/);
    assert.deepEqual(await summary(), { pending: 0, available: 400, reserved: 500, paid: 0, reversed: 0 });
    await assert.rejects(review(other, withdrawal, 'approved'), /Admin required/);
    await review(admin,withdrawal,'rejected');
    assert.equal((await summary()).available, 900);
    const paid = await withdraw(secondKey);
    await review(admin,paid,'approved');
    await review(admin,paid,'paid','external-test-payment');
    await review(admin,paid,'paid','external-test-payment');
    await event('reversed','r1');
    assert.deepEqual(await summary(), { pending: 0, available: -500, reserved: 0, paid: 500, reversed: 900 });
    await db.exec('reset role');
    await assert.rejects(db.exec("update public.nepocore_ledger_entries set cents=1"), /immutable/);
    await db.exec(`set role authenticated; set request.jwt.claim.sub='${other}';`);
    assert.equal((await db.query("select * from public.nepocore_ledger_entries")).rows.length, 0);
    await assert.rejects(db.query('select public.nepocore_wallet_summary($1)',[member]), /permission denied/);
    await assert.rejects(db.exec('update public.nepocore_profiles set status = \'active\''), /permission denied/);
    await db.exec('reset role; set role service_role;');
    assert.equal((await summary()).paid, 500);
  } finally {
    await db.close();
  }
});

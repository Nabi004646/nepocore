import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import app from '../src/index.tsx';
import { money, parseCents, parseDestination } from '../src/money.ts';
import { seal, unseal } from '../src/crypto.ts';

const env = { SITE_NAME: 'Nepocore', SITE_ORIGIN: 'https://nepocore.com' };

test('TimeWall test postbacks verify the sender and exact signed amounts', async () => {
  const base = env.SITE_ORIGIN + '/webhooks/timewall';
  const secret = 'local-test-key';
  const url = new URL(base + '?userid=test&txid=one&revenue=0.002&currency=1&type=withdraw&withdrawid=transfer');
  const signed = base + 'currency1revenue0.002txidonetypewithdrawuseridtestwithdrawidtransfer';
  url.searchParams.set('signature', createHmac('sha256', secret).update(signed).digest('hex'));
  const configured = { ...env, TIMEWALL_SECRET_KEY: secret };
  const request = (target: URL | string, ip = '18.156.132.55') =>
    new Request(target, { headers: { 'CF-Connecting-IP': ip } });
  assert.equal((await app.request(request(url), {}, env)).status, 503);
  assert.equal((await app.request(request(url, '192.0.2.1'), {}, configured)).status, 403);
  assert.equal((await app.request(request(url), {}, configured)).status, 200);
  assert.equal((await app.request(request(url + '&currency=2'), {}, configured)).status, 400);
  url.searchParams.set('currency', '2');
  assert.equal((await app.request(request(url), {}, configured)).status, 403);
});

test('USD amounts translate exactly into bounded integer cents', () => {
  assert.equal(parseCents('0.01'), 1);
  assert.equal(parseCents('150.1'), 15010);
  assert.equal(parseCents('21474836.47'), 2147483647);
  for (const input of ['21474836.48','0','-1','1.111','1e2','Infinity','1,000']) assert.equal(parseCents(input), null);
  assert.equal(money(-100), '-$1.00');
});

test('destination ciphertext is bound to the withdrawal identity', async () => {
  const key = btoa('k'.repeat(32));
  const details = { mobile: '9812345678' };
  const cipher = await seal(key, 'user:request', details);
  assert.equal(parseDestination('card', new FormData()), null);
  assert.deepEqual(await unseal(key, 'user:request', cipher), details);
  await assert.rejects(unseal(key, 'other:request', cipher));
});

test('public pages work while configuration is pending', async () => {
  const home = await app.request('/', {}, env);
  assert.equal(home.status, 200);
  assert.match(await home.text(), /Track your rewards/);
  assert.match(home.headers.get('Content-Security-Policy') ?? '', /frame-ancestors 'none'/);
  for (const path of ['/dashboard','/ads','/wallet','/withdraw','/transactions','/profile','/admin']) {
    const response = await app.request(path, {}, env);
    assert.equal(response.status, 303);
    assert.equal(response.headers.get('Location'), '/login');
  }
  assert.match(await (await app.request('/signup', {}, env)).text(), /Account access is paused/);
});

test('cross-origin mutations are rejected', async () => {
  const response = await app.request('https://nepocore.com/withdraw', { method: 'POST', headers: { origin: 'https://other.example' } }, env);
  assert.equal(response.status, 403);
});

test('unapproved webhook fails closed on malformed, provider-shaped and duplicate submissions', async () => {
  const headers = { 'content-type': 'application/json', 'x-signature': 'unverified' };
  for (const body of ['{', JSON.stringify({ id: 'event', cents: 500 }), JSON.stringify({ id: 'event', cents: 500 })]) {
    const response = await app.request('/webhooks/adscend', { method: 'POST', headers, body }, env);
    assert.equal(response.status, 503);
  }
  assert.equal((await app.request('/webhooks/unknown', { method: 'POST' }, env)).status, 404);
});

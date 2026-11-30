import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import type { Child } from 'hono/jsx';
import { handleWebhook, adscend } from './ads.ts';
import { auth, database, getMember, hasAdminAccess, optionalData, requireData } from './backend.ts';
import type { AppContext, AppEnv } from './backend.ts';
import { seal, unseal } from './crypto.ts';
import { isUuid, money, parseCents, parseDestination } from './money.ts';
import { Empty, Hero, Layout, policies, Records, Stats } from './views.tsx';

const app = new Hono<AppEnv>();
type Member = NonNullable<Awaited<ReturnType<typeof getMember>>>;
type Balances = { available: number; pending: number; paid: number; reserved: number; reversed: number };
const field = (form: FormData, name: string) => String(form.get(name) ?? '').trim();
const date = (value: string) => new Date(value).toISOString().slice(0, 10);
const label = (value: string) => value.replaceAll('_', ' ');

function page(c: AppContext, title: string, children: Child, member = false, available?: number) {
  return c.html(<Layout title={title} name={c.env?.SITE_NAME || 'Nepocore'} path={c.req.path} member={member} available={available}>{children}</Layout>);
}

async function wallet(m: Member): Promise<Balances> {
  return requireData(await m.db.rpc('nepocore_wallet_summary', { p_user: m.user.id }));
}

app.use('*', async (c, next) => {
  c.header('Cache-Control', 'no-store');
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('Referrer-Policy', 'strict-origin-when-cross-origin');
  c.header('X-Frame-Options', 'DENY');
  c.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  c.header('Content-Security-Policy', "default-src 'self'; script-src https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com; style-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
  if (c.req.method === 'POST' && !c.req.path.startsWith('/webhooks/')) {
    if (c.req.header('origin') !== new URL(c.req.url).origin) return c.text('Invalid origin', 403);
  }
  await next();
});

app.use('*', bodyLimit({ maxSize: 16384 }));
app.use('*', async (c, next) => {
  if (c.req.method === 'POST' || c.req.path === '/auth/confirm') {
    const limiter = c.req.path.startsWith('/webhooks/') ? c.env.WEBHOOK_LIMIT : c.env.AUTH_LIMIT;
    const ip = c.req.header('cf-connecting-ip') || 'local';
    if (limiter && !(await limiter.limit({ key: ip })).success) return c.text('Try again in a minute.', 429);
  }
  await next();
});

function accountAccessConfigured(env: AppContext['env']) {
  return Boolean(env.SUPABASE_URL && env.SUPABASE_PUBLISHABLE_KEY && env.SUPABASE_SECRET_KEY && env.TURNSTILE_SITE_KEY);
}

app.get('/', c => page(c, 'Watch ads and track rewards', <Hero accountOpen={googleConfigured(c) || accountAccessConfigured(c.env)}/>));
for (const [path, [title, copy]] of Object.entries(policies)) {
  app.get('/' + path, c => page(c, title, <><h1>{title}</h1><div class="card"><p>{copy}</p>
    {path === 'contact' && (c.env.CONTACT_EMAIL ? <a href={'mailto:' + c.env.CONTACT_EMAIL}>{c.env.CONTACT_EMAIL}</a> : <p>Support contact will be listed before launch.</p>)}
  </div></>));
}

function googleConfigured(c: AppContext) {
  return Boolean(c.env.SUPABASE_URL && c.env.SUPABASE_PUBLISHABLE_KEY);
}

app.get('/auth/google', async c => {
  const client = auth(c);
  if (!client || !googleConfigured(c)) return authForm(c, false, 'Google sign-in is currently unavailable.');
  const { data, error } = await client.auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo: c.env.SITE_ORIGIN + '/auth/google/callback', skipBrowserRedirect: true }
  });
  if (error || !data.url) return authForm(c, false, 'Google sign-in could not start.');
  return c.redirect(data.url, 303);
});

app.get('/auth/google/callback', async c => {
  c.header('Referrer-Policy', 'no-referrer');
  const client = auth(c);
  const code = c.req.query('code');
  if (!client || !code || !googleConfigured(c)) return authForm(c, false, 'Google sign-in was not completed.');
  const { data, error } = await client.auth.exchangeCodeForSession(code);
  if (error || !data.user?.email_confirmed_at || data.user.app_metadata.provider !== 'google' && !data.user.identities?.some(identity => identity.provider === 'google')) {
    await client.auth.signOut({ scope: 'local' });
    return authForm(c, false, 'Google sign-in could not be verified.');
  }
  return c.redirect('/dashboard', 303);
});

async function authForm(c: AppContext, signup: boolean, message?: string) {
  const title = signup ? 'Create your account' : 'Log in';
  const enabled = accountAccessConfigured(c.env);
  let googleReady = false;
  if (googleConfigured(c)) {
    try {
      const settings = await fetch(c.env.SUPABASE_URL + '/auth/v1/settings', {
        headers: { apikey: c.env.SUPABASE_PUBLISHABLE_KEY! }, signal: AbortSignal.timeout(4000)
      });
      if (settings.ok) googleReady = (await settings.json<{ external?: { google?: boolean } }>()).external?.google === true;
    } catch { /* Other sign-in methods can still be shown. */ }
  }
  return page(c, title, <><h1>{title}</h1>
    {message && <p class="notice" role="status">{message}</p>}
    <p>{googleReady ? <a class="button" href="/auth/google">Continue with Google</a> : <button disabled>Google sign-in unavailable</button>}</p>
    {enabled ? <form method="post" class="stack card" action={signup ? '/signup' : '/login'}>
      <label>Email<input type="email" name="email" required maxlength={254} autocomplete="email"/></label>
      <label>Password<input type="password" name="password" required minlength={signup ? 12 : undefined} maxlength={72} autocomplete={signup ? 'new-password' : 'current-password'}/></label>
      <div class="cf-turnstile" data-sitekey={c.env.TURNSTILE_SITE_KEY}></div>
      <script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>
      <button>{title}</button></form>
      : googleReady ? <p>After sign-in, you can open your dashboard.</p> : <Empty title="Account access is paused" detail="Registration and sign-in open once account verification is configured."/>}</>);
}

for (const signup of [false, true]) {
  const route = signup ? '/signup' : '/login';
  app.get(route, c => authForm(c, signup));
  app.post(route, async c => {
    const client = auth(c);
    if (!client || !c.env.TURNSTILE_SITE_KEY || !c.env.SUPABASE_SECRET_KEY) return c.text('Authentication unavailable', 503);
    const form = await c.req.formData();
    const email = field(form, 'email');
    const password = String(form.get('password') ?? '');
    const captchaToken = field(form, 'cf-turnstile-response');
    if (!email || email.length > 254 || !password || new TextEncoder().encode(password).length > 72
      || (signup && password.length < 12) || !captchaToken) return authForm(c, signup, 'Check the form and try again.');
    if (signup) {
      const { error } = await client.auth.signUp({ email, password, options: { data: { nepocore_rewards_signup: 'v1' }, captchaToken, emailRedirectTo: c.env.SITE_ORIGIN + '/auth/confirm' } });
      return authForm(c, signup, error ? 'Registration could not be completed. Check the form and try again.' : 'Check your email for a confirmation link.');
    }
    const { error } = await client.auth.signInWithPassword({ email, password, options: { captchaToken } });
    if (error) return authForm(c, signup, 'Sign-in failed. Check your details and verify your email.');
    const { data: { user } } = await client.auth.getUser();
    const profile = user && optionalData(await database(c.env).from('nepocore_profiles').select('user_id').eq('user_id', user.id).maybeSingle());
    if (!profile) {
      await client.auth.signOut({ scope: 'local' });
      return authForm(c, signup, 'Sign-in failed. Check your details and verify your email.');
    }
    return c.redirect('/dashboard', 303);
  });
}

app.get('/auth/confirm', async c => {
  const code = c.req.query('code') ?? '';
  if (isUuid(code)) {
    const client = auth(c);
    const result = await client?.auth.exchangeCodeForSession(code);
    return c.redirect(result && !result.error ? '/dashboard' : '/login', 303);
  }
  const token = c.req.query('token_hash') ?? '';
  if (!/^[a-f0-9]{32,128}$/i.test(token)) return c.redirect('/login', 303);
  c.header('Referrer-Policy', 'no-referrer');
  return page(c, 'Verify email', <><h1>Verify your email</h1><form method="post" action="/auth/confirm" class="stack card">
    <input type="hidden" name="token_hash" value={token}/><button>Confirm email</button></form></>);
});
app.post('/auth/confirm', async c => {
  const client = auth(c);
  const token_hash = field(await c.req.formData(), 'token_hash');
  if (!client || !/^[a-f0-9]{32,128}$/i.test(token_hash)) return c.redirect('/login', 303);
  const { error } = await client.auth.verifyOtp({ token_hash, type: 'email' });
  return error ? authForm(c, false, 'This verification link has expired or was already used.') : c.redirect('/dashboard', 303);
});
app.post('/logout', async c => {
  await auth(c)?.auth.signOut({ scope: 'local' });
  return c.redirect('/', 303);
});

function memberRoute(handler: (c: AppContext, m: Member) => Response | Promise<Response>) {
  return async (c: AppContext) => {
    if (!c.env.SUPABASE_SECRET_KEY) {
      const session = auth(c);
      const user = (await session?.auth.getUser())?.data.user;
      if (!session || !user?.email_confirmed_at) return c.redirect('/login', 303);
      const path = c.req.path;
      if (path.startsWith('/admin')) return c.text('Admin access is awaiting server configuration.', 503);
      const profile = optionalData(await session.from('nepocore_profiles').select('display_name,status').eq('user_id', user.id).maybeSingle());
      if (profile && profile.status !== 'active') return page(c, 'Account restricted', <><h1>Account restricted</h1><a href="/contact">Contact support</a></>, true);
      if (c.req.method !== 'GET') return c.text('This action is currently unavailable.', 503);
      if (path === '/dashboard') return page(c, 'Dashboard', <><h1>Dashboard</h1><p>Welcome{profile?.display_name ? ' back, ' + profile.display_name : ''}. Open Watch ads to check campaign availability.</p><div class="page-actions"><a class="button" href="/ads">Watch ads</a><a href="/wallet">View wallet</a></div></>, true);
      if (path === '/ads') return page(c, 'Watch ads', <><h1>Watch ads</h1><Empty title="Ads will come" detail="Check back here for campaigns available in your country."/></>, true);
      if (path === '/profile') return page(c, 'Profile', <><h1>Profile</h1><p>{user.email}</p><form method="post" action="/logout"><button>Sign out</button></form></>, true);
      if (path === '/withdraw') return page(c, 'Withdraw', <><h1>Withdraw</h1><Empty title="Withdrawals unavailable" detail="Payout options will appear here when available."/></>, true);
      if (path === '/wallet' || path === '/transactions') {
        const rows = requireData(await session.from('nepocore_ledger_entries').select('created_at,kind,bucket,cents').eq('user_id', user.id).order('id', {ascending:false}).limit(50));
        const title = path === '/wallet' ? 'Wallet' : 'Transactions';
        return page(c, title, <><h1>{title}</h1><h2>Recent activity</h2><Records fields={['Date','Activity','Status','USD']} rows={rows.map(row => [date(row.created_at),label(row.kind),row.bucket,money(row.cents)])}/></>, true);
      }
      return c.notFound();
    }
    const m = await getMember(c);
    if (!m) return c.redirect('/login', 303);
    if (m.profile.status !== 'active') return page(c, 'Account restricted', <><h1>Account restricted</h1><p>Contact support for help with this account.</p><form method="post" action="/logout"><button>Sign out</button></form></>, true);
    return handler(c, m);
  };
}

app.get('/dashboard', memberRoute(async (c, m) => {
  const midnight = new Date().toISOString().slice(0, 10);
  const [balance, sessions] = await Promise.all([
    wallet(m), m.db.from('nepocore_ad_sessions').select('id', { count: 'exact', head: true }).eq('user_id', m.user.id).eq('status', 'complete').gte('ended_at', midnight)
  ]);
  if (sessions.error) throw sessions.error;
  return page(c, 'Dashboard', <><p class="eyebrow">YOUR ACCOUNT</p><h1>Dashboard</h1><Stats items={[
    ['Available USD', money(balance.available)], ['Pending USD', money(balance.pending)], ['Verified today (UTC)', String(sessions.count ?? 0)]
  ]}/><div class="page-actions"><a class="button" href="/ads">Watch ads</a><a href="/wallet">View wallet</a></div></>, true, balance.available);
}));

app.get('/ads', memberRoute(async (c, m) => {
  const balance = await wallet(m);
  if (m.profile.country) await adscend.listEligibleAds(m.user.id, m.profile.country);
  return page(c, 'Watch ads', <><h1>Watch ads</h1><Empty title="Ads will come" detail="Check back here for campaigns available in your country."/></>, true, balance.available);
}));
app.get('/ads/:session', memberRoute(async (c, m) => {
  const id = c.req.param('session') || '';
  if (!isUuid(id)) return c.notFound();
  const session = optionalData(await m.db.from('nepocore_ad_sessions').select('status,expires_at').eq('id', id).eq('user_id', m.user.id).maybeSingle());
  if (!session) return c.notFound();
  return page(c, 'Ad session', <><h1>Ad session</h1><Empty title={session.status === 'complete' ? 'View verified' : 'Campaign unavailable'} detail="Open Watch Ads to review eligible campaigns."/><a href="/ads">Back to ads</a></>, true);
}));
app.post('/webhooks/:provider', c => handleWebhook(c.req.raw, c.req.param('provider')));

async function ledger(m: Member, before?: number) {
  let query = m.db.from('nepocore_ledger_entries').select('id,created_at,kind,bucket,cents').eq('user_id', m.user.id).order('id', { ascending: false }).limit(51);
  if (before) query = query.lt('id', before);
  return requireData(await query);
}
function entryRecords(rows: Awaited<ReturnType<typeof ledger>>) {
  return <Records fields={['Date','Activity','Balance','USD']} rows={rows.map(row => [date(row.created_at), label(row.kind), row.bucket, money(row.cents)])}/>;
}

app.get('/wallet', memberRoute(async (c, m) => {
  const [balance, entries] = await Promise.all([wallet(m), ledger(m)]);
  return page(c, 'Wallet', <><h1>Wallet</h1><Stats items={[
    ['Available', money(balance.available)], ['Pending', money(balance.pending)], ['Reserved', money(balance.reserved)],
    ['Lifetime paid', money(balance.paid)], ['Reversed', money(balance.reversed)]
  ]}/><div class="page-actions"><a class="button" href="/withdraw">Withdrawal options</a><a href="/transactions">Transaction history</a></div>
    <div class="section-heading"><h2>Recent wallet activity</h2><a class="tile-link" href="/transactions">View history <span aria-hidden="true">↗</span></a></div>{entryRecords(entries.slice(0, 5))}</>, true, balance.available);
}));

app.get('/transactions', memberRoute(async (c, m) => {
  const before = Number(c.req.query('before'));
  const [entries, requests] = await Promise.all([ledger(m, Number.isSafeInteger(before) && before > 0 ? before : undefined),
    m.db.from('nepocore_withdrawals').select('created_at,cents,status').eq('user_id', m.user.id).order('created_at', { ascending: false }).limit(50)
  ]);
  return page(c, 'Transactions', <><h1>Transactions</h1><h2>Wallet ledger</h2>{entryRecords(entries.slice(0, 50))}
    {entries.length > 50 && <p><a href={'/transactions?before=' + entries[49].id}>Older wallet entries</a></p>}
    <h2>Recent withdrawal requests</h2><Records fields={['Date','Amount','Status']} rows={requireData(requests).map(row => [date(row.created_at), money(row.cents), row.status])}/></>, true);
}));

app.get('/profile', memberRoute(async (c, m) => {
  const role = optionalData(await m.db.from('nepocore_user_roles').select('role').eq('user_id', m.user.id).maybeSingle());
  return page(c, 'Profile', <><h1>Profile</h1><div class="profile-collage">
    <section class="card profile-edit"><h2>Account details</h2><p class="profile-email">{m.user.email}</p>
      <form class="stack" method="post" action="/profile"><label>Display name<input name="display_name" maxlength={80} value={m.profile.display_name}/></label><button>Save profile</button></form>
    </section>
    <section class="card profile-status"><h2>Verification</h2><dl><div><dt>Email</dt><dd class="status-verified">Verified</dd></div><div><dt>Country</dt><dd>{m.profile.country ?? 'Unconfirmed'}</dd></div></dl></section>
  </div><div class="card account-actions">{role && <a class="tile-link" href="/admin">Open admin <span aria-hidden="true">↗</span></a>}
    <form method="post" action="/logout"><button class="button-secondary">Sign out</button></form>
  </div></>, true);
}));
app.post('/profile', memberRoute(async (c, m) => {
  const display_name = field(await c.req.formData(), 'display_name');
  if (display_name.length > 80) return c.text('Display name is too long.', 400);
  optionalData(await m.db.from('nepocore_profiles').update({ display_name }).eq('user_id', m.user.id));
  return c.redirect('/profile', 303);
}));

app.get('/withdraw', memberRoute(async (c, m) => {
  if (!c.env.SUPABASE_SECRET_KEY || !c.env.DESTINATION_KEY) {
    return page(c, 'Withdraw', <><h1>Withdraw</h1><Empty title="Withdrawals unavailable" detail="Payout options will appear here when available."/></>, true);
  }
  const [balance, settings, methods] = await Promise.all([wallet(m),
    m.db.from('nepocore_settings').select('withdrawals_enabled,minimum_cents,maintenance,countries').single(),
    m.db.from('nepocore_payout_options').select('method').eq('country', m.profile.country ?? '--').eq('enabled', true)]);
  const config = requireData(settings);
  const options = requireData(methods);
  const enabled = c.env.DESTINATION_KEY && config.withdrawals_enabled && config.minimum_cents && !config.maintenance
    && config.countries.includes(m.profile.country) && options.length;
  return page(c, 'Withdraw', <><div class="section-heading"><h1>Withdraw</h1><span class="balance">Available {money(balance.available)}</span></div>
    {enabled ? <div class="payout-grid">{options.map(({method}) => <form class="card stack" method="post" action="/withdraw">
      <h2>{method === 'esewa' ? 'eSewa' : 'Bank transfer'}</h2><input type="hidden" name="method" value={method}/>
      <input type="hidden" name="key" value={crypto.randomUUID()}/>
      <label>Amount in USD · minimum {money(config.minimum_cents)}<input name="amount" inputmode="decimal" required maxlength={11}/></label>
      {method === 'esewa' ? <label>eSewa mobile number<input name="mobile" inputmode="numeric" required maxlength={10}/></label> : <>
        <label>Beneficiary name<input name="beneficiary" required maxlength={80}/></label>
        <label>Bank name<input name="bank" required maxlength={80}/></label>
        <label>Bank account or IBAN<input name="account" required maxlength={42}/></label>
        <label>Routing details, if required<input name="routing" maxlength={40}/></label></>}
      <button>Request withdrawal</button>
    </form>)}</div> : <Empty title="Withdrawals unavailable" detail="Payout options will appear once they are supported in your country."/>}</>, true, balance.available);
}));
app.post('/withdraw', memberRoute(async (c, m) => {
  const form = await c.req.formData();
  const method = field(form, 'method');
  const amount = parseCents(field(form, 'amount'));
  const key = field(form, 'key');
  const destination = parseDestination(method, form);
  if (!c.env.DESTINATION_KEY || !m.profile.country) return c.text('Withdrawals unavailable.', 503);
  if (!amount || !isUuid(key) || !destination) return c.text('Check withdrawal details.', 400);
  const { error } = await m.db.rpc('nepocore_request_withdrawal', {
    p_user: m.user.id, p_cents: amount, p_method: method, p_country: m.profile.country, p_key: key,
    p_cipher: await seal(c.env.DESTINATION_KEY, m.user.id + ':' + key, destination.fields), p_mask: destination.mask
  });
  if (error) return page(c, 'Withdrawal unavailable', <><h1>Request could not be submitted</h1><p>Check available funds, payout eligibility and any open withdrawal.</p><a href="/withdraw">Back to withdrawals</a></>, true);
  return c.redirect('/transactions', 303);
}));

const adminPages = ['providers', 'campaigns', 'users', 'withdrawals', 'ledger', 'settings'];
const adminNav = (path: string) => <nav aria-label="Admin" class="admin-nav"><a href="/admin" aria-current={path === '/admin' ? 'page' : undefined}>Overview</a>{adminPages.map(name => <a href={'/admin/' + name} aria-current={path === '/admin/' + name ? 'page' : undefined}>{name[0].toUpperCase() + name.slice(1)}</a>)}</nav>;

function adminRoute(handler: (c: AppContext, m: Member) => Response | Promise<Response>) {
  return memberRoute(async (c, m) => {
    if (!(await hasAdminAccess(m))) {
      const admin = optionalData(await m.db.from('nepocore_user_roles').select('role').eq('user_id', m.user.id).maybeSingle());
      return admin ? c.redirect('/admin/mfa', 303) : c.text('Forbidden', 403);
    }
    return handler(c, m);
  });
}

const mfaRoute = (handler: (c: AppContext, m: Member) => Promise<Response>) => memberRoute(async (c, m) => {
  const role = optionalData(await m.db.from('nepocore_user_roles').select('role').eq('user_id', m.user.id).maybeSingle());
  return role ? handler(c, m) : c.text('Forbidden', 403);
});
function mfaForm(c: AppContext, id?: string, qr?: string, secret?: string, message?: string) {
  const safeQr = qr?.startsWith('data:image/svg+xml;utf-8,') ? qr : undefined;
  return page(c, 'Admin verification', <><h1>Admin verification</h1>{message && <p class="notice">{message}</p>}
    {id ? <form method="post" action="/admin/mfa/verify" class="stack card">
      {safeQr && <img src={safeQr} alt="Authenticator setup QR code" width="240" height="240"/>}
      {secret && <p>Authenticator setup key <code>{secret}</code></p>}
      <input type="hidden" name="factor" value={id}/><label>Authenticator code<input name="code" required pattern="[0-9]{6}" inputmode="numeric" autocomplete="one-time-code"/></label><button>Verify</button>
    </form> : <form method="post" action="/admin/mfa/enroll"><button>Set up an authenticator</button></form>}</>, true);
}
app.get('/admin/mfa', mfaRoute(async (c, m) => {
  const factors = requireData(await m.session.auth.mfa.listFactors());
  return mfaForm(c, factors.totp[0]?.id);
}));
app.post('/admin/mfa/enroll', mfaRoute(async (c, m) => {
  const factors = requireData(await m.session.auth.mfa.listFactors());
  if (factors.totp.length) return c.redirect('/admin/mfa', 303);
  for (const factor of factors.all.filter(factor => factor.factor_type === 'totp' && factor.status === 'unverified')) {
    requireData(await m.session.auth.mfa.unenroll({ factorId: factor.id }));
  }
  const factor = requireData(await m.session.auth.mfa.enroll({ factorType: 'totp', issuer: c.env.SITE_NAME }));
  return mfaForm(c, factor.id, factor.totp.qr_code, factor.totp.secret);
}));
app.post('/admin/mfa/verify', mfaRoute(async (c, m) => {
  const form = await c.req.formData();
  const factorId = field(form, 'factor');
  const code = field(form, 'code');
  if (!isUuid(factorId) || !/^\d{6}$/.test(code)) return c.text('Invalid factor or code.', 400);
  const { error } = await m.session.auth.mfa.challengeAndVerify({ factorId, code });
  return error ? mfaForm(c, factorId, undefined, undefined, 'Verification failed. Try the current code.') : c.redirect('/admin', 303);
}));

function adminPage(c: AppContext, title: string, content: Child) {
  return page(c, title, <><h1>{title}</h1>{adminNav(c.req.path)}{content}</>, true);
}
app.get('/admin', adminRoute(async (c, m) => {
  const [users, withdrawals, campaigns] = await Promise.all([
    m.db.from('nepocore_profiles').select('user_id', { head: true, count: 'exact' }),
    m.db.from('nepocore_withdrawals').select('id', { head: true, count: 'exact' }).in('status', ['pending','approved']),
    m.db.from('nepocore_campaigns').select('id', { head: true, count: 'exact' }).eq('active', true)
  ]);
  if (users.error || withdrawals.error || campaigns.error) throw new Error('Admin counts unavailable');
  return adminPage(c, 'Admin overview', <Stats items={[['Users', String(users.count)], ['Open withdrawals', String(withdrawals.count)], ['Active campaigns', String(campaigns.count)]]}/>);
}));
app.get('/admin/providers', adminRoute(async (c, m) => {
  const rows = requireData(await m.db.from('nepocore_provider_configs').select('key,name,approval_reference,countries,formats,enabled').order('name'));
  return adminPage(c, 'Providers', <Records fields={['Provider','Status','Approval','Countries','Formats','Action']} rows={rows.map(row => [
    row.name, row.enabled ? 'Enabled in database' : 'Paused', row.approval_reference ?? 'Pending', row.countries.join(', ') || '—', row.formats.join(', ') || '—',
    row.enabled ? <form method="post" action="/admin/providers/pause"><input type="hidden" name="provider" value={row.key}/><button>Pause</button></form> : 'Adapter disabled'
  ])}/>);
}));
app.post('/admin/providers/pause', adminRoute(async (c, m) => {
  const provider = field(await c.req.formData(), 'provider');
  if (!/^[a-z0-9_-]{1,40}$/.test(provider)) return c.text('Invalid provider.', 400);
  optionalData(await m.db.rpc('nepocore_admin_change', { p_actor: m.user.id, p_action: 'pause_provider', p_target: provider, p_value: '' }));
  return c.redirect('/admin/providers', 303);
}));
app.get('/admin/campaigns', adminRoute(async (c, m) => {
  const rows = requireData(await m.db.from('nepocore_campaigns').select('name,provider,format,reward_cents,active').limit(100));
  return adminPage(c, 'Campaigns', <><p>Campaign creation opens after a provider and its video inventory are approved.</p><Records fields={['Campaign','Provider','Format','Reward','Status']} rows={rows.map(row => [row.name, row.provider, row.format, money(row.reward_cents), row.active ? 'Active' : 'Paused'])}/></>);
}));
app.get('/admin/users', adminRoute(async (c, m) => {
  const q = (c.req.query('q') ?? '').trim().slice(0, 80);
  const status = c.req.query('status') || '';
  const pageNumber = Math.min(100000, Math.max(1, Number.parseInt(c.req.query('page') || '1', 10) || 1));
  const pageSize = 25;
  const pageLink = (n: number) => '/admin/users?' + new URLSearchParams({ q, status, page: String(n) }).toString();
  let profiles = m.db.from('nepocore_profiles').select('user_id,display_name,country,status').order('created_at', { ascending: false }).order('user_id').range((pageNumber - 1) * pageSize, pageNumber * pageSize);
  if (status === 'active' || status === 'suspended') profiles = profiles.eq('status', status);
  if (q) profiles = isUuid(q) ? profiles.eq('user_id', q) : profiles.ilike('display_name', '%' + q.replace(/[\\%_*]/g, '') + '%');
  const [users, flags] = await Promise.all([profiles, m.db.from('nepocore_fraud_flags').select('id,user_id,reason,severity').is('reviewed_at', null).limit(50)]);
  return adminPage(c, 'Users', <><form class="stack card" method="get"><label>Search by display name or user ID<input name="q" value={q}/></label><label>Account status<select name="status"><option value="">All accounts</option><option value="active" selected={status === 'active'}>Active</option><option value="suspended" selected={status === 'suspended'}>Suspended</option></select></label><button>Find users</button><a href="/admin/users">Clear filters</a></form>
    <Records fields={['ID','Name','Country','Status','Action','Country verification']} rows={requireData(users).slice(0, pageSize).map(row => [
      row.user_id,row.display_name,row.country ?? '—',row.status,<form method="post" action="/admin/users/status"><input type="hidden" name="id" value={row.user_id}/><input type="hidden" name="status" value={row.status === 'active' ? 'suspended' : 'active'}/><button>{row.status === 'active' ? 'Suspend' : 'Restore'}</button></form>,<form class="stack" method="post" action="/admin/users/country"><input type="hidden" name="id" value={row.user_id}/><label>Verified country<input name="country" pattern="[A-Z]{2}" maxlength={2} required/></label><button>Save country</button></form>
     ])}/><nav class="page-actions" aria-label="User list pages">{pageNumber > 1 && <a href={pageLink(pageNumber - 1)}>Previous</a>}<span>Page {pageNumber}</span>{requireData(users).length > pageSize && <a href={pageLink(pageNumber + 1)}>Next</a>}</nav><h2>Open fraud flags</h2><Records fields={['User','Reason','Severity','Review']} rows={requireData(flags).map(row => [
      row.user_id,row.reason,row.severity,<form method="post" action="/admin/users/flag"><input type="hidden" name="id" value={row.id}/><button>Mark reviewed</button></form>
    ])}/></>);
}));
for (const [route, action] of [['status','user_status'], ['flag','review_flag']]) {
  app.post('/admin/users/' + route, adminRoute(async (c, m) => {
    const form = await c.req.formData();
    const target = field(form, 'id');
    if (!isUuid(target)) return c.text('Invalid ID.', 400);
    optionalData(await m.db.rpc('nepocore_admin_change', { p_actor: m.user.id, p_action: action, p_target: target, p_value: field(form, 'status') }));
    return c.redirect('/admin/users', 303);
  }));
}

app.post('/admin/users/country', adminRoute(async (c, m) => {
  const form = await c.req.formData();
  const target = field(form, 'id');
  const country = field(form, 'country');
  if (!isUuid(target) || !/^[A-Z]{2}$/.test(country)) return c.text('Invalid user or country.', 400);
  optionalData(await m.db.rpc('nepocore_admin_change', { p_actor: m.user.id, p_action: 'set_country', p_target: target, p_value: country }));
  return c.redirect('/admin/users', 303);
}));

app.get('/admin/withdrawals', adminRoute(async (c, m) => {
  const rows = requireData(await m.db.from('nepocore_withdrawals').select('id,user_id,cents,status,created_at,method_id').order('created_at', { ascending: false }).limit(100));
  const methods = rows.length ? requireData(await m.db.from('nepocore_withdrawal_methods').select('id,masked_label').in('id', rows.map(row => row.method_id))) : [];
  const masks = new Map(methods.map(row => [row.id, row.masked_label]));
  return adminPage(c, 'Withdrawals', <Records fields={['Requested','User','Amount','Destination','Status','Review']} rows={rows.map(row => [
    date(row.created_at), row.user_id, money(row.cents), masks.get(row.method_id) ?? '—', row.status,
    ['pending','approved'].includes(row.status) ? <div class="admin-form">
      {row.status === 'approved' && <form method="post" action="/admin/withdrawals/destination"><input type="hidden" name="id" value={row.id}/><button>Show payout details</button></form>}
      <form class="stack" method="post" action="/admin/withdrawals/review"><input type="hidden" name="id" value={row.id}/>
        <label>Private note<input name="note" maxlength={500}/></label>
        {row.status === 'approved' && <label>External payment reference<input name="reference" maxlength={100}/></label>}
        <button name="status" value={row.status === 'pending' ? 'approved' : 'paid'}>{row.status === 'pending' ? 'Approve' : 'Record payment'}</button>
        <button name="status" value="rejected">Reject</button>
      </form></div> : 'Closed'
  ])}/>);
}));
app.post('/admin/withdrawals/review', adminRoute(async (c, m) => {
  const form = await c.req.formData();
  const id = field(form, 'id');
  const status = field(form, 'status');
  const reference = field(form, 'reference');
  const note = field(form, 'note');
  if (!isUuid(id) || !['approved','rejected','paid'].includes(status) || (status === 'paid' && !reference)
    || reference.length > 100 || note.length > 500) return c.text('Check the review details.', 400);
  const { error } = await m.db.rpc('nepocore_review_withdrawal', { p_actor: m.user.id, p_id: id, p_status: status, p_reference: reference, p_note: note });
  if (error) return c.text('The withdrawal review could not be recorded. Refresh the queue and check its status.', 409);
  return c.redirect('/admin/withdrawals', 303);
}));
app.post('/admin/withdrawals/destination', adminRoute(async (c, m) => {
  const id = field(await c.req.formData(), 'id');
  if (!isUuid(id) || !c.env.DESTINATION_KEY) return c.text('Destination unavailable.', 404);
  const row = optionalData(await m.db.rpc('nepocore_reveal_destination', { p_actor: m.user.id, p_id: id }));
  if (!row?.cipher) return c.text('Destination unavailable.', 404);
  const details = await unseal(c.env.DESTINATION_KEY, row.user_id + ':' + row.request_key, row.cipher);
  return adminPage(c, 'Payout details', <><p>Withdrawal {id}</p><dl class="card details">{Object.entries(details).map(([key, value]) => <><dt>{key}</dt><dd>{value}</dd></>)}</dl><a href="/admin/withdrawals">Back to withdrawals</a></>);
}));
app.get('/admin/ledger', adminRoute(async (c, m) => {
  const user = (c.req.query('user') ?? '').trim();
  let query = m.db.from('nepocore_ledger_entries').select('id,user_id,created_at,kind,bucket,cents').order('id', { ascending: false }).limit(100);
  if (isUuid(user)) query = query.eq('user_id', user);
  const rows = requireData(await query);
  const audit = requireData(await m.db.from('nepocore_admin_audit_logs').select('actor,action,target,created_at').order('id', { ascending: false }).limit(30));
  return adminPage(c, 'Ledger', <><form class="stack card" method="get"><label>Filter by user ID<input name="user" value={user} maxlength={36}/></label><button>Filter</button></form>
    <Records fields={['ID','User','Date','Activity','Balance','USD']} rows={rows.map(row => [row.id,row.user_id,date(row.created_at),label(row.kind),row.bucket,money(row.cents)])}/>
    <h2>Recent audit log</h2><Records fields={['Date','Actor','Action','Target']} rows={audit.map(row => [date(row.created_at),row.actor,label(row.action),row.target])}/></>);
}));
app.get('/admin/settings', adminRoute(async (c, m) => {
  const settings = requireData(await m.db.from('nepocore_settings').select('withdrawals_enabled,minimum_cents,countries,maintenance').single());
  return adminPage(c, 'Settings', <><Stats items={[
    ['Withdrawals', settings.withdrawals_enabled ? 'Enabled' : 'Disabled'], ['Minimum withdrawal', settings.minimum_cents ? money(settings.minimum_cents) : 'Not set'],
    ['Payout countries', settings.countries.join(', ') || 'None'], ['Currency', 'USD']
  ]}/><form method="post" class="card stack"><label>Maintenance<select name="maintenance"><option value="off" selected={!settings.maintenance}>Off</option><option value="on" selected={settings.maintenance}>On</option></select></label>
    <label>Minimum withdrawal in USD<input name="minimum" inputmode="decimal" value={settings.minimum_cents ? (settings.minimum_cents / 100).toFixed(2) : ''}/></label><button>Save settings</button></form></>);
}));
app.post('/admin/settings', adminRoute(async (c, m) => {
  const form = await c.req.formData();
  const maintenance = field(form, 'maintenance');
  const minimum = field(form, 'minimum');
  const cents = minimum ? parseCents(minimum) : null;
  if (!['on','off'].includes(maintenance) || (minimum && !cents)) return c.text('Check settings.', 400);
  optionalData(await m.db.rpc('nepocore_admin_change', { p_actor: m.user.id, p_action: 'settings', p_target: maintenance, p_value: cents === null ? '' : String(cents) }));
  return c.redirect('/admin/settings', 303);
}));

app.notFound(c => {
  c.status(404);
  return page(c, 'Page not found', <><h1>Page not found</h1><a href="/">Back to Nepocore</a></>);
});
app.onError((error, c) => {
  console.error(JSON.stringify({ event: 'request_failed', method: c.req.method, name: error.name || 'Error' }));
  c.status(503);
  return page(c, 'Temporarily unavailable', <><h1>Temporarily unavailable</h1><p>Try again in a moment.</p><a href="/">Back to Nepocore</a></>);
});

export default app;

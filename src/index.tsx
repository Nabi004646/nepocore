import { ContactPage, contactDelivery, sendSupportMessage } from './contact.tsx';
import { WalletTimeline, WithdrawalTracker } from './activity.tsx';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { campaignImageBase64, campaignImagePath } from './campaign-image.ts';
import { WithdrawalOptions, payoutDestination } from './withdrawal.tsx';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import type { Child } from 'hono/jsx';
import { handleWebhook, adscend } from './ads.ts';
import { timeWallTestPostback } from './timewall.ts';
import { auth, database, getMember, hasAdminAccess, optionalData, requireData } from './backend.ts';
import type { AppContext, AppEnv } from './backend.ts';
import { seal, unseal } from './crypto.ts';
import { isUuid, money, parseCents, parsePoints, points, pointsPerCent } from './money.ts';
import { BalanceCard, Empty, Hero, Layout, policies, publicPaths, Records, RewardsGuide, rewardsGuidePath, rewardsGuideTitle, Stats } from './views.tsx';

const app = new Hono<AppEnv>();
type Member = NonNullable<Awaited<ReturnType<typeof getMember>>>;
type Balances = { available: number; pending: number; paid: number; reserved: number; reversed: number };
const field = (form: FormData, name: string) => String(form.get(name) ?? '').trim();
const date = (value: string) => new Date(value).toISOString().slice(0, 10);
const label = (value: string) => value.replaceAll('_', ' ');

function page(c: AppContext, title: string, children: Child, member = false, available?: number) {
  return c.html(<Layout title={title} name={c.env?.SITE_NAME || 'Nepocore'} path={c.req.path} origin={c.env?.SITE_ORIGIN || 'https://nepocore.com'} member={member} available={available}>{children}</Layout>);
}

async function wallet(m: Member): Promise<Balances> {
  return requireData(await m.db.rpc('nepocore_wallet_summary', { p_user: m.user.id }));
}

app.use('*', async (c, next) => {
  c.header('Cache-Control', 'no-store');
  c.header('X-Content-Type-Options', 'nosniff');
  if (/^\/(admin|auth|dashboard|login|signup|wallet|withdraw|transactions|profile|ads)(\/|$)/.test(c.req.path)) c.header('X-Robots-Tag', 'noindex, nofollow');
  c.header('Referrer-Policy', 'strict-origin-when-cross-origin');
  c.header('X-Frame-Options', 'DENY');
  c.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  c.header('Content-Security-Policy', "default-src 'self'; script-src https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com; style-src 'self'; img-src 'self' data: https://www.google.com https://t0.gstatic.com https://t1.gstatic.com https://t2.gstatic.com https://t3.gstatic.com; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
  if (c.req.method === 'POST' && !c.req.path.startsWith('/webhooks/')) {
    if (c.req.header('origin') !== new URL(c.req.url).origin) return c.text('Invalid origin', 403);
  }
  await next();
});

app.use('*', (c, next) => bodyLimit({ maxSize: c.req.path === '/withdraw' ? 280000 : 16384 })(c, next));
app.use('*', async (c, next) => {
  if (c.req.method === 'POST' || c.req.path === '/auth/confirm') {
    const limiter = c.req.path.startsWith('/webhooks/') ? c.env.WEBHOOK_LIMIT : c.env.AUTH_LIMIT;
    const ip = c.req.header('cf-connecting-ip') || 'local';
    const limitKey = c.req.path === '/contact' ? 'contact:' + ip : ip;
    if (limiter && !(await limiter.limit({ key: limitKey })).success) return c.text('Try again in a minute.', 429);
  }
  await next();
});

function accountAccessConfigured(env: AppContext['env']) {
  return Boolean(env.SUPABASE_URL && env.SUPABASE_PUBLISHABLE_KEY && env.SUPABASE_SECRET_KEY && env.TURNSTILE_SITE_KEY);
}

app.get(campaignImagePath, c => c.body(Uint8Array.from(atob(campaignImageBase64), char => char.charCodeAt(0)), 200, {
  'Content-Type': 'image/webp',
  'Cache-Control': 'public, max-age=31536000, immutable'
}));

app.get('/robots.txt', c => c.text([
  'User-agent: *',
  'Allow: /',
  'Disallow: /webhooks/',
  'Sitemap: ' + c.env.SITE_ORIGIN + '/sitemap.xml',
  ''
].join('\n'), 200, { 'Cache-Control': 'public, max-age=300' }));

app.get('/robot.txt', c => c.redirect('/robots.txt', 301));

app.get('/sitemap.xml', c => c.body(
  '<?xml version="1.0" encoding="UTF-8"?>\n' +
  '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
  publicPaths.map(path => '<url><loc>' + c.env.SITE_ORIGIN + path + '</loc></url>').join('') +
  '</urlset>',
  200, { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=300' }
));

app.get('/llms.txt', c => {
  const base = c.env.SITE_ORIGIN;
  return c.text([
    '# Nepocore Rewards',
    '',
    '> Nepocore Rewards is free to join and is designed for earning points by watching eligible ads. Campaigns are coming soon.',
    '',
    'Ad providers must verify eligible views. The wallet shows pending, available and paid statuses. 1,000 points equal $1 USD at redemption. Campaign availability, review times and withdrawal options vary by country.',
    '',
    '## Public information',
    '',
    '- [How Rewards Work](' + base + rewardsGuidePath + '): Campaign eligibility, points conversion, wallet statuses and withdrawals.',
    '- [Wallet status guide](' + base + '/#wallet-guide): Pending, available and paid balances.',
    ...Object.entries(policies).map(([path, [title, description]]) => '- [' + title + '](' + base + '/' + path + '): ' + description),
    ''
  ].join('\n'), 200, { 'Cache-Control': 'public, max-age=300' });
});
app.get('/llm.txt', c => c.redirect('/llms.txt', 301));

app.get(rewardsGuidePath, async c => {
  const fallback = () => page(c, rewardsGuideTitle, <RewardsGuide/>);
  if (!c.env.SUPABASE_SECRET_KEY || !c.env.DESTINATION_KEY) return fallback();
  try {
    const db = database(c.env);
    const [settings, options] = await Promise.all([
      db.from('nepocore_settings').select('withdrawals_enabled,minimum_cents,maintenance,countries').single(),
      db.from('nepocore_payout_options').select('country,method').eq('enabled', true).order('country').order('method')
    ]);
    const config = requireData(settings);
    if (!config.withdrawals_enabled || config.maintenance || !config.minimum_cents) return fallback();
    const payouts = requireData(options).filter(row => config.countries.includes(row.country));
    return page(c, rewardsGuideTitle, <RewardsGuide payouts={payouts} minimum={config.minimum_cents}/>);
  } catch {
    return fallback();
  }
});
app.get('/', c => page(c, 'Watch ads and track rewards', <Hero accountOpen={googleConfigured(c) || accountAccessConfigured(c.env)}/>));
app.get('/contact', c => page(c, 'Contact', <ContactPage ready={Boolean(contactDelivery(c.env))}
  sent={c.req.query('sent') === '1'} values={{ topic: c.req.query('topic') }}/>));
app.post('/contact', async c => {
  const delivery = contactDelivery(c.env);
  if (!delivery) {
    c.status(503);
    return page(c, 'Contact', <ContactPage ready={false}/>);
  }
  if (!c.req.header('content-type')?.startsWith('application/x-www-form-urlencoded')) {
    return c.text('Use the contact form to send a message.', 415);
  }
  const result = await sendSupportMessage(delivery, await c.req.formData());
  if (!result.error) return c.redirect('/contact?sent=1', 303);
  c.status(result.status);
  return page(c, 'Contact', <ContactPage ready error={result.error} values={result.values}/>);
});
for (const [path, [title, copy]] of Object.entries(policies)) {
  if (path === 'contact') continue;
  app.get('/' + path, c => page(c, title, <><h1>{title}</h1><div class="card"><p>{copy}</p>
    {path === 'about' && <p><a class="tile-link" href={rewardsGuidePath}>How rewards work</a> · <a class="tile-link" href="/contact">Contact support</a></p>}
  </div></>));
}

function googleConfigured(c: AppContext) {
  return Boolean(c.env.SUPABASE_URL && c.env.SUPABASE_PUBLISHABLE_KEY);
}

const googleClientId = '305943268991-dq106qqnqdl0mbkqpakb8bir0g6kd80p.apps.googleusercontent.com';
const googleTokenPath = '/auth/google/token';
const googleNonceCookie = '__Host-nepocore-google-nonce';
const nonceCookieOptions = { path: '/', httpOnly: true, secure: true, sameSite: 'Lax' } as const;

async function googleButton(c: AppContext) {
  const nonce = crypto.randomUUID();
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(nonce));
  const hashedNonce = Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
  setCookie(c, googleNonceCookie, nonce, { ...nonceCookieOptions, maxAge: 600 });
  c.header('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
  const policy = c.res.headers.get('Content-Security-Policy') ?? '';
  c.header('Content-Security-Policy', policy
    .replace('script-src ', "script-src 'self' https://accounts.google.com/gsi/client ")
    .replace('frame-src ', 'frame-src https://accounts.google.com/gsi/ ')
    .replace("style-src 'self'", "style-src 'self' https://accounts.google.com/gsi/style")
    .replace("default-src 'self';", "default-src 'self'; connect-src 'self' https://accounts.google.com/gsi/;"));
  return <><div id="nepocore-google-button" data-client-id={googleClientId} data-nonce={hashedNonce}></div>
    <script src="https://accounts.google.com/gsi/client" defer></script>
    <script src="/auth/google-button.js" defer></script></>;
}

app.get('/auth/google-button.js', c => c.body(`
  const button = document.getElementById('nepocore-google-button');
  if (button && window.google?.accounts?.id) {
    const googleAuth = window.google.accounts.id;
    googleAuth.initialize({
      client_id: button.dataset.clientId,
      nonce: button.dataset.nonce,
      callback(response) {
        if (!response.credential) return;
        const form = document.createElement('form');
        form.method = 'POST';
        form.action = '/auth/google/token';
        const token = document.createElement('input');
        token.type = 'hidden';
        token.name = 'credential';
        token.value = response.credential;
        form.append(token);
        document.body.append(form);
        form.submit();
      }
    });
    googleAuth.renderButton(button, { theme: 'outline', size: 'large', text: 'continue_with' });
  }
`, 200, { 'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'public, max-age=3600' }));

app.post(googleTokenPath, async c => {
  c.header('Referrer-Policy', 'no-referrer');
  const client = auth(c);
  const nonce = getCookie(c, googleNonceCookie);
  const credential = field(await c.req.formData(), 'credential');
  if (!client || !nonce || !isUuid(nonce) || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(credential)) {
    return authForm(c, false, 'Google sign-in expired or could not start. Please try again.');
  }
  deleteCookie(c, googleNonceCookie, nonceCookieOptions);
  const { data, error } = await client.auth.signInWithIdToken({ provider: 'google', token: credential, nonce });
  if (error || !data.user?.email_confirmed_at) {
    if (!error) await client.auth.signOut({ scope: 'local' });
    return authForm(c, false, 'Google sign-in could not be verified. Please try again.');
  }
  return completeGoogleSignIn(c, data.user.id);
});

async function completeGoogleSignIn(c: AppContext, userId: string) {
  if (!c.env.SUPABASE_SECRET_KEY) return c.redirect('/dashboard', 303);
  const db = database(c.env);
  for (const table of ['nepocore_profiles', 'nepocore_wallet_accounts']) {
    optionalData(await db.from(table).upsert({ user_id: userId }, { onConflict: 'user_id', ignoreDuplicates: true }));
  }
  return c.redirect('/dashboard', 303);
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
  if (error) {
    const { data: existing } = await client.auth.getUser();
    if (existing.user?.email_confirmed_at) return c.redirect('/dashboard', 303);
    return authForm(c, false, 'Google sign-in could not be verified. Please try again.');
  }
  if (!data.user?.email_confirmed_at || data.user.app_metadata.provider !== 'google' && !data.user.identities?.some(identity => identity.provider === 'google')) {
    await client.auth.signOut({ scope: 'local' });
    return authForm(c, false, 'Google sign-in could not be verified.');
  }
  return completeGoogleSignIn(c, data.user.id);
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
    {googleReady ? <>
      {await googleButton(c)}
      <p><a class="text-link" href="/auth/google">Open Google sign-in in a new page</a></p>
    </> : <p><button disabled>Google sign-in unavailable</button></p>}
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
  app.get(route, async c => {
    const session = await auth(c)?.auth.getUser();
    if (session?.data.user?.email_confirmed_at) return c.redirect('/dashboard', 303);
    return authForm(c, signup);
  });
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
      if (path === '/withdraw') {
        let total = 0;
        let last = 0;
        for (;;) {
          const rows = requireData(await session.from('nepocore_ledger_entries').select('id,cents').eq('user_id', user.id).eq('bucket','available').gt('id',last).order('id').limit(500));
          for (const row of rows) total += row.cents;
          if (rows.length < 500) break;
          last = rows[rows.length-1].id;
        }
        return page(c,'Withdraw',<WithdrawalOptions balance={total}/>,true,total);
      }
      if (path === '/wallet' || path === '/transactions') {
        const rows = requireData(await session.from('nepocore_ledger_entries').select('id,created_at,kind,bucket,cents').eq('user_id', user.id).gt('cents',0).order('id', {ascending:false}).limit(50));
        const title = path === '/wallet' ? 'Wallet' : 'Transactions';
        const requests = path === '/transactions' ? requireData(await session.from('nepocore_withdrawals')
          .select('id,created_at,updated_at,paid_at,cents,status').eq('user_id', user.id).order('created_at', { ascending: false }).limit(50)) : [];
        return page(c, title, <><h1>{title}</h1><h2>Recent activity</h2><WalletTimeline entries={rows}/>
          {path === '/transactions' && <section id="withdrawal-history"><h2>Withdrawal tracker</h2><WithdrawalTracker requests={requests}/></section>}</>, true);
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
  const [balance, sessions, settings] = await Promise.all([
    wallet(m), m.db.from('nepocore_ad_sessions').select('id', { count: 'exact', head: true }).eq('user_id', m.user.id).eq('status', 'complete').gte('ended_at', midnight),
    m.db.from('nepocore_settings').select('minimum_cents').single()
  ]);
  if (sessions.error) throw sessions.error;
  const minimum = requireData(settings).minimum_cents;
  return page(c, 'Dashboard', <><h1>Dashboard</h1>
    <BalanceCard available={balance.available} pending={balance.pending} minimum={minimum}/>
    <section class="card member-earn"><div><h2>Watch ads</h2><p>{sessions.count ?? 0} verified views today (UTC)</p></div>
      <a class="tile-link" href="/ads">Check campaign availability <span aria-hidden="true">↗</span></a>
    </section></>, true, balance.available);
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
app.all('/webhooks/timewall', c => timeWallTestPostback(c.req.raw, c.env));
app.post('/webhooks/:provider', c => handleWebhook(c.req.raw, c.req.param('provider')));

async function ledger(m: Member, before?: number, limit = 51) {
  let query = m.db.from('nepocore_ledger_entries').select('id,created_at,kind,bucket,cents,source_id')
    .eq('user_id', m.user.id).gt('cents', 0).order('id', { ascending: false }).limit(limit);
  if (before) query = query.lt('id', before);
  const rows = requireData(await query);
  const sessionIds = [...new Set(rows.filter(row => ['pending','settled','reversed'].includes(row.kind)).map(row => row.source_id))];
  if (!sessionIds.length) return rows;
  const sessions = requireData(await m.db.from('nepocore_ad_sessions').select('id,campaign_id').eq('user_id', m.user.id).in('id', sessionIds));
  if (!sessions.length) return rows;
  const campaigns = requireData(await m.db.from('nepocore_campaigns').select('id,name').in('id', [...new Set(sessions.map(row => row.campaign_id))]));
  const names = new Map(campaigns.map(row => [row.id,row.name]));
  const sessionNames = new Map(sessions.map(row => [row.id,names.get(row.campaign_id)]));
  return rows.map(row => ({ ...row, campaign: sessionNames.get(row.source_id) }));
}

app.get('/wallet', memberRoute(async (c, m) => {
  const [balance, entries] = await Promise.all([wallet(m), ledger(m, undefined, 5)]);
  return page(c, 'Wallet', <><h1>Wallet</h1><Stats items={[
    ['Available', points(balance.available)], ['Pending', points(balance.pending)], ['Reserved', points(balance.reserved)],
    ['Lifetime paid', points(balance.paid)], ['Reversed', points(balance.reversed)]
  ]}/><div class="page-actions"><a class="button" href="/withdraw">Withdrawal options</a><a href="/transactions">Transaction history</a></div>
    <div class="section-heading"><h2>Recent wallet activity</h2><a class="tile-link" href="/transactions">View history <span aria-hidden="true">↗</span></a></div><WalletTimeline entries={entries}/></>, true, balance.available);
}));

app.get('/transactions', memberRoute(async (c, m) => {
  const before = Number(c.req.query('before'));
  const [entries, requests] = await Promise.all([ledger(m, Number.isSafeInteger(before) && before > 0 ? before : undefined),
    m.db.from('nepocore_withdrawals').select('id,created_at,updated_at,paid_at,cents,status,method_id').eq('user_id', m.user.id).order('created_at', { ascending: false }).limit(50)
  ]);
  const withdrawals = requireData(requests);
  const destinations = withdrawals.length ? requireData(await m.db.from('nepocore_withdrawal_methods')
    .select('id,masked_label').eq('user_id', m.user.id).in('id', withdrawals.map(row => row.method_id))) : [];
  const masks = new Map(destinations.map(row => [row.id, row.masked_label]));
  return page(c, 'Transactions', <><h1>Transactions</h1>
    <div class="page-actions"><a href="#wallet-activity">Wallet activity</a><a href="#withdrawal-history">Withdrawal tracker</a></div>
    <section id="withdrawal-history"><h2>Withdrawal tracker</h2><WithdrawalTracker selected={c.req.query('request')} requests={withdrawals.map(row => ({ ...row, destination: masks.get(row.method_id) }))}/></section>
    <section id="wallet-activity"><h2>Wallet activity</h2><WalletTimeline entries={entries.slice(0, 50)}/>
      {entries.length > 50 && <p><a href={'/transactions?before=' + entries[49].id + '#wallet-activity'}>Older wallet entries</a></p>}
    </section></>, true);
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
    return page(c,'Withdraw',<WithdrawalOptions balance={(await wallet(m)).available} unavailable="Withdrawals are temporarily unavailable."/>,true);
  }
  const [balance, settings, methods] = await Promise.all([wallet(m),
    m.db.from('nepocore_settings').select('withdrawals_enabled,minimum_cents,maintenance,countries').single(),
    m.db.from('nepocore_payout_options').select('method').eq('country', m.profile.country ?? '--').eq('enabled', true)]);
  const config = requireData(settings);
  const options = requireData(methods);
  const unavailable = config.maintenance || !config.withdrawals_enabled || !config.minimum_cents
    ? 'Withdrawals are temporarily unavailable.'
    : !m.profile.country ? 'Your account country must be verified before you can withdraw.'
      : !config.countries.includes(m.profile.country) ? 'Withdrawals are unavailable in your account country.' : undefined;
  return page(c, 'Withdraw', <WithdrawalOptions balance={balance.available} minimum={config.minimum_cents ?? undefined}
    enabled={options.map(row => row.method)} unavailable={unavailable}/>, true, balance.available);
}));
app.post('/withdraw', memberRoute(async (c, m) => {
  const form = await c.req.formData();
  const method = field(form, 'method');
  const amount = form.has('amount_points') ? parsePoints(field(form, 'amount_points')) : parseCents(field(form, 'amount'));
  const key = field(form, 'key');
  const destination = await payoutDestination(method, form);
  if (!c.env.DESTINATION_KEY || !m.profile.country) return c.text('Withdrawals unavailable.', 503);
  if (!amount || !isUuid(key) || !destination) return c.text('Check withdrawal details.', 400);
  const { data, error } = await m.db.rpc('nepocore_request_withdrawal', {
    p_user: m.user.id, p_cents: amount, p_method: method, p_country: m.profile.country, p_key: key,
    p_cipher: await seal(c.env.DESTINATION_KEY, m.user.id + ':' + key, destination.fields), p_mask: destination.mask
  });
  if (error) return page(c, 'Withdrawal unavailable', <><h1>Request could not be submitted</h1><p>Check available funds, payout eligibility and any open withdrawal.</p><a href="/withdraw">Back to withdrawals</a></>, true);
  return c.redirect(typeof data === 'string' && isUuid(data)
    ? '/transactions?request=' + data + '#withdrawal-' + data
    : '/transactions#withdrawal-history', 303);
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
  return page(c, 'Admin verification', <><h1>Admin verification</h1><p>Verify with your authenticator to open the admin panel for 15 minutes.</p>{message && <p class="notice">{message}</p>}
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
  return page(c, title, <><div class="section-heading"><h1>{title}</h1><form method="post" action="/logout"><button class="button-secondary">Sign out</button></form></div>{adminNav(c.req.path)}{content}</>, true);
}
app.get('/admin', adminRoute(async (c, m) => {
  const [users, withdrawals, flags, campaigns] = await Promise.all([
    m.db.from('nepocore_profiles').select('user_id', { head: true, count: 'exact' }).eq('status', 'active'),
    m.db.from('nepocore_withdrawals').select('id', { head: true, count: 'exact' }).eq('status', 'pending'),
    m.db.from('nepocore_fraud_flags').select('id', { head: true, count: 'exact' }).is('reviewed_at', null),
    m.db.from('nepocore_campaigns').select('id', { head: true, count: 'exact' }).eq('active', true)
  ]);
  if ([users, withdrawals, flags, campaigns].some(result => result.error)) throw new Error('Admin counts unavailable');
  const cards = [
    { title: 'Withdrawals awaiting review', count: withdrawals.count, href: '/admin/withdrawals?status=pending', urgent: true },
    { title: 'Open fraud flags', count: flags.count, href: '/admin/users#fraud-flags', urgent: true },
    { title: 'Active members', count: users.count, href: '/admin/users?status=active' },
    { title: 'Active campaigns', count: campaigns.count, href: '/admin/campaigns?status=active' }
  ];
  return adminPage(c, 'Admin overview', <div class="admin-overview-grid">
    {cards.map(card => <a class="card admin-count" href={card.href} key={card.href} data-attention={card.urgent && Boolean(card.count) ? 'true' : undefined}>
      <span>{card.title}</span><strong>{card.count ?? 0}</strong><span aria-hidden="true">↗</span></a>)}
  </div>);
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
  let query = m.db.from('nepocore_campaigns').select('name,provider,format,reward_cents,active').limit(100);
  if (c.req.query('status') === 'active') query = query.eq('active', true);
  const rows = requireData(await query);
  return adminPage(c, 'Campaigns', <><p>Campaign creation opens after a provider and its video inventory are approved.</p><Records fields={['Campaign','Provider','Format','Reward','Status']} rows={rows.map(row => [row.name, row.provider, row.format, points(row.reward_cents), row.active ? 'Active' : 'Paused'])}/></>);
}));
app.get('/admin/users', adminRoute(async (c, m) => {
  const q = (c.req.query('q') ?? '').trim().slice(0, 80);
  const status = c.req.query('status') || '';
  const pageNumber = Math.min(100000, Math.max(1, Number.parseInt(c.req.query('page') || '1', 10) || 1));
  const pageSize = 25;
  const pageLink = (n: number) => '/admin/users?' + new URLSearchParams({ q, status, page: String(n) }).toString();
  let profiles = m.db.from('nepocore_profiles').select('user_id,display_name,country,status').order('created_at', { ascending: false }).order('user_id').range((pageNumber - 1) * pageSize, pageNumber * pageSize);
  if (['active','suspended','archived'].includes(status)) profiles = profiles.eq('status', status);
  if (q) profiles = isUuid(q) ? profiles.eq('user_id', q) : profiles.ilike('display_name', '%' + q.replace(/[\\%_*]/g, '') + '%');
  const [users, flags] = await Promise.all([profiles, m.db.from('nepocore_fraud_flags').select('id,user_id,reason,severity').is('reviewed_at', null).limit(50)]);
  return adminPage(c, 'Users', <><form class="stack card" method="get"><label>Search by display name or user ID<input name="q" value={q}/></label><label>Account status<select name="status"><option value="">All accounts</option><option value="active" selected={status === 'active'}>Active</option><option value="suspended" selected={status === 'suspended'}>Suspended</option><option value="archived" selected={status === 'archived'}>Archived</option></select></label><button>Find users</button><a href="/admin/users">Clear filters</a></form>
    <Records fields={['User','Country','Status','Actions']} rows={requireData(users).slice(0, pageSize).map(row => [
      row.display_name || row.user_id, row.country ?? '—', row.status,
      <a class="tile-link" href={'/admin/users/' + row.user_id}>Manage user</a>
     ])}/><nav class="page-actions" aria-label="User list pages">{pageNumber > 1 && <a href={pageLink(pageNumber - 1)}>Previous</a>}<span>Page {pageNumber}</span>{requireData(users).length > pageSize && <a href={pageLink(pageNumber + 1)}>Next</a>}</nav><h2 id="fraud-flags">Open fraud flags</h2><Records fields={['User','Reason','Severity','Review']} rows={requireData(flags).map(row => [
      row.user_id,row.reason,row.severity,<form method="post" action="/admin/users/flag"><input type="hidden" name="id" value={row.id}/><button>Mark reviewed</button></form>
    ])}/></>);
}));
app.get('/admin/users/:id', adminRoute(async (c, m) => {
  const id = c.req.param('id') ?? '';
  if (!isUuid(id)) return c.notFound();
  const profile = optionalData(await m.db.from('nepocore_profiles').select('display_name,country,status,created_at').eq('user_id', id).maybeSingle());
  if (!profile) return c.notFound();
  const [account, role, balances, sessions, requests] = await Promise.all([
    m.db.auth.admin.getUserById(id),
    m.db.from('nepocore_user_roles').select('role').eq('user_id', id).maybeSingle(),
    m.db.rpc('nepocore_wallet_summary', { p_user: id }),
    m.db.from('nepocore_ad_sessions').select('id', { count: 'exact', head: true }).eq('user_id', id).eq('status', 'complete'),
    m.db.from('nepocore_withdrawals').select('id,cents,status,created_at').eq('user_id', id).order('created_at', { ascending: false }).limit(50)
  ]);
  if (account.error) throw account.error;
  const user = account.data.user;
  const balance: Balances = requireData(balances);
  if (sessions.error) throw sessions.error;
  const admin = optionalData(role);
  return adminPage(c, profile.display_name || 'Manage user', <>
    <p><a href="/admin/users">Back to users</a> · <a href={'/admin/ledger?user=' + id}>View wallet ledger</a></p>
    {c.req.query('saved') === '1' && <p class="notice" role="status">Profile saved.</p>}
    <section class="card"><h2>Profile and progress</h2>
      <dl><dt>Email</dt><dd>{user?.email ?? 'Unavailable'}</dd><dt>User ID</dt><dd>{id}</dd>
      <dt>Joined</dt><dd>{date(profile.created_at)}</dd><dt>Email verification</dt><dd>{user?.email_confirmed_at ? 'Verified' : 'Pending'}</dd>
      <dt>Country verification</dt><dd>{profile.country ?? 'Pending'}</dd>
      <dt>Last sign-in</dt><dd>{user?.last_sign_in_at ? date(user.last_sign_in_at) : 'Unavailable'}</dd></dl>
      <Stats items={[['Verified ad views', String(sessions.count ?? 0)], ['Available USD', money(balance.available)], ['Pending USD', money(balance.pending)], ['Lifetime paid USD', money(balance.paid)]]}/>
    </section>
    <form class="stack card" method="post"><h2>Edit profile</h2>
      <label>Display name<input name="display_name" maxlength={80} value={profile.display_name}/></label>
      <label>Verified country code<input name="country" maxlength={2} pattern="[A-Z]{2}" value={profile.country ?? ''}/></label>
      <label>Account status<select name="status" disabled={Boolean(admin)}>{['active','suspended','archived'].map(status => <option value={status} selected={status === profile.status}>{label(status)}</option>)}</select></label>
      {!admin && <p>Archiving blocks access and keeps the account’s financial history. Select Active to restore access.</p>}
      <button>Save profile</button>
    </form>
    <h2>Recent withdrawals</h2><Records fields={['Date','USD','Status','Payout details','Cleanup']} rows={requireData(requests).map(row => [
      date(row.created_at), money(row.cents), row.status,
      row.status === 'approved' ? <form method="post" action="/admin/withdrawals/destination"><input type="hidden" name="id" value={row.id}/><button>View payout details and image</button></form> : '—',
      ['approved','pending'].includes(row.status) ? <details><summary>Remove payout details</summary>
        <p>This rejects the withdrawal, returns the reserved balance, and permanently removes its bank details and image.</p>
        <form method="post" action="/admin/withdrawals/review"><input type="hidden" name="id" value={row.id}/><input type="hidden" name="return_user" value={id}/><button name="status" value="rejected">Reject and delete payout details</button></form>
      </details> : 'Closed'
    ])}/>
  </>);
}));

for (const [route, action] of [['flag','review_flag']]) {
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

app.post('/admin/users/:id', adminRoute(async (c, m) => {
  const id = c.req.param('id') ?? '';
  const form = await c.req.formData();
  const name = field(form, 'display_name');
  const country = field(form, 'country');
  let status = field(form, 'status');
  if (!isUuid(id) || name.length > 80 || (country && !/^[A-Z]{2}$/.test(country))) return c.text('Check the name and country code.', 400);
  if (!status) status = optionalData(await m.db.from('nepocore_profiles').select('status').eq('user_id', id).maybeSingle())?.status ?? '';
  if (!['active','suspended','archived'].includes(status)) return c.text('Choose a valid account status.',400);
  const { error } = await m.db.rpc('nepocore_admin_edit_profile', { p_actor: m.user.id, p_user: id, p_name: name, p_country: country || null, p_status: status });
  if (error) return c.text('The profile could not be saved. Check account status and admin permissions.', 409);
  return c.redirect('/admin/users/' + id + '?saved=1', 303);
}));

app.get('/admin/withdrawals', adminRoute(async (c, m) => {
  const filters = [
    ['pending', 'Awaiting review'], ['approved', 'Approved'], ['paid', 'Paid'], ['rejected', 'Declined'], ['all', 'All']
  ];
  const requested = c.req.query('status') ?? '';
  const status = filters.some(([key]) => key === requested) ? requested : 'pending';
  const pageNumber = Math.min(100000, Math.max(1, Number.parseInt(c.req.query('page') ?? '1', 10) || 1));
  const from = (pageNumber - 1) * 25;
  let query = m.db.from('nepocore_withdrawals').select('id,user_id,cents,status,created_at,method_id')
    .order('created_at', { ascending: status === 'pending' }).order('id').range(from, from + 25);
  if (status !== 'all') query = query.eq('status', status);
  const results = requireData(await query);
  const rows = results.slice(0, 25);
  const methods = rows.length ? requireData(await m.db.from('nepocore_withdrawal_methods').select('id,method,masked_label').in('id', rows.map(row => row.method_id))) : [];
  const destinations = new Map(methods.map(row => [row.id, row]));
  const pageLink = (n: number) => '/admin/withdrawals?' + new URLSearchParams({ status, page: String(n) });
  return adminPage(c, 'Withdrawals', <>
    <nav class="section-tabs payout-filters" aria-label="Withdrawal status">{filters.map(([key, title]) =>
      <a href={'/admin/withdrawals?status=' + key} aria-current={status === key ? 'page' : undefined}>{title}</a>
    )}</nav>
    {status === 'pending' && <p>Oldest requests first.</p>}
    {rows.length === 0 ? <Empty title="No withdrawals in this view" detail="Select a different status to check other requests."/> :
      <div class="admin-queue">{rows.map(row => {
        const destination = destinations.get(row.method_id);
        const method = destination?.method === 'esewa' ? 'eSewa' : destination?.method === 'khalti' ? 'Khalti' : destination?.method === 'bank' ? 'Bank transfer' : 'Unavailable';
        return <article class="card admin-request" key={row.id}>
          <header><div><strong>{points(row.cents)}</strong><span> · {money(row.cents)} USD</span></div>
            <span class="payout-status" data-status={row.status}>{filters.find(([key]) => key === row.status)?.[1] ?? row.status}</span></header>
          <dl><dt>Requested (UTC)</dt><dd>{new Date(row.created_at).toISOString().slice(0,16).replace('T',' ')}</dd>
            <dt>Method</dt><dd>{method}</dd><dt>Destination</dt><dd>{destination?.masked_label ?? '—'}</dd>
            <dt>Member</dt><dd><a href={'/admin/users/' + row.user_id}>{row.user_id}</a></dd></dl>
          {['pending','approved'].includes(row.status) && <details><summary>Review request</summary>
            {row.status === 'approved' && <form method="post" action="/admin/withdrawals/destination"><input type="hidden" name="id" value={row.id}/><button>Show payout details</button></form>}
            <form class="stack" method="post" action="/admin/withdrawals/review"><input type="hidden" name="id" value={row.id}/>
              <label>Private note<input name="note" maxlength={500}/></label>
              {row.status === 'approved' && <label>External payment reference<input name="reference" maxlength={100}/></label>}
              <div class="page-actions"><button name="status" value={row.status === 'pending' ? 'approved' : 'paid'}>{row.status === 'pending' ? 'Approve' : 'Record payment'}</button>
              <button class="button-secondary" name="status" value="rejected">Reject and delete payout details</button></div>
            </form>
          </details>}
        </article>;
      })}</div>}
    <nav class="page-actions" aria-label="Withdrawal pages">
      {pageNumber > 1 && <a href={pageLink(pageNumber - 1)}>Previous</a>}<span>Page {pageNumber}</span>
      {results.length > 25 && <a href={pageLink(pageNumber + 1)}>Next</a>}
    </nav>
  </>);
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
  const returnUser = field(form, 'return_user');
  if (isUuid(returnUser)) return c.redirect('/admin/users/' + returnUser, 303);
  return c.redirect('/admin/withdrawals', 303);
}));
app.post('/admin/withdrawals/destination', adminRoute(async (c, m) => {
  const id = field(await c.req.formData(), 'id');
  if (!isUuid(id) || !c.env.DESTINATION_KEY) return c.text('Destination unavailable.', 404);
  const row = optionalData(await m.db.rpc('nepocore_reveal_destination', { p_actor: m.user.id, p_id: id }));
  if (!row?.cipher) return c.text('Destination unavailable.', 404);
  const details = await unseal(c.env.DESTINATION_KEY, row.user_id + ':' + row.request_key, row.cipher);
  return adminPage(c, 'Payout details', <><p>Withdrawal {id}</p><dl class="card details">{Object.entries(details).map(([key, value]) => <><dt>{key}</dt><dd>{key === 'image' && /^data:image\/(png|jpeg);base64,/.test(value) ? <img src={value} alt="Submitted payout image" width="350"/> : value}</dd></>)}</dl><a href="/admin/withdrawals">Back to withdrawals</a></>);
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
    ['Withdrawals', settings.withdrawals_enabled ? 'Enabled' : 'Disabled'], ['Minimum withdrawal', settings.minimum_cents ? points(settings.minimum_cents) : 'Not set'],
    ['Payout countries', settings.countries.join(', ') || 'None'], ['Conversion', '1,000 pts = $1 USD']
  ]}/><form method="post" class="card stack"><label>Maintenance<select name="maintenance"><option value="off" selected={!settings.maintenance}>Off</option><option value="on" selected={settings.maintenance}>On</option></select></label>
    <label>Minimum withdrawal in points<input name="minimum_points" type="number" min={pointsPerCent} step={pointsPerCent} value={settings.minimum_cents ? settings.minimum_cents * pointsPerCent : ''}/></label><button>Save settings</button></form></>);
}));
app.post('/admin/settings', adminRoute(async (c, m) => {
  const form = await c.req.formData();
  const maintenance = field(form, 'maintenance');
  const usesPoints = form.has('minimum_points');
  const minimum = field(form, usesPoints ? 'minimum_points' : 'minimum');
  const cents = minimum ? (usesPoints ? parsePoints(minimum) : parseCents(minimum)) : null;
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

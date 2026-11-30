import type { Child } from 'hono/jsx';
import { money } from './money.ts';

const links = [
  ['/dashboard', 'Dashboard', '◫'],
  ['/ads', 'Watch Ads', '▷'],
  ['/wallet', 'Wallet', '▱'],
  ['/profile', 'Profile', '◎']
];

export const policies = {
  terms: ['Terms of use', 'Use one account and provide accurate account information. Eligibility depends on your country, the campaign rules and the available payout options. You may close your account through support. Any remaining eligible balance is handled under the reward policy.'],
  privacy: ['Privacy', 'We process your email, profile country, verified ad activity and wallet records to run the service and prevent abuse. We use an essential sign-in cookie. When withdrawals are available, payout instructions are encrypted and restricted to authorized reviewers. Use Contact to request access, correction or deletion.'],
  'advertising-policy': ['Advertising policy', 'Advertisements are opt-in and limited to approved campaigns. A qualifying view is confirmed by the campaign provider. Automated views, multiple accounts and manipulated engagement are prohibited.'],
  'reward-policy': ['Reward policy', 'A verified reward may remain pending during provider review. Only available funds can be withdrawn. Providers may reverse ineligible completions. The enabled method, minimum amount and applicable processing terms will appear before a withdrawal can be requested.'],
  contact: ['Contact', 'For account, advertising or withdrawal questions, use the support address below. Never include passwords or verification codes.']
} as const;

const authPaths = ['/login', '/signup', '/auth/confirm', '/admin/mfa', '/admin/mfa/enroll', '/admin/mfa/verify'];

function WorkflowIcon({ kind }: { kind: 'play' | 'check' | 'wallet' }) {
  return <span aria-hidden="true" class={'workflow-icon icon-' + kind}><i/></span>;
}

export function Layout(props: { title: string; name: string; path: string; member?: boolean; available?: number; children: Child }) {
  const auth = authPaths.includes(props.path);
  const policy = Object.keys(policies).includes(props.path.slice(1));
  const layout = auth ? 'auth' : policy ? 'policy' : props.path === '/' ? 'home' : 'standard';
  const active = (href: string) => props.path === href || (href === '/ads' && props.path.startsWith('/ads/'))
    || (href === '/wallet' && ['/withdraw', '/transactions'].includes(props.path));
  return <html lang="en"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/>
    <meta name="theme-color" content="#10151d"/>
    <title>{props.title} | {props.name}</title><link rel="stylesheet" href="/styles.css?v=2"/></head>
    <body class={props.member ? 'member' : undefined}><a href="#main" class="skip">Skip to content</a>
    <header class="site-header"><div class="frame top"><a class="brand" href={props.member ? '/dashboard' : '/'}><span aria-hidden="true" class="mark"/>{props.name}</a>
      {props.member
        ? <div class="header-links"><a class="balance" href="/wallet">{props.available === undefined ? 'Wallet' : money(props.available)}</a><a href="/profile">Profile</a></div>
        : <div class="header-links"><a class="header-login" href="/login" aria-current={props.path === '/login' ? 'page' : undefined}>Log in</a><a class="button small" href="/signup" aria-current={props.path === '/signup' ? 'page' : undefined}>Sign up</a></div>}
    </div></header>
    <div class={props.member ? 'frame workspace' : 'frame content-frame'}>
      {props.member && <nav aria-label="Account" class="account-nav">{links.map(([href, text, icon]) => <a href={href} aria-current={active(href) ? 'page' : undefined}><span aria-hidden="true">{icon}</span>{text}</a>)}</nav>}
      <main id="main" class={'screen screen-' + layout}>
        {auth ? <div class="auth-shell"><aside class="auth-art" aria-hidden="true"><img src="/rewards-player.webp" width="960" height="640" alt=""/></aside><div class="auth-content">{props.children}</div></div> : props.children}
      </main>
    </div>
    <footer class="frame site-footer">
      <a class="brand footer-brand" href="/"><span aria-hidden="true" class="mark"/>{props.name}</a>
      <nav aria-label="Site information">{Object.entries(policies).map(([path,[title]]) => <a href={'/'+path} aria-current={props.path === '/'+path ? 'page' : undefined}>{title}</a>)}</nav>
    </footer></body>
  </html>;
}

export function Hero() {
  return <><section class="hero">
    <div class="hero-copy"><p class="eyebrow">Nepocore Rewards</p><h1>Watch ads.<br/><em>Track your rewards.</em></h1>
      <p class="lede">Opt in to eligible ads, earn a USD balance after a verified view, and track what’s available in your wallet.</p>
      <div class="hero-actions"><a class="button" href="/signup">Create an account <span aria-hidden="true">↗</span></a><a class="text-link" href="#how-it-works">How it works <span aria-hidden="true">↓</span></a></div>
    </div>
    <div class="hero-media"><img src="/rewards-player.webp" width="960" height="640" alt="" fetchpriority="high"/></div>
  </section>
  <section id="how-it-works" class="workflow"><h2>How it works</h2><div class="grid workflow-grid">
    <article class="card workflow-card"><WorkflowIcon kind="play"/><h3>Choose an ad</h3><p>Check the listings for campaigns available in your country.</p></article>
    <article class="card workflow-card"><WorkflowIcon kind="check"/><h3>Complete the view</h3><p>The provider verifies the ad view before any reward is credited.</p></article>
    <article class="card workflow-card"><WorkflowIcon kind="wallet"/><h3>Review your wallet</h3><p>See pending and available funds and track withdrawal requests.</p></article>
  </div><p class="availability">Campaigns and withdrawal options vary by country.</p></section></>;
}

export function Stats({ items }: { items: [string, string][] }) {
  return <dl class="grid stats">{items.map(([label, value]) => <div class="card"><dt>{label}</dt><dd>{value}</dd></div>)}</dl>;
}

export function Empty({ title, detail }: { title: string; detail: string }) {
  return <section class="card empty"><span class="empty-symbol" aria-hidden="true"><i/></span><div><h2>{title}</h2><p>{detail}</p></div></section>;
}

export function Records({ fields, rows }: { fields: string[]; rows: (string | number | Child)[][] }) {
  return rows.length ? <div class="card table-wrap" role="region" aria-label="Records" tabindex={0}><table><thead><tr>{fields.map(field => <th scope="col">{field}</th>)}</tr></thead>
    <tbody>{rows.map(row => <tr>{row.map(value => <td>{value}</td>)}</tr>)}</tbody></table></div>
    : <Empty title="No records yet" detail="Activity will appear here when it is recorded."/>;
}

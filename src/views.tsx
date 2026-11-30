import type { Child } from 'hono/jsx';
import { money } from './money.ts';

const links = [
  ['/dashboard', 'Home', '⌂'],
  ['/ads', 'Watch Ads', '▷'],
  ['/wallet', 'Wallet', '▤'],
  ['/profile', 'Profile', '◉']
];

export const policies = {
  terms: ['Terms of use', 'Use one account and provide accurate account information. Eligibility depends on your country, the campaign rules and the available payout options. You may close your account through support. Any remaining eligible balance is handled under the reward policy.'],
  privacy: ['Privacy', 'We process your email, profile country, verified ad activity and wallet records to run the service and prevent abuse. We use an essential sign-in cookie. When withdrawals are available, payout instructions are encrypted and restricted to authorized reviewers. Use Contact to request access, correction or deletion.'],
  'advertising-policy': ['Advertising policy', 'Advertisements are opt-in and limited to approved campaigns. A qualifying view is confirmed by the campaign provider. Automated views, multiple accounts and manipulated engagement are prohibited.'],
  'reward-policy': ['Reward policy', 'A verified reward may remain pending during provider review. Only available funds can be withdrawn. Providers may reverse ineligible completions. The enabled method, minimum amount and applicable processing terms will appear before a withdrawal can be requested.'],
  contact: ['Contact', 'For account, advertising or withdrawal questions, use the support address below. Never include passwords or verification codes.']
} as const;

export function Layout(props: { title: string; name: string; path: string; member?: boolean; available?: number; children: Child }) {
  return <html lang="en"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/>
    <title>{props.title} | {props.name}</title><link rel="stylesheet" href="/styles.css"/></head>
    <body><a href="#main" class="skip">Skip to content</a>
    <header><div class="frame top"><a class="brand" href={props.member ? '/dashboard' : '/'}><span aria-hidden="true" class="mark">▷</span>{props.name}</a>
      {props.member
        ? <div class="header-links"><a class="balance" href="/wallet">{props.available === undefined ? 'Wallet' : money(props.available)}</a><a href="/profile">Profile</a></div>
        : <div class="header-links"><a href="/login">Log in</a><a class="button small" href="/signup">Sign up</a></div>}
    </div></header>
    <div class={props.member ? 'frame workspace' : 'frame'}>
      {props.member && <nav aria-label="Account" class="account-nav">{links.map(([href,label,icon]) => <a href={href} aria-current={props.path === href ? 'page' : undefined}><span aria-hidden="true">{icon}</span>{label}</a>)}</nav>}
      <main id="main">{props.children}</main>
    </div>
    <footer class="frame">{Object.entries(policies).map(([path,[title]]) => <a href={'/'+path}>{title}</a>)}</footer></body>
  </html>;
}

export function Hero() {
  return <><section class="hero"><div><p class="eyebrow">NEPOCORE REWARDS</p><h1>Watch ads.<br/>Track your rewards.</h1>
    <p class="lede">Opt in to eligible ads and earn a USD balance when the provider verifies your view. Campaigns and withdrawal options vary by country.</p>
    <a class="button" href="/signup">Create an account</a></div>
    <div class="hero-art" aria-hidden="true"><div class="video"><span>▷</span><i/></div><div class="ticket">✓</div></div>
  </section><section><h2>How it works</h2><div class="grid">
    <article class="card"><h3>Choose an ad</h3><p>Check the listings for campaigns available in your country.</p></article>
    <article class="card"><h3>Complete the view</h3><p>The provider verifies the ad view before any reward is credited.</p></article>
    <article class="card"><h3>Review your wallet</h3><p>See pending and available funds and track withdrawal requests.</p></article>
  </div></section></>;
}

export function Stats({ items }: { items: [string, string][] }) {
  return <div class="grid stats">{items.map(([label, value]) => <div class="card"><span>{label}</span><strong>{value}</strong></div>)}</div>;
}

export function Empty({ title, detail }: { title: string; detail: string }) {
  return <section class="card empty"><h2>{title}</h2><p>{detail}</p></section>;
}

export function Records({ fields, rows }: { fields: string[]; rows: (string | number | Child)[][] }) {
  return rows.length ? <div class="card table-wrap"><table><thead><tr>{fields.map(field => <th scope="col">{field}</th>)}</tr></thead>
    <tbody>{rows.map(row => <tr>{row.map(value => <td>{value}</td>)}</tr>)}</tbody></table></div>
    : <Empty title="No records yet" detail="Activity will appear here when it is recorded."/>;
}

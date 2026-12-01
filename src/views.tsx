import { raw } from 'hono/html';
import { campaignImagePath } from './campaign-image.ts';
import type { Child } from 'hono/jsx';
import { money, points } from './money.ts';

const memberLinks = [
  ['/dashboard', 'Overview', 'home'], ['/ads', 'Watch ads', 'play'],
  ['/wallet', 'Wallet', 'wallet'], ['/transactions', 'Activity', 'activity'], ['/profile', 'Profile', 'profile']
];
const mobileMemberLinks = memberLinks.slice(1).map(([href, name, icon]) => [href, href === '/ads' ? 'Earn' : name, icon]);
const publicLinks = [
  ['/', 'Overview', 'home'], ['/how-rewards-work', 'How it works', 'check'],
  ['/reward-policy', 'Rewards', 'wallet'], ['/contact', 'Help', 'help']
];
const accountTabs = [
  ['/profile', 'Profile'], ['/wallet', 'Wallet'], ['/withdraw', 'Withdraw'], ['/transactions', 'Transactions']
];
export const policies = {
  terms: ['Terms of use', 'Use one account and provide accurate account information. Eligibility depends on your country, the campaign rules and the available payout options. You may close your account through support. Any remaining eligible balance is handled under the reward policy.'],
  privacy: ['Privacy', 'We process your email, profile country, support messages, verified ad activity and wallet records to run the service and prevent abuse. We use an essential sign-in cookie. When withdrawals are available, payout instructions are encrypted and restricted to authorized reviewers. Use Contact to request access, correction or deletion.'],
  'advertising-policy': ['Advertising policy', 'Advertisements are opt-in and limited to approved campaigns. A qualifying view is confirmed by the campaign provider. Automated views, multiple accounts and manipulated engagement are prohibited.'],
  'reward-policy': ['Reward policy', 'A verified reward may remain pending during provider review. Only available funds can be withdrawn. Providers may reverse ineligible completions. The enabled method, minimum amount and applicable processing terms will appear before a withdrawal can be requested.'],
  about: ['About Nepocore Rewards', 'Nepocore Rewards is an independent project operated by Nabin Kunwar. It helps members track points from eligible, provider-verified ad campaigns and request withdrawals where supported. Ad campaigns are coming soon.'],
  contact: ['Contact', 'Contact Nepocore Rewards for help with accounts, reward points or withdrawals.']
} as const;

export const searchTitle = 'Nepocore Rewards | Ad Rewards, Points and Payouts';
export const searchDescription = 'Learn how Nepocore Rewards verifies ad views, converts points to USD and handles withdrawals. Ad campaigns are coming soon.';
export const rewardsGuidePath = '/how-rewards-work';
export const rewardsGuideTitle = 'How Rewards Work';
export const rewardsGuideDescription = 'Learn how Nepocore verifies ad views, converts points to USD, and handles withdrawals. Check campaign and payout availability.';
export const publicPaths = ['/', rewardsGuidePath, ...Object.keys(policies).map(path => '/' + path)];

const authPaths = ['/login', '/signup', '/auth/confirm', '/admin/mfa', '/admin/mfa/enroll', '/admin/mfa/verify'];

function WorkflowIcon({ kind }: { kind: string }) {
  return <span aria-hidden="true" class={'workflow-icon icon-' + kind}><i/></span>;
}

export function Layout(props: { title: string; name: string; origin: string; path: string; member?: boolean; available?: number; children: Child }) {
  const home = props.path === '/';
  const indexable = publicPaths.includes(props.path);
  const title = home ? searchTitle : props.title + ' | ' + props.name;
  const description = home ? searchDescription : props.path === rewardsGuidePath ? rewardsGuideDescription : policies[props.path.slice(1) as keyof typeof policies]?.[1];
  const canonical = props.origin + props.path;
  const image = props.origin + campaignImagePath;
  const auth = authPaths.includes(props.path);
  const policy = Object.keys(policies).includes(props.path.slice(1));
  const layout = auth ? 'auth' : policy || props.path === rewardsGuidePath ? 'policy' : props.path === '/' ? 'home' : 'standard';
  const links = props.member ? memberLinks : publicLinks;
  const showAccountTabs = props.member && accountTabs.some(([href]) => props.path === href);
  const active = (href: string) => props.path === href || (href === '/ads' && props.path.startsWith('/ads/'))
    || (href === '/wallet' && props.path === '/withdraw');
  return <html lang="en"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"/>
    <meta name="theme-color" content="#0b0d0b"/>
    <title>{title}</title>
    {indexable ? <>
      <link rel="canonical" href={canonical}/>
      <meta name="description" content={description}/>
      <meta property="og:type" content="website"/>
      <meta property="og:site_name" content="Nepocore Rewards"/>
      <meta property="og:title" content={title}/>
      <meta property="og:description" content={description}/>
      <meta property="og:url" content={canonical}/>
      <meta property="og:image" content={image}/>
      <meta property="og:image:width" content="960"/>
      <meta property="og:image:height" content="640"/>
      <meta property="og:image:alt" content="Green play symbol next to a wallet on a dark desk"/>
      <meta name="twitter:card" content="summary_large_image"/>
      <meta name="twitter:title" content={title}/>
      <meta name="twitter:description" content={description}/>
      <meta name="twitter:image" content={image}/>
      <meta name="twitter:image:alt" content="Green play symbol next to a wallet on a dark desk"/>
    </> : <meta name="robots" content="noindex, nofollow"/>}
    {home && <script type="application/ld+json">{raw(JSON.stringify({
      '@context': 'https://schema.org',
      '@type': 'WebSite',
      name: 'Nepocore Rewards',
      alternateName: 'Nepocore',
      url: props.origin + '/',
      description: searchDescription,
      inLanguage: 'en',
      publisher: { '@type': 'Organization', name: 'Nepocore Rewards', url: props.origin + '/' }
    }).replaceAll('<', '\\u003c'))}</script>}
    <link rel="stylesheet" href="/layout.css?v=admin-queue-20261201"/></head>
    <body class={home ? 'home' : props.path === '/admin' || props.path.startsWith('/admin/') ? 'admin-ui' : undefined}><a href="#main" class="skip">Skip to content</a>
    {props.path === '/' ? <header class="site-header rewards-header"><div class="frame top">
      <a class="brand" href="/"><span aria-hidden="true" class="mark"/>{props.name} Rewards</a>
      <nav aria-label="Main navigation">
        <a href={rewardsGuidePath}>How it works</a>
        <a href="#wallet-guide">Wallet</a>
        <a href="/contact">Help</a>
      </nav>
      <a class="header-login" href="/login">Log in</a>
    </div></header> : <header class="site-header"><div class="frame top"><a class="brand" href={props.member ? '/dashboard' : '/'}><span aria-hidden="true" class="mark"/>{props.name}</a>
      {props.member
        ? <div class="header-links"><a class="balance" href="/wallet">{props.available === undefined ? 'Wallet' : points(props.available)}</a><a href="/profile">Profile</a></div>
        : <div class="header-links"><a class="header-login" href="/login" aria-current={props.path === '/login' ? 'page' : undefined}>Log in</a><a class="button small" href="/signup" aria-current={props.path === '/signup' ? 'page' : undefined}>Sign up</a></div>}
    </div></header>}
    <div class="frame site-workspace">
      <nav aria-label={props.member ? 'Account' : 'Explore Nepocore'} class={props.member ? "portal-rail desktop-member-nav" : "portal-rail"}>
        {links.map(([href, text, icon]) => <a href={href} aria-current={active(href) ? 'page' : undefined} title={text}><WorkflowIcon kind={icon}/><span class="rail-label">{text}</span></a>)}
      </nav>
      {props.member && <nav aria-label="Mobile account" class="portal-rail mobile-member-nav">
        {mobileMemberLinks.map(([href, name, icon]) => <a href={href}
          aria-current={active(href) ? 'page' : href === '/ads' && props.path === '/dashboard' ? 'location' : undefined}>
          <WorkflowIcon kind={icon}/><span class="rail-label">{name}</span></a>)}
      </nav>}
      <main id="main" class={'screen screen-' + layout}>
        {showAccountTabs && <nav class="section-tabs" aria-label="Account pages">{accountTabs.map(([href, text]) => <a href={href} aria-current={href === props.path ? 'page' : undefined}>{text}</a>)}</nav>}
        {auth ? <div class="auth-shell"><aside class="auth-art" aria-hidden="true"><img src="/rewards-player.webp" width="960" height="640" loading="lazy" decoding="async" alt=""/></aside><div class="auth-content">{props.children}</div></div> : props.children}
      </main>
    </div>
    <footer class="frame site-footer portal-footer">
      <a class="brand footer-brand" href="/"><span aria-hidden="true" class="mark"/>{props.name}</a>
      <nav aria-label="Site information"><a href={rewardsGuidePath} aria-current={props.path === rewardsGuidePath ? 'page' : undefined}>{rewardsGuideTitle}</a>{Object.entries(policies).map(([path,[title]]) => <a href={'/'+path} aria-current={props.path === '/'+path ? 'page' : undefined}>{title}</a>)}</nav>
    </footer></body>
  </html>;
}

export function Hero({ accountOpen }: { accountOpen: boolean }) {
  return <>
    <section class="rewards-intro" aria-labelledby="home-title">
      <div class="rewards-copy">
        <h1 id="home-title">Ad rewards. <em>From points to payouts.</em></h1>
        <p>Earn points for eligible ad views once campaigns launch. See how points are verified and how withdrawals work.</p>
        <p class="rewards-status">Ad campaigns are coming soon.</p>
        <div class="rewards-actions">
          <a class="button" href={rewardsGuidePath}>See how rewards work</a>
          {accountOpen && <a class="text-link" href="/signup">Create an account</a>}
        </div>
      </div>
      <div class="campaign-art" aria-hidden="true"><img class="campaign-photo" src={campaignImagePath} width="960" height="640" fetchpriority="high" alt=""/></div>
    </section>
    <section class="rewards-shortcuts" aria-label="Explore Nepocore">
      <a href={rewardsGuidePath + "#earning"}><WorkflowIcon kind="play"/><div><strong>Watch ads</strong><span>Ads are coming</span></div><span aria-hidden="true">→</span></a>
      <a href="#wallet-guide"><WorkflowIcon kind="wallet"/><div><strong>Track rewards</strong><span>See how balances work</span></div><span aria-hidden="true">→</span></a>
      <a href={rewardsGuidePath + "#payouts"}><WorkflowIcon kind="check"/><div><strong>Withdraw</strong><span>Explore payout methods</span></div><span aria-hidden="true">→</span></a>
    </section>
    <section id="how-it-works" class="reward-guide">
      <h2>From ad to wallet</h2>
      <ol>
        <li><div><h3>Choose a campaign</h3><p>Check which ads are available and what each one requires.</p></div><a href="/advertising-policy">Ad policy</a></li>
        <li><div><h3>Complete the view</h3><p>The provider checks the view against the campaign rules.</p></div></li>
        <li><div><h3>Track your rewards</h3><p>See credited rewards and withdrawal requests in your wallet.</p></div></li>
      </ol>
    </section>
      <section id="wallet-guide" class="wallet-guide" aria-labelledby="status-title">
        <div class="wallet-guide-header">
          <WorkflowIcon kind="wallet"/>
          <div><h2 id="status-title">Inside your wallet</h2><p>What each status means</p></div>
        </div>
        <div class="wallet-guide-rows">
          <details name="wallet-status" open><summary><span>Pending</span><span>Under review</span></summary><p>The provider is checking that the ad view met the campaign rules.</p></details>
          <details name="wallet-status"><summary><span>Available</span><span>In your balance</span></summary><p>These funds can be requested when an eligible payout option is available to you.</p></details>
          <details name="wallet-status"><summary><span>Paid</span><span>In your history</span></summary><p>A withdrawal shows as paid once the completed transfer is recorded.</p></details>
        </div>
        <a class="tile-link" href="/reward-policy">Read the reward policy <span aria-hidden="true">↗</span></a>
      </section>
    <section id="faq" class="reward-guide"><h2>Questions</h2><div class="question-panel">
      <details><summary>Is Nepocore free to join?</summary><p>Yes. Creating an account is free.</p></details>
      <details><summary>Can I earn money watching ads right now?</summary><p>Ad campaigns are coming soon. When a campaign is available in your country, you can check its requirements on Watch Ads. The provider must verify your view before Nepocore can credit a reward.</p></details>
      <details><summary>Where can I earn rewards?</summary><p>Campaigns and withdrawal options vary by country.</p></details>
      <details><summary>What are Nepocore points worth?</summary><p>1,000 points equal $1 USD. Withdrawals depend on supported payout options and the minimum shown in your account.</p></details>
      <details><summary>When can I withdraw?</summary><p>You can request a withdrawal from your available balance when an eligible payout option is offered.</p></details>
      <a class="text-link" href="/contact">Contact support <span aria-hidden="true">↗</span></a>
    </div></section>
  </>;
}

const countryNames = new Intl.DisplayNames(['en'], { type: 'region' });
const payoutNames: Record<string, string> = { esewa: 'eSewa', khalti: 'Khalti', bank: 'Bank transfer' };

export function RewardsGuide({ payouts = [], minimum }: {
  payouts?: { country: string; method: string }[]; minimum?: number;
}) {
  return <>
    <h1>How rewards work</h1>
    <p>Join Nepocore Rewards for free. When eligible ads become available, you can earn points for views that the ad provider verifies.</p>
    <div class="page-actions"><a class="button" href="#payouts">Explore payout methods</a><a class="tile-link" href="/reward-policy">Read the reward policy</a></div>
    <section class="card" id="earning">
      <h2>How do I earn points?</h2>
      <ol>
        <li>Open Watch Ads to check for campaigns available in your country.</li>
        <li>Read the campaign’s viewing requirements and complete an eligible view.</li>
        <li>Check your wallet for the reward and its verification status.</li>
      </ol>
      <p>Ad campaigns are coming soon. Review the <a class="tile-link" href="/advertising-policy">advertising policy</a> for eligibility rules.</p>
    </section>
    <section class="card">
      <h2>What are Nepocore points worth?</h2>
      <p><strong>1,000 points = $1 USD.</strong> For example, 2,500 points equal $2.50 USD and 5,000 points equal $5 USD.</p>
      <dl>
        <dt>Pending</dt><dd>The reward is under review.</dd>
        <dt>Available</dt><dd>The points count toward your withdrawal balance.</dd>
        <dt>Reversed</dt><dd>The provider reversed the reward and the points are unavailable.</dd>
      </dl>
    </section>
    <section class="card" id="payouts">
      <h2>How do withdrawals work?</h2>
      <p>Withdrawals use available points and depend on your account country. You can upload a receiving QR code or enter account details where supported.</p>
      {payouts.length > 0 && minimum !== undefined ? <table>
        <caption>Current payout availability</caption>
        <thead><tr><th scope="col">Country</th><th scope="col">Method</th><th scope="col">Minimum</th></tr></thead>
        <tbody>{payouts.map(({ country, method }) => <tr>
          <td>{countryNames.of(country) ?? country}</td><td>{payoutNames[method] ?? method}</td>
          <td>{points(minimum)} ({money(minimum)} USD)</td>
        </tr>)}</tbody>
      </table> : <p>Public payout availability is currently unavailable. Sign in to check your account or contact support about payout terms.</p>}
      <dl>
        <dt>Under review</dt><dd>Your points are reserved while Nepocore reviews the request.</dd>
        <dt>Approved</dt><dd>The request passed review and is waiting for payment.</dd>
        <dt>Paid</dt><dd>Nepocore recorded the completed transfer.</dd>
        <dt>Declined</dt><dd>The reserved points were returned to your available balance.</dd>
      </dl>
      <p>For help with a withdrawal or to ask about fees, <a class="tile-link" href="/contact?topic=withdrawal">contact support</a>. Include the reference ID from Activity if you have one.</p>
    </section>
  </>;
}

export function BalanceCard({ available, pending, minimum }: { available: number; pending: number; minimum: number | null }) {
  const target = minimum && minimum > 0 ? minimum : null;
  const remaining = target === null ? 0 : Math.max(0, target - available);
  return <section class="card member-balance" aria-labelledby="member-balance-title">
    <div class="member-balance-top"><div>
      <h2 id="member-balance-title">Available balance</h2>
      <strong>{points(available)}</strong><span class="balance-equivalent">{money(available)} USD equivalent</span>
    </div><WorkflowIcon kind="wallet"/></div>
    <dl><dt>Pending review</dt><dd>{points(pending)}</dd></dl>
    {target !== null && <div class="balance-progress">
      <label for="payout-progress">Withdrawal minimum <strong>{points(target)}</strong></label>
      <progress id="payout-progress" value={Math.max(0, Math.min(available, target))} max={target}/>
      <p>{remaining ? points(remaining) + ' to reach the minimum' : 'Minimum reached. Check which payout options are available to you.'}</p>
    </div>}
    <div class="page-actions"><a class="button" href="/withdraw">Withdrawal options</a><a class="tile-link" href="/transactions">View activity</a></div>
  </section>;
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

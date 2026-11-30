# Nepocore Rewards

A mobile-first site for opt-in video campaigns, a USD wallet and manual withdrawal review. The application uses TypeScript, Hono, Cloudflare Workers and Supabase Auth/PostgreSQL. Adscend Media is an onboarding candidate. The webhook returns HTTP 503 while its adapter is disabled. A fresh database starts with zero campaigns and zero available payout methods.

## Local checks

Use Node 24 and npm. From the repository root run:

```sh
npm ci
npm run lint
npm run typecheck
npm test
npm run test:db
npm run build
npm run dev
```

The database suite applies the migration in an ephemeral PostgreSQL engine with test fixtures. It does not connect to a hosted database. Public pages also run without credentials. For account flows, use a dedicated Supabase test project and put local values in `.dev.vars`.

## Supabase setup

1. Apply the migration in `supabase/migrations`. A dedicated Supabase project is preferred. The deployment supports the shared portfolio project through namespaced application tables and a signup trigger scoped to rewards registrations.
2. Enable email confirmations, disable anonymous sign-in and use a production SMTP provider. Set the Site URL and approved redirects to the intended HTTPS origin. For a shared project, preserve its Site URL and email template and allow the rewards origin plus `/auth/confirm` for PKCE. For a dedicated project, the template can instead link to `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}`. Enable Turnstile in Supabase Auth and supply the Turnstile **secret** there. Set the site key in the Worker.
3. Set short access-token expiry and enable TOTP. Create and verify the first administrator account, then use the Supabase SQL editor to grant it administrator access using its verified user ID.

```sql
insert into public.nepocore_user_roles (user_id, role)
values ('ADMIN_USER_UUID', 'admin');
```

4. Log in and enroll a TOTP authenticator through the admin page. Financial and administrative actions require a verified account, an active admin role and a TOTP challenge within the past 15 minutes.
5. Configure captcha, SMTP, rate limits and logging in the staging project and verify account confirmation, login, role denial, TOTP enrollment and account suspension before domain cutover.

## Cloudflare deployment

The legacy site is served from a static Pages build. Deploy this application as a Worker and verify it on a staging hostname before moving `nepocore.com` to it. Set `SITE_ORIGIN`, `SITE_NAME` and `TURNSTILE_SITE_KEY` in Worker configuration for the applicable environment. Keep the Supabase URL, publishable key and backend secret in Worker secrets. Also configure `CONTACT_EMAIL` and a Base64-encoded 32-byte `DESTINATION_KEY` for AES-GCM encryption. Keep the encryption key stable while open withdrawal requests exist. Restrict dashboard and CI access to those who administer the funds.

Deploy with Wrangler from an authenticated account after setting the target. Run the staging smoke checks in [PRODUCTION_READINESS.md](PRODUCTION_READINESS.md). Point the domain to the Worker after verifying routing, TLS, OAuth-free email confirmation and the approved launch settings. Update the existing Pages integration at cutover so it does not build new Worker commits as static Pages deployments.

## Provider onboarding

- Collect written approval for the precise website origin, cash rewards for video views, operator country and each allowed viewing country.
- Obtain the official web integration and sandbox. Confirm authenticated server verifications, required timestamps, campaign and user mapping, event IDs, settlement, reversal and retry semantics.
- Implement its protocol in the adapter. Pass only authenticated, normalized events to `nepocore_record_ad_event`. Verify the provider event timestamp and session linkage before recording it. For out-of-order events, use the provider's retry or reconciliation process. Test both before launch.
- Activate individually approved campaigns and countries only once the integration passes real provider sandbox tests. Pausing blocks new inventory and pending credits. Previously recorded pending credits can still settle or reverse.

## Wallet and payouts

Balances are derived from signed integer-cent ledger movements. A withdrawal locks the wallet row, checks the live settings and available balance, and reserves funds atomically. The reviewer approves the request, retrieves audited payout instructions, pays externally and records the unique external payment reference. Rejection releases reserved funds. Closing a withdrawal clears its encrypted destination. A reversal after settlement debits available funds. Negative available balances block further withdrawals.

Use an isolated staging database and a written launch runbook to test payment reconciliation and destination deletion. Reconcile pending and approved requests against the external payment log before retrying a manual payment. Live payout options may be enabled only after country, legal and provider requirements are settled.

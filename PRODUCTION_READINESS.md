# Production readiness

| Item | Status |
| --- | --- |
| Video inventory and verified callbacks | Disabled pending written approval and documented provider protocol |
| Live payout destinations and withdrawals | Disabled pending approved country/payment combinations, minimum, processing terms and test payments |
| Hosted account flow | Requires the migration, compatible shared Auth settings or a dedicated Supabase project, Turnstile, email and verified admin enrollment |
| Legal and operating policies | Confirm legal identity, support contact, minimum age, supported countries, privacy retention and settlement terms before opening registration |
| Cloudflare domain cutover | Requires a verified staging Worker and migration of the current Pages domain |
| Live callback validity and replay tests | Requires the provider sandbox. Current HTTP tests verify safe rejection while disabled. The local database suite covers trusted-event idempotency and reversals. |
| Manual payout operations | Use a named payment reviewer. Define payment references, processing time, fees, withdrawal notifications and retention before enabling payouts. |

## Visual and functional QA

- Phone at 360 and 390 px. Check sticky navigation, form focus, wallet amounts, empty ads and scrollable ledger tables.
- Desktop at 1280 and 1440 px. Check navigation, record tables, admin forms and keyboard focus.
- Check keyboard-only navigation, zoom, reduced-motion settings and status messages.
- On the staging host, verify email confirmation, logout, account isolation, TOTP expiry and admin-only pages.
- When integrations are approved, verify opt-in ads, invalid and duplicated callbacks, delayed events, reversal after payment, pending withdrawals and controlled payout retries.

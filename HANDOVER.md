# Paybacker handover · 15 December 2026

Paul requested a broad product and design review, then prioritised removing bank connections, Yapily and Money Hub. He chose a tested pull request for his own release and requested a follow-up on all 937 outstanding lint errors. [PR #634](https://github.com/airpau/lifeadmin-ai/pull/634) contains both rounds. Work is on `codex/paybacker-review-december`, based on `cf2b4870`. Production services, stored articles, credentials and customer data were left unchanged.

## What changed

- The app centres on manually tracked bills, optional email scans, documents, complaints and renewals. Pricing, onboarding, settings, alerts, assistant tools, customer messaging and public discovery files reflect that set of features.
- The proxy closes the retired routes before authentication. Old bookmarks redirect, old API clients receive 410 and 13 Vercel schedules are removed. The old provider implementation remains behind the gate. Historical records are retained for account export and deletion. Existing spreadsheet users can disconnect. Pro CSV downloads cover tracked bills and disputes.
- Redesigned the homepage and mobile navigation, added an interactive sample bill and improved the case checker, dashboard, form errors, keyboard controls and password recovery. Draft complaint details stay in the current tab for up to 30 minutes. No account reference is copied to signup.
- Fixed renewal arithmetic, channel-specific digest limits, legacy plan lookup, legislation XML extraction, archive credential filtering and the concurrent request counter. Updated the standalone agent server and the local MCP package.

## Lint and reliability follow-up

- Cleared all 937 source errors and 246 warnings, plus the findings in the other packages and scripts. Updated React effects, API input checks, Supabase and billing types, model output parsing and error handling. Replaced the remaining source lint suppressions. No lint rule was weakened. Only generated package `dist` folders were added to the ignore list. The original inactive homepage TSX is preserved verbatim in `docs/legacy-homepage-reference.md`.
- Restored three dormant compliance suites using local fixtures. The inline statute check now uses the existing legislation reader. Failed lookups and mismatched sections leave the reference stale. Content changes go to review. The B2B test verifies metering and a free replay.
- Fixed IMAP search criteria, stopped Stripe setup on product lookup failures, and made both finance tools count tracked bills due over seven UK calendar days. This avoids the retired payments table. The older `apply_migration.ts` script is a local preview only.
- The browser extension builds and its UI was exercised with fixtures. Keep it out of the release. It still needs a registered OAuth client and the missing `/api/auth/extension` and `/api/extension/*` backends.

## Verification

- Root `npm run lint -- --no-inline-config` passed with zero errors and zero warnings. `npm run lint` now fails on warnings. `npm run typecheck` covers the application and separate test configuration. Both passed.
- `LIVE_LEGISLATION=1 npm test` passed 659 tests with zero skipped, including the public UK legislation XML check. Standard `npm test` leaves that check off. The tests for historical bank code use mocks.
- `PLAYWRIGHT_CHANNEL=chrome npm run test:browser -- --workers=1` built the production app and passed 17 tests with local fixtures. The sweep covers 188 public routes and feeds, 127 protected or retired routes, authentication, manual bills, case drafts and mobile accessibility. Ports 3567 and 54329 must be free. The test build contains dummy configuration. Rebuild in the release environment.
- `npm run build` passed independently in `agent-server`, `extension`, `mcp-server` and `packages/paybacker-mcp`. Install dependencies with `npm ci` in the root and in each package before reproducing these checks.
- Applied the new migration twice on disposable PostgreSQL 17. Eight concurrent clients recorded 200 increments with no loss. Verified role restrictions. Hosted Supabase was inspected read-only. Real customer logins, mailbox authorisation, payments, outbound notifications and production integration checks remain outstanding.

## Release sequence for Paul

1. Review this PR, especially the changes to paid feature descriptions, legacy data access, notifications and public policy text. Recheck pending PRs touching plan limits or restoring retired functionality.
2. Review the targeted `supabase/migrations/20261215145520_restrict_server_counters.sql` migration against the target schema. The existing project already has the counter RPC. Apply and record this migration during the release. Avoid replaying unrelated migrations.
3. Merge and release the reviewed GitHub revision through the normal production process. Include the separate agent service and rebuild any locally installed MCP clients. Until the web release, the existing production schedules can still run.
4. Verify a new account can track a bill without connections, test optional inbox OAuth and recovery with a controlled account, and check paid access and notification preferences. Verify obsolete dashboards redirect and the old callbacks and scheduled endpoints return 410. Check that the retired schedules are absent from Vercel and any external scheduler.
5. Confirm provider-side access and pending consent revocations with the account owner before removing obsolete secrets. Do not purge historic records or re-enable bank sync. Lunch Flow has [paused new Platform apps](https://www.lunchflow.app/docs/api/platform-api-overview). No new provider or personal account key was connected.

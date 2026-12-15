# Paybacker handover · 15 December 2026

Paul requested a broad product and design review, then prioritised removing bank connections, Yapily and Money Hub. He chose a tested pull request for his own release. Work is on `codex/paybacker-review-december`, based on `cf2b4870`. Production services, stored articles, credentials and customer data were left unchanged.

## What changed

- The app centres on manually tracked bills, optional email scans, documents, complaints and renewals. Pricing, onboarding, settings, alerts, assistant tools, customer messaging and public discovery files reflect that set of features.
- The proxy closes the retired routes before authentication. Old bookmarks redirect, old API clients receive 410 and 13 Vercel schedules are removed. The old provider implementation remains behind the gate. Historical records are retained for account export and deletion. Existing spreadsheet users can disconnect. Pro CSV downloads cover tracked bills and disputes.
- Redesigned the homepage and mobile navigation, added an interactive sample bill and improved the case checker, dashboard, form errors, keyboard controls and password recovery. Draft complaint details stay in the current tab for up to 30 minutes. No account reference is copied to signup.
- Fixed renewal arithmetic, channel-specific digest limits, legacy plan lookup, legislation XML extraction, archive credential filtering and the concurrent request counter. Updated the standalone agent server and the local MCP package.

## Verification

- `npm ci`, `npm run typecheck` and a production Next build. `LIVE_LEGISLATION=1 npm test` passed all 648 tests including the public UK legislation check. Standard `npm test` leaves the network check off.
- `PLAYWRIGHT_CHANNEL=chrome npm run test:browser -- --workers=1` builds and starts the app with local fixtures. Ports 3567 and 54329 must be free. The test build contains dummy configuration. Rebuild in the release environment. All 17 tests passed. They exercise public routes, discovery files, dashboard gates, authentication, manual bills, case drafts and mobile accessibility.
- The agent server and MCP package each passed `npm ci` and `npm run build` from their own directories. The new migration was exercised twice on disposable PostgreSQL 17. Eight concurrent clients produced 200 increments without loss.
- Source ESLint still reports 937 errors and 246 warnings, down from 1,017 and 276. The browser and unit test directories lint cleanly. Hosted Supabase was inspected read-only. Real customer logins, mailbox authorisation, payments, outbound notifications and the full set of production integrations remain unverified.

## Release sequence for Paul

1. Review this PR, especially the changes to paid feature descriptions, legacy data access, notifications and public policy text. Recheck pending PRs touching plan limits or restoring retired functionality.
2. Review the targeted `supabase/migrations/20261215145520_restrict_server_counters.sql` migration against the target schema. The existing project already has the counter RPC. Apply and record this migration during the release. Avoid replaying unrelated migrations.
3. Merge and release the reviewed GitHub revision through the normal production process. Include the separate agent service and rebuild any locally installed MCP clients. Until the web release, the existing production schedules can still run.
4. Verify a new account can track a bill without connections, test optional inbox OAuth and recovery with a controlled account, and check paid access and notification preferences. Verify obsolete dashboards redirect and the old callbacks and scheduled endpoints return 410. Check that the retired schedules are absent from Vercel and any external scheduler.
5. Confirm provider-side access and pending consent revocations with the account owner before removing obsolete secrets. Do not purge historic records or re-enable bank sync. Lunch Flow has [paused new Platform apps](https://www.lunchflow.app/docs/api/platform-api-overview). No new provider or personal account key was connected.

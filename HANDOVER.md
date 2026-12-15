# Paybacker handover · 15 December 2026

Paul asked for stronger email-based subscription tracking, Pocket Agent, alerting and a review of real use after the previous production release.

## Release status

PR #634 was merged and released as `4af1401c`. It removed bank setup and the 13 retired schedules and cleared the old lint backlog. The migration from `20261215145520_restrict_server_counters.sql` is already recorded on the hosted database under version `20261215172036`. Do not replay it.

The follow-up is on `codex/email-first-paybacker` for review. No production data, environment variables or schedules changed in this follow-up. There is no new database migration. The hosted schema was inspected read-only. Keep the private traffic report and account counts outside Git.

## Changes in this branch

- Gmail, Outlook and IMAP share a member-initiated scan with one usage check across inboxes. Check the active connection again before saving. Preserve previously dismissed findings. Retain the last complete scan cursor on partial results.
- Only well-supported, recurring GBP charges from a requested scan can create tracked bills. Uncertain, conflicting and cancellation evidence stays available for review. Opening a dashboard or briefing cannot start a scan. Scheduled scans only stage findings.
- Setup, profile and overview link to the same scanner. Members can inspect evidence, dismiss a finding, add or edit a bill, see what is due and download a single calendar reminder. Contract Vault uses UK calendar dates, counts linked records once and converts billing cycles to monthly equivalents.
- Pocket Agent includes an on-demand 7-day or 30-day briefing. Alert settings share a single interface. Mutes use the stored calendar date and end at 00:00 UTC. Chat reads are scoped to the signed-in member. Bulk alert changes do not grant marketing consent. Optional newsletter and digest options stay hidden when their profile columns are absent.
- Updated plan and product pages to describe on-demand usage. The leading guides open the corresponding consumer checks. The PostHog browser integration records the first consented view and tracks actions using a random browser identifier. It drops free text, account IDs, email addresses and query strings. Browser counts before and after this change have different coverage.

## Verification

- `npm run lint -- --no-inline-config` and `npm run typecheck` cover the full app and test sources.
- `LIVE_LEGISLATION=1 npm test` passed 699 tests with no skips.
- `PLAYWRIGHT_CHANNEL=chrome npm run test:browser -- --workers=1` built the production app against loopback fixtures and passed 22 tests, including 188 public routes, 127 protected or retired routes, consent, mixed scan results, evidence review, renewals, preferences and mobile accessibility. The test build uses dummy credentials.
- Provider calls, sessions, trial checks, scans and deliveries were exercised with fixtures. No live mailbox, real payment or outbound delivery was used to test this branch.

## Next steps for release

1. Review the GitHub PR and preview. Before enabling delivery, validate Gmail, Outlook and IMAP authorisation and reconnection on controlled accounts. Confirm an ambiguous receipt stays in review and a repeat scan creates no duplicate. Check muted and opted-out channels with test recipients.
2. Merge and release the reviewed revision through the normal GitHub process. Confirm a manual bill works without an inbox and check a consented first page view in the correct analytics project.
3. The Vercel scheduler was separately paused on 28 October. Keep it paused. Do not turn on all 60 configured jobs. A separate delivery rollout needs a review of each intended job, its limits, recipients and consent controls. The manual scanner, briefing and local calendar downloads work independently.
4. Keep retired bank providers disconnected. Do not purge historical data, restore obsolete schedules, restart the legacy Railway agent server or distribute the unfinished browser extension. No replacement bank service or personal connector credentials are needed for this work.

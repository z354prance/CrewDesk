# Crewdesk improvement roadmap

Updated November 5, 2026.

## Implemented in the first batch

- Password verification uses asynchronous scrypt, with at most eight checks in flight. Login reloads account state afterward so concurrent failures still enforce lockouts.
- API requests time out and explain interrupted saves without automatically retrying a write. Malformed successful responses are reported.
- Regression checks cover concurrent lockouts, interrupted requests, and an older database's role and sharing upgrades.
- Optional helper discovery handles missing Unix tools on Windows. Temporary test servers are stopped before their databases are removed.

## Implemented in the second batch

- Recovered drafts retain their original base revision so server conflict checks protect newer edits.
- Loading another writer's version preserves the local draft; overwriting shared notes asks for confirmation.
- Draft keys are specific to the signed-in account. Old unscoped drafts are retained but not automatically displayed because they cannot be attributed safely.
- Scope changes preserve dirty drafts; local storage failures are visible; edits typed during a save remain in the editor.

## Implemented in the third batch

- An attendance record's **How this is calculated** explains both percentage modes, configured scheduled hours, holiday deductions, pre-planned deductions, future entries and each counted entry.
- Nonpositive denominators are explained rather than presenting a zero without context. No attendance calculation rules or permissions changed.
- Messages displays live-connection status and a manual refresh action after interruption or when live updates are unsupported. Existing automatic catch-up remains in place; stale stream callbacks cannot mark a stopped connection live.

## Implemented in the fourth batch

- Password creation, self-service changes, temporary resets and recovery now use bounded asynchronous scrypt, sharing the eight-job limit with password verification. Existing password hashes remain compatible.
- Setup and signup repeat uniqueness checks after hashing. Recovery codes are rechecked within the write transaction; only one overlapping use succeeds.
- Authenticated writes recheck the current session, account, target and permissions after password preparation. Sign-out, account changes or lost team-management access prevent the pending write.
- Password derivation happens before transactions; database transactions remain synchronous and brief.
- Regression checks cover overlapping setup, signup, self-service changes, recovery, revoked management access, sign-out, job limits and continued health responses.

## Implemented in the fifth batch

- Fixed an existing privacy edge case: promoting a participant to admin now denies their former team notes and 1x1s, including thread lists, lookup, unread counts and search.

## Implemented in the sixth batch

- On-demand backup downloads include a versioned manifest with the app version, counts, payload sizes and SHA-256 checksums. It explicitly records the excluded encryption key and the remote-only file count.
- Manifest-bearing imports verify all payloads before copying them and reject damaged, missing, duplicated or unlisted members. Legacy backups remain accepted; content-addressed legacy attachments are checked where possible.
- The Health restore check verifies referenced local picture and file bytes, not only their presence, without exposing names or content. Hashing streams asynchronously.
- A complete download/import/restart test verifies restored file contents on a second isolated installation. Damage, missing pictures, same-size corruption, malformed inventories and legacy compatibility are covered. The full suite passed 343 tests with two skipped.
- Encryption keys and remote-only files retain their existing separate recovery requirements. Nightly/off-site archive formats remain unchanged.

## Implemented in the seventh batch

- Added SQL fixtures representing schemas before director roles and before departments.
- Each fixture upgrades, then starts twice more, checking historical attendance, account sign-in, team ownership, mapped sharing levels, director access, admin exclusion, indexes and foreign-key integrity.
- Inline historical pictures migrate to content-addressed storage once; their bytes and record counts remain unchanged on later starts. Notes written after upgrading survive restarts.
- These are representative schema fixtures, not copies of production databases. No production data or schema was modified in this batch. The full suite passed 345 tests with two skipped from the new workspace.

## Final implementation round

- Handoffs collect completed work, remaining work, blockers, reason and the next owner; details are retained in the existing timeline format.
- A reproducible isolated benchmark found repeated attendance scans: grouping once reduced the 1,000-person/20,000-entry team median from 1505.86 ms to 42.65 ms. Search and Home requests were below 2 ms median; backup download was about 27 ms in that fixture. These are local synthetic measurements, not production guarantees.
- Demo data is excluded. Synthetic data exists only in temporary tests and benchmarks.

## Changes after review (crewdesk123, Nov 6, 2026)

- Kept: Catch up, reworked into its own page (sidebar, under Home) with a preview of each new message, note and 1x1. It reads only existing endpoints and marks nothing read.
- Kept: structured Website build handoffs, the attendance breakdown (reworked), the Team notes draft fixes, the admin-promotion privacy fix, and the password, backup and upgrade work.
- Removed: the page toolbar (Activity alerts, Your access, Recover note, safe reload), the schedule publish review and coverage minimums, the "Who can see this?" panels, personal-note revisions and local recovery copies, and the GitHub Actions workflow. The time zone moved to the bottom of the sidebar.

## Operational completion

Code and tests must pass before publication. Deployment preflight reached the configured server, but `sudo -n true` returned “a password is required.” The owner must enter the server password through script 11 for the live install. No password is stored or requested in chat.

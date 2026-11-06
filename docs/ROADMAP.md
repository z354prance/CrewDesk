# Crewdesk improvement roadmap

Updated November 5, 2026.

## Implemented in the first batch

- GitHub Actions runs the dependency-free Node 24 suite on pushes and pull requests.
- Password verification uses asynchronous scrypt, with at most eight checks in flight. Login reloads account state afterward so concurrent failures still enforce lockouts.
- Dialogs keep keyboard focus inside, have accessible names, and restore focus when closed. Escape in a confirmation closes only that confirmation.
- API requests time out and explain interrupted saves without automatically retrying a write. Malformed successful responses are reported.
- Regression checks cover concurrent lockouts, interrupted requests, and an older database's role and sharing upgrades.
- Optional helper discovery handles missing Unix tools on Windows. Temporary test servers are stopped before their databases are removed.

## Implemented in the second batch

- Schedule publication opens a read-only review of changed people, days, shifts and blocks, with the team time zone and warnings for shifts on days with recorded time off.
- A preview token rejects publication if the reviewed plan, published schedule, roster, time off or relevant settings changed. Older clients can still publish without a token for compatibility.
- Recovered drafts retain their original base revision so server conflict checks protect newer edits.
- Loading another writer's version preserves the local draft; overwriting shared notes asks for confirmation.
- Draft keys are specific to the signed-in account. Old unscoped drafts are retained but not automatically displayed because they cannot be attributed safely.
- Scope changes preserve dirty drafts; local storage failures are visible; edits typed during a save remain in the editor.
- Desktop, 390 px phone layout, light/dark preview, and dialog keyboard wrapping were checked in the browser with synthetic data.

## Implemented in the third batch

- An attendance record's **How this is calculated** explains both percentage modes, configured scheduled hours, holiday deductions, pre-planned deductions, future entries and each counted entry.
- Nonpositive denominators are explained rather than presenting a zero without context. No attendance calculation rules or permissions changed.
- Messages displays live-connection status and a manual refresh action after interruption or when live updates are unsupported. Existing automatic catch-up remains in place; stale stream callbacks cannot mark a stopped connection live.
- Browser verification covered the attendance dialog at desktop and 390 px widths, both themes, plus a real stop/restart of the isolated preview to verify reconnecting and connected states. The full suite passed 329 tests with two skipped.

## Implemented in the fourth batch

- Password creation, self-service changes, temporary resets and recovery now use bounded asynchronous scrypt, sharing the eight-job limit with password verification. Existing password hashes remain compatible.
- Setup and signup repeat uniqueness checks after hashing. Recovery codes are rechecked within the write transaction; only one overlapping use succeeds.
- Authenticated writes recheck the current session, account, target and permissions after password preparation. Sign-out, account changes or lost team-management access prevent the pending write.
- Password derivation happens before transactions; database transactions remain synchronous and brief.
- Regression checks cover overlapping setup, signup, self-service changes, recovery, revoked management access, sign-out, job limits and continued health responses.

## Implemented in the fifth batch

- 1x1s show their current named readers and writer using the existing permission rules. Department moves immediately change the director shown; a replacement manager does not inherit the old writer's thread.
- Chats show current members, retention, membership behavior and separate attachment-access rules. Team notes explain membership, sharing and writing rights; Files avoids claiming every folder is visible to everyone.
- Fixed an existing privacy edge case: promoting a participant to admin now denies their former team notes and 1x1s, including thread lists, lookup, unread counts and search.
- Verified the named audiences and department changes in API tests, and the new dialogs in the browser at desktop/phone widths and in both themes. The full suite passed 339 tests with two skipped.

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

- Safe update detection offers an explicit reload and blocks it when unsaved fields or composer changes are present. It never forces a reload.
- Personal notes and day notes keep account/note-specific local recovery copies; personal-note saves carry revisions and reject stale edits without overwriting the saved note.
- Your access explains home/extra membership, manager/director rights, shares and expiry, including notes shared through an agent's manager. File and 1x1 permissions remain separate.
- Catch up summarizes current authorized unread activity, schedule notices and assigned handoffs. It does not mark anything read.
- Message activity alerts support immediate, hourly in-app summaries while open, or mentions only. Mentions remain immediate. Calendar reminders are independent.
- Handoffs collect completed work, remaining work, blockers, reason and the next owner; details are retained in the existing timeline format.
- Coverage minimums are configurable per team and start disabled, as requested. They check scheduled headcount in half-hour periods Monday–Friday during configured team-local hours. Breaks/time-off availability are explicitly separate checks.
- Existing Home setup guidance was verified. A common account-zone label supplements existing team-zone schedule labels.
- Four Home helpers were removed from the shared top-level namespace. The additional workflows live inside a private module scope.
- A reproducible isolated benchmark found repeated attendance scans: grouping once reduced the 1,000-person/20,000-entry team median from 1505.86 ms to 42.65 ms. Search and Home requests were below 2 ms median; backup download was about 27 ms in that fixture. These are local synthetic measurements, not production guarantees.
- `scripts/browser-workflows.mjs` provides repeatable host-browser automation for catch-up, preferences, access, note persistence, keyboard focus, coverage and publishing. It runs through the host browser tool against isolated data; Node CI runs the dependency-free API/unit tests. Accessibility names and keyboard focus were inspected; a separate NVDA/JAWS session was not run.
- Demo data is excluded. Synthetic data exists only in temporary tests and benchmarks.

## Validation

The complete Node suite passed 350 tests with two platform-specific tests skipped. Browser automation passed catch-up, preferences, access summaries, note persistence, keyboard focus, coverage setup and schedule publication. The structured handoff and real safe-update reload also passed in an isolated preview. Phone-width and dark-mode dialogs were visually checked.

## Operational completion

Code and tests must pass before publication. Deployment preflight reached the configured server, but `sudo -n true` returned “a password is required.” The owner must enter the server password through script 11 for the live install. No password is stored or requested in chat.

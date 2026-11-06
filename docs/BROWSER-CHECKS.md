# Repeatable browser checks

Use an isolated server created by tests/helpers.js or an equivalent dedicated temporary DATA_DIR. Never run the write workflows against production. The fixture needs the synthetic Team A roster from seed(), with Schedules enabled.

Sign in as tay, then import scripts/browser-workflows.mjs in the host browser runtime and pass the bound tab to runChecks(tab) and runScheduleCheck(tab). The functions use only the supported browser interface; no browser dependency is added to the application. They fail on missing controls, focus escaping the dialog, failed persistence, failed publication or captured console errors.

This round executed both routines successfully: catch-up, focus containment, preference save, access summary, note autosave/reload, schedule editing, coverage configuration, review and publication. The structured handoff was also submitted in the isolated browser and confirmed transferred to the next owner.

Check the same dialogs at 390 px width and in dark mode. Inspect the accessibility tree for headings, dialog names, input labels and button names. This is an accessibility-tree/keyboard audit, not a claim of testing NVDA or JAWS.

The real new-version banner appeared after the preview assets changed. Reload safely was selected on a clean page and the new asset version loaded. Unit tests separately verify that pending edits block that action, that reload is never automatic and that local recovery copies retain their original revision and account/note scope.

Node CI sets `TZ=America/Chicago` explicitly because the fixture clock and schedule assertions compare Chicago wall times in both the test process and its child servers. This avoids UTC runner differences.

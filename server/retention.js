'use strict';
// What CrewDesk keeps and for how long, for Admin › Storage & backups › What CrewDesk keeps. One list, so a company can
// answer "how long do you keep X?" without reading the code. The numbers mirror the constants in each module;
// tests/retention.test.js checks them against those files, so a change in one place fails until both agree.
// Only lengths of time and where to change them: never anything anyone wrote.

module.exports = function retention({ backupKeep }) {
  const b = backupKeep();
  return [
    { what: 'Attendance', keep: 'Until someone deletes it', note: 'The absent % only counts the last six months, but older entries stay on the record.' },
    { what: 'Team, department and Leadership notes, 1x1s, Shared notes', keep: 'Until someone deletes them', note: 'Deleted ones wait 30 days in a recycle bin (500 at most per place), then go for good.' },
    { what: 'Earlier versions of notes', keep: 'The newest 50 of each note', note: 'Team, department and Leadership notes, 1x1 days and Shared notes. Cleared 31 days after the note itself is gone.' },
    { what: 'Call recordings in 1x1s and CARE reviews', keep: '90 days from when they’re added', note: 'The notes and the review stay, with a line where the recording was. Recordings aren’t in backups. Pictures and pasted emails stay with the 1x1.' },
    { what: 'Files, Bulletin, Cards, Website builds, Crosstrain levels, Team pulse answers, your calendar and notes', keep: 'Until someone deletes them (Team pulse answers go only with their team)' },
    { what: 'Commitments', keep: '7 days after they’re done', note: 'Open ones stay until they’re done or removed. A removed one can be undone for a day.' },
    { what: 'Team tasks', keep: '30 days after they’re done', note: 'Open ones stay until they’re done or removed. A removed one can be undone for a day.' },
    { what: 'Your year in CrewDesk', keep: 'Only that you’ve closed it', note: 'The look back is worked out when it opens and never stored; CrewDesk keeps only a mark per year so it doesn’t show again.' },
    { what: 'Messages', keep: '30 days', note: 'Pinned messages stay until they’re unpinned. A deleted message can be undone for 10 minutes. A message sent later waits until its time (30 days ahead at most).' },
    { what: 'Team status history and its day notes', keep: '400 days' },
    { what: 'Agent metrics', keep: '365 days of weekly reports' },
    { what: 'Outage board', keep: '7, 14 or 30 days after an outage closes', note: 'Each department picks, in the Outage board’s settings. Outage summaries go with the outage.', change: 'Outage board settings' },
    { what: 'Schedule change history', keep: '400 days', note: 'What changed each time a week was published again, and who did it.' },
    { what: 'Checklists', keep: '190 days of ticks', note: 'A removed list or item can come back for 30 days.' },
    { what: 'The activity log', keep: '365 days', note: 'Includes each record’s change history.' },
    { what: 'Manager shadow log', keep: '366 days', note: 'What a shadow did and when; the team’s manager reads it.' },
    { what: 'Recently opened files', keep: '365 days' },
    { what: 'Games', keep: 'Never stored', note: 'Rooms live in memory and end when the room closes or CrewDesk restarts.' },
    { what: 'Sign-ins', keep: '12 hours at most', note: 'Signed out after 8 hours idle or 12 hours after signing in.' },
    { what: 'Nightly backups', keep: b.daily + ' daily, ' + b.weekly + ' weekly, ' + b.monthly + ' monthly', note: 'Off-site copies, when on, follow the same rule.', change: 'Health › Server settings' },
  ];
};

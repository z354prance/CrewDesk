'use strict';
// The alert sounds, by name, for calendar alerts, timers and Commitments. The sounds themselves are made in the browser
// from tones (playSound() in public/app-planner.js; no sound files), which keeps its own copy of this list as SOUND_NAMES;
// tests/static.test.js checks the two match. 'none' is Silent. New names go before 'beep' (the louder ones stay last).
module.exports = ['chime', 'bell', 'marimba', 'ping', 'doorbell', 'harp', 'kalimba', 'sonar', 'twinkle', 'cuckoo', 'gong', 'woodblock', 'fanfare', 'beep', 'digital', 'alarm', 'none'];

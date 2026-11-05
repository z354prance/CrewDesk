'use strict';
// A steady clock for the tests: today's date, at 10am in Chicago (the test servers' zone), however late the tests run. Loaded
// into the test process by helpers.js and into each test server with --require, both with the same offset, so neither a run
// just after midnight nor a weekend evening changes what "now" means. Timers still run in real time.
const OFF = +process.env.CREWDESK_CLOCK_OFFSET || 0;
if (OFF && !global.__crewdeskClock) {
  global.__crewdeskClock = true;
  const Real = Date;
  class FixedDate extends Real {
    constructor(...a) { if (a.length) super(...a); else super(Real.now() + OFF); }
    static now() { return Real.now() + OFF; }
  }
  global.Date = FixedDate;
}

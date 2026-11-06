// Isolated test hook: delay scrypt's callback only while the test gate exists.
'use strict';
if (process.env.CREWDESK_TEST_PASSWORD_GATE) {
  const crypto = require('node:crypto'), fs = require('node:fs');
  const original = crypto.scrypt, gate = process.env.CREWDESK_TEST_PASSWORD_GATE;
  crypto.scrypt = function (...args) {
    const callback = args.pop(), delayed = fs.existsSync(gate);
    if (delayed) fs.writeFileSync(gate + '.started', 'started');
    return original.call(this, ...args, (err, key) => delayed ? setTimeout(() => callback(err, key), 500) : callback(err, key));
  };
}

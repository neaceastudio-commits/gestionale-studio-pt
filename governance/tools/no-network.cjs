'use strict';
// Test-only guard. No real credentials are supplied by run_checks.py.
const deny = () => { throw new Error('NEACEA_TEST_NETWORK_DISABLED'); };
global.fetch = deny;
for (const name of ['http', 'https']) {
  const module = require('node:' + name);
  module.request = deny;
  module.get = deny;
}
const net = require('node:net');
net.connect = deny;
net.createConnection = deny;
net.Socket.prototype.connect = deny;
require('node:tls').connect = deny;
require('node:dgram').createSocket = deny;
// Tests may replace fetch with in-memory fixtures. This is accidental-egress
// protection, not an OS sandbox for hostile code.

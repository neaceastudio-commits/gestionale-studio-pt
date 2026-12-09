'use strict';
// Test guard: no service credentials; only TCP loopback is permitted.
// This prevents accidental egress in reviewed Node code, not hostile child processes.
const net = require('node:net');
const original = net.Socket.prototype.connect;
net.Socket.prototype.connect = function(...args) {
  let a = args[0];
  if (Array.isArray(a)) a = a[0];
  const host = typeof a === 'object' ? a.host : (typeof args[1] === 'string' ? args[1] : 'localhost');
  if (!['127.0.0.1','::1','localhost'].includes(host || 'localhost') || a?.path)
    throw new Error('NEACEA_NONLOCAL_CONNECTION_BLOCKED');
  return original.apply(this, args);
};
const deny = () => { throw new Error('NEACEA_NETWORK_DISABLED'); };
global.fetch = deny;
for (const name of ['http','https']) { const m = require('node:'+name); m.request=deny; m.get=deny; }
require('node:tls').connect=deny;
require('node:dgram').createSocket=deny;

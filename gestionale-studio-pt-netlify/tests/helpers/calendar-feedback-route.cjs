'use strict';
const assert = require('node:assert/strict');

// La verifica iniziale del pannello Segnalazioni non deve inviare messaggi.
module.exports = async function feedbackAccess(route) {
  const request = route.request();
  assert.equal(request.method(), 'POST');
  assert.deepEqual(request.postDataJSON(), {op: 'accesso'});
  assert.match(request.headers().authorization, /^Bearer .+/);
  return route.fulfill({ json: false });
};

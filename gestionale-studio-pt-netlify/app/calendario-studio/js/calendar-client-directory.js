(function (root) {
  'use strict';

  const testProfiles = new Set(['qa_baiobit_e2e_mx24x0pa', 'qa_baiobit_control_mx24x0pa']);
  const directory = {
    listed: client => !testProfiles.has(client.id),
    active: client => client.active !== false,
  };
  if (typeof module === 'object' && module.exports) module.exports = directory;
  else root.CalendarClientDirectory = directory;
})(globalThis);

const { createHandler } = require('./lib/calendar-audit-endpoint');
const calendar = createHandler('acquisition');

exports.handler = event => {
  if (event.queryStringParameters?.module === 'lead-interview') {
    return require('./lib/acquisition-interviews.cjs').handler(event);
  }
  return calendar(event);
};

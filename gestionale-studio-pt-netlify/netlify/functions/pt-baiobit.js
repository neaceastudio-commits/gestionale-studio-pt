const { authenticatedOperator, supabaseRequest } = require('./lib/pt-auth');

const reply = (statusCode, body) => ({
  statusCode,
  headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' },
  body: JSON.stringify(body),
});

function baiobitOrigin(value) {
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && !url.username && !url.password && url.pathname === '/' && !url.search && !url.hash) return url.origin;
  } catch {}
  return '';
}

function canReadBaiobit(operator, client) {
  const trainerId = client.pt_assegnato || client.trainer_id || client.operator_id;
  return operator.accessLevel === 'owner' || (trainerId && String(trainerId) === String(operator.id));
}

exports.handler = createHandler();
exports.createHandler = createHandler;

function createHandler({ authenticate = authenticatedOperator, request = supabaseRequest, forward = fetch, env = process.env } = {}) {
  return async (event) => {
    if (event.httpMethod !== 'POST') return reply(405, { success: false, error: 'Metodo non disponibile.' });
    const authorization = event.headers?.authorization || event.headers?.Authorization || '';
    const token = /^Bearer\s+(.+)$/i.exec(authorization)?.[1];
    if (!token) return reply(401, { success: false, error: 'Accedi al Portale PT.' });
    if (typeof event.body !== 'string' || event.body.length > 4096) return reply(400, { success: false, error: 'Richiesta non valida.' });
    let input;
    try { input = JSON.parse(event.body); } catch { return reply(400, { success: false, error: 'Richiesta non valida.' }); }
    const { validPtClientId, sealPtTicket } = await import('./lib/pt-bridge-token.mjs');
    if (!validPtClientId(input?.clientId) || !['read', 'open'].includes(input?.action)) {
      return reply(400, { success: false, error: 'Richiesta non valida.' });
    }
    try {
      const operator = await authenticate(token);
      if (!operator) return reply(401, { success: false, error: 'Sessione PT scaduta. Accedi di nuovo.' });
      const clients = await request('clients', '?select=*&id=eq.' + encodeURIComponent(input.clientId) + '&limit=1');
      const client = clients?.[0];
      if (!client || !canReadBaiobit(operator, client)) {
        return reply(404, { success: false, error: 'Valutazione Baiobit non disponibile per questa scheda.' });
      }
      const origin = baiobitOrigin(env.NEACEA_BAIOBIT_URL);
      const secret = env.NEACEA_BAIOBIT_BRIDGE_SECRET;
      if (!origin || typeof secret !== 'string' || secret.length < 32) {
        return reply(503, { success: false, error: 'Il collegamento Baiobit deve ancora essere configurato.' });
      }
      if (input.action === 'open') {
        const firstName = String(client.nome || '').trim();
        const lastName = String(client.cognome || '').trim();
        if (!firstName || !lastName || firstName.length > 100 || lastName.length > 100) {
          return reply(422, { success: false, error: 'Completa nome e cognome nella scheda cliente.' });
        }
        const ticket = sealPtTicket('upload', { clientId: input.clientId, firstName, lastName }, secret);
        return reply(200, { success: true, url: origin + '/#/portale-pt?ticket=' + ticket });
      }
      const result = await forward(origin + '/.netlify/functions/v2-pt-report', {
        method: 'POST',
        redirect: 'error',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ticket: sealPtTicket('report', { clientId: input.clientId }, secret) }),
        signal: AbortSignal.timeout(10000),
      });
      if (!result.ok) {
        return reply(502, { success: false, error: 'Non riesco a leggere la relazione Baiobit. Riprova tra poco.' });
      }
      const payload = await result.json();
      if (payload?.success !== true) throw new Error('Risposta Baiobit non valida');
      return reply(200, { success: true, linked: payload.linked === true, report: payload.report || null });
    } catch {
      return reply(502, { success: false, error: 'Collegamento Baiobit non disponibile. Riprova tra poco.' });
    }
  };
}

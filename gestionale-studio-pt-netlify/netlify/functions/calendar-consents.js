'use strict';

const { authenticate, db } = require('./lib/calendar-audit-auth');
const views = new Set(['pending', 'online', 'paper', 'review']);
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const respond = (statusCode, body) => ({
  statusCode,
  headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  body: JSON.stringify(body),
});

function createHandler({ authenticate, db }) {
  return async event => {
    if (event.httpMethod !== 'POST') return respond(405, { error: 'Metodo non consentito' });
    if (Buffer.byteLength(event.body || '') > 8192) return respond(413, { error: 'Richiesta troppo grande' });
    let input;
    try { input = JSON.parse(event.body || '{}'); } catch { return respond(400, { error: 'Richiesta non valida' }); }
    if (!input || typeof input !== 'object') return respond(400, { error: 'Richiesta non valida' });
    try {
      const actor = await authenticate(input.accessToken);
      if (!actor) return respond(401, { error: 'Accedi al Calendario.' });
      if (actor.role !== 'owner') return respond(403, { error: 'Registro consensi riservato alla Direzione.' });
      if (input.operation === 'session') return respond(200, {});
      if (input.operation === 'list' && views.has(input.view)) {
        const rows = await db('rpc/studio_pt_consent_registry', {
          method: 'POST', body: { p_view: input.view },
        });
        if (!Array.isArray(rows)) throw new Error('Risposta registro non valida');
        return respond(200, { rows });
      }
      if (input.operation !== 'paper'
        || typeof input.clientId !== 'string' || !input.clientId.trim() || input.clientId.length > 150
        || !uuid.test(input.requestId || '')
        || (input.expected !== null && !uuid.test(input.expected || ''))
        || (input.signedOn !== null && !/^\d{4}-\d{2}-\d{2}$/.test(input.signedOn || ''))) {
        return respond(400, { error: 'Dati della firma non validi.' });
      }
      const result = await db('rpc/studio_record_pt_paper_consent', {
        method: 'POST', body: {
          p_client: input.clientId, p_operator: actor.id, p_request: input.requestId,
          p_expected: input.expected, p_signed_on: input.signedOn,
        },
      });
      if (result === 'saved') return respond(200, { saved: true });
      if (result === 'conflict') return respond(409, { error: 'La registrazione è cambiata. Aggiorna il registro prima di riprovare.' });
      if (result === 'missing') return respond(404, { error: 'Cliente non trovato.' });
      return respond(400, { error: 'Verifica la data della firma.' });
    } catch (error) {
      return error.status === 400
        ? respond(400, { error: 'Verifica la data della firma.' })
        : respond(503, { error: 'Registro momentaneamente non disponibile. Riprova.' });
    }
  };
}

exports.createHandler = createHandler;
exports.handler = createHandler({ authenticate, db });

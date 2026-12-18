'use strict';

const { randomUUID, createHmac, timingSafeEqual, createHash } = require('node:crypto');
const { accessSecret } = require('./pt-auth');
const { authenticate, db } = require('./calendar-audit-auth');
const { read } = require('./studio-private-read.cjs');
const { readCalendarPackage } = require('./calendar-package-read.cjs');
const { handler: calendarActivity } = require('../calendar-activity');
const { visibleClient } = require('./pt-client-scope');
const sessionModel = require('./pt-session-metadata');

const sources = {
  agenda: 'Agenda Calendario Studio', disponibilita: 'Disponibilità dei PT',
  pacchetti: 'Quadro pacchetti Calendario', acquisizione: 'Acquisizione PT',
  sostituzioni: 'Calendario Studio e Registro sedute PT',
};
const services = ['pt11', 'pt12', 'circuit'];
const schemas = [
  { type:'function', name:'consulta_studio_pt', strict:true,
    description:'Legge l’agenda, disponibilità PT, pacchetti con sedute residue, acquisizione PT, oppure sostituzioni e stato del salvataggio nel Registro. Usa una data o un intervallo massimo di 31 giorni. Usa prossima_pagina per continuare.',
    parameters:{ type:'object', additionalProperties:false, required:['sezione','dal','al','ricerca','pagina'],
      properties:{ sezione:{type:'string',enum:Object.keys(sources)}, dal:{type:['string','null']}, al:{type:['string','null']},
        ricerca:{type:['string','null']}, pagina:{type:['integer','null'],minimum:1,maximum:10000} } } },
  { type:'function', name:'confronta_sedute_calendario', strict:true,
    description:'Conta e confronta le sedute di due clienti o due PT nel Calendario. Riprendi entrambi i nomi e il periodo dalla conversazione. Distingue sedute svolte e prenotate. Se non è stato indicato un periodo usa il mese corrente a Roma. Tipo null cerca sia tra i clienti sia tra i PT.',
    parameters:{type:'object',additionalProperties:false,required:['primo','secondo','tipo','dal','al','stato'],
      properties:{primo:{type:'string'},secondo:{type:'string'},tipo:{type:['string','null'],enum:['cliente','pt',null]},
        dal:{type:['string','null']},al:{type:['string','null']},stato:{type:'string',enum:['tutte','svolte','prenotate']}}} },
  { type:'function', name:'prepara_trasferimento_pt', strict:true,
    description:'Prepara l’anteprima di un cambio definitivo di referente PT, senza eseguirlo. Usa nome del cliente, nome del nuovo PT e data di decorrenza YYYY-MM-DD soltanto quando la Direzione li ha indicati.',
    parameters:{ type:'object', additionalProperties:false, required:['cliente','nuovo_pt','decorrenza'],
      properties:{ cliente:{type:'string'}, nuovo_pt:{type:'string'}, decorrenza:{type:'string'} } } },
];

const error = (statusCode, message) => Object.assign(Error(message), {statusCode});
const short = (value, max = 150) => typeof value === 'string' ? value.trim().slice(0, max) : '';
const label = row => [short(row?.nome), short(row?.cognome)].filter(Boolean).join(' ');
const normalize = value => short(value, 300).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone:'Europe/Rome', year:'numeric', month:'2-digit', day:'2-digit' }).format(new Date());
const plus = (date, days) => new Date(Date.parse(date + 'T12:00:00Z') + days * 86400000).toISOString().slice(0,10);
const validDate = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  Number.isFinite(Date.parse(value + 'T12:00:00Z')) && plus(value,0) === value;
const id = value => /^[A-Za-z0-9_-]{1,120}$/.test(value || '');
const role = op => [...(op.legacy_roles || []), ...(op.system_roles || [])].some(r => ['pt','personal_trainer','personal trainer'].includes(normalize(r)));
const exactKeys = (value, keys) => value && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value,key));

function matches(rows, term, name) {
  const search = normalize(term);
  if (!search) return rows;
  const exact = rows.filter(row => normalize(name(row)) === search || normalize(row.id || row.operator_id) === search);
  return exact.length ? exact : rows.filter(row => search.split(/\s+/).every(word => normalize(name(row)).includes(word)));
}

function page(rows, n) {
  const offset = (n - 1) * 16;
  return { risultati: rows.slice(offset,offset + 16), totale: rows.length, pagina:n, prossima_pagina:offset + 16 < rows.length ? n + 1 : null };
}

function signedPlan(value, actor) {
  const payload = Buffer.from(JSON.stringify(value)).toString('base64url');
  return payload + '.' + sign(payload, actor).toString('base64url');
}

function sign(payload, actor) {
  return createHmac('sha256',accessSecret()).update('studio-pt-transfer/v1\n')
    .update(JSON.stringify([actor.id,actor.accessVersion])).update('\n').update(payload).digest();
}

function readPlan(ticket, actor) {
  if (typeof ticket !== 'string' || ticket.length > 2500 || !/^[\w-]+\.[\w-]+$/.test(ticket)) throw error(400,'Anteprima non valida.');
  const [payload, proof] = ticket.split('.');
  const observed = Buffer.from(proof,'base64url');
  const expected = sign(payload,actor);
  if (observed.length !== expected.length || !timingSafeEqual(observed,expected)) throw error(403,'Questa anteprima non appartiene alla sessione.');
  const plan = JSON.parse(Buffer.from(payload,'base64url'));
  if (plan.expires < Date.now()) throw error(410,'L’anteprima è scaduta. Chiedine una nuova.');
  return plan;
}

function createStudioData({ calendarAuth = authenticate, database = db, calendar = calendarActivity, dateNow = today } = {}) {
  return async (token, identity) => {
    const actor = await calendarAuth(token);
    if (actor?.role !== 'owner' || actor.id !== identity.id) throw error(403,'Serve una sessione Direzione del Calendario.');
    const cached = new Map();
    function memo(key, transform) {
      if (!cached.has(key)) cached.set(key,transform());
      return cached.get(key);
    }
    const scoped = (table, params) => memo(table + JSON.stringify(params), () => read(actor, {
      table, method:'GET', query:new URLSearchParams(params).toString(),
    }, database));
    const people = () => scoped('clients',{select:'id,nome,cognome,pt_assegnato,active,stato_abbonamento'});
    const operators = () => scoped('operator_effective_roles',{select:'operator_id,nome,cognome,active,legacy_roles,system_roles',active:'eq.true'});
    const appointmentFields = 'id,date,start_time,service_id,status,operator_id,client_ids';
    async function appointments(from,to,includeAttendance=false) {
      // The compatibility reader provides stable pagination and applies the current Studio permissions.
      const rows = await memo('appointments:' + from + ':' + to + ':' + includeAttendance, () => {
        const params = new URLSearchParams({select:includeAttendance ? appointmentFields+',notes' : appointmentFields,
          order:'date.asc,start_time.asc,id.asc',service_id:'in.(pt11,pt12,circuit)'});
        params.append('date','gte.'+from); if(to) params.append('date','lte.'+to);
        return read(actor,{table:'appointments',method:'GET',query:params.toString()},database);
      });
      return rows.filter(row => services.includes(row.service_id));
    }
    async function compareSessions(args) {
      if (!exactKeys(args,['primo','secondo','tipo','dal','al','stato']) ||
          ![args.primo,args.secondo].every(name=>typeof name==='string' && name.trim() && name.length<=150) ||
          !['cliente','pt',null].includes(args.tipo) || !['tutte','svolte','prenotate'].includes(args.stato) ||
          ![args.dal,args.al].every(date=>date===null || validDate(date))) {
        return {errore:'Indica due nomi e un periodo valido.'};
      }
      const month = dateNow().slice(0,7);
      const from = args.dal || args.al || month+'-01';
      const to = args.al || args.dal || new Date(Date.UTC(Number(month.slice(0,4)),Number(month.slice(5)),0)).toISOString().slice(0,10);
      if (to < from || (Date.parse(to)-Date.parse(from))/86400000>365) {
        return {errore:'Indica un intervallo valido fino a 366 giorni.'};
      }
      const [clients,staff] = await Promise.all([args.tipo==='pt' ? [] : people(),args.tipo==='cliente' ? [] : operators()]);
      const candidates = [
        ...clients.map(row=>({id:row.id,nome:label(row),tipo:'cliente'})),
        ...staff.filter(role).map(row=>({id:row.operator_id,nome:label(row),tipo:'pt'})),
      ];
      const named = [args.primo,args.secondo].map(name=>matches(candidates,name,row=>row.nome));
      if (named.some(results=>results.length!==1)) {
        return {chiarimento:'Conferma i nomi mancanti o ambigui.',nomi:[args.primo,args.secondo].map((nome,index)=>({
          nome,corrispondenze:named[index].slice(0,8).map(({nome,tipo})=>({nome,tipo})),
        }))};
      }
      const [[first],[second]] = named;
      if (first.tipo!==second.tipo || first.id===second.id) {
        return {chiarimento:'Indica due clienti distinti o due PT distinti.'};
      }
      const bookings = (await appointments(from,to,true)).filter(row=>row.status!=='annullato' &&
        !String(row.notes || '').includes('[ORARIO-PROVVISORIO]'));
      const risultati = [first,second].map(({id,nome,tipo})=>{
        let svolte=0,prenotate=0;
        for (const row of bookings) {
          if (tipo==='pt' ? row.operator_id!==id : !row.client_ids?.includes(id)) continue;
          const status = tipo==='pt' ? row.status : sessionModel.status(row,id);
          if (status==='fatto') svolte++;
          if (status==='prenotato') prenotate++;
        }
        const conteggio = {tutte:svolte+prenotate,svolte,prenotate}[args.stato];
        return {nome,svolte,prenotate,conteggio};
      });
      const [a,b] = risultati;
      return {dal:from,al:to,tipo:first.tipo,criterio:args.stato,risultati,
        piu_sedute:a.conteggio===b.conteggio ? null : a.conteggio>b.conteggio ? a.nome : b.nome};
    }
    async function savedRecords(ids) {
      const distinct = [...new Set(ids.filter(id))];
      const rows = [];
      for (let start=0;start<distinct.length;start+=40) {
        const subset = distinct.slice(start,start+40).join(',');
        for(let offset=0;;offset+=500){
          const found = await database('pt_session_records',{query:'?select=id,appointment_id,cliente_id,status:data->>status&appointment_id=in.('+
            subset+')&order=id.asc&limit=500&offset='+offset});
          if(!Array.isArray(found))throw error(503,'Il Registro non è leggibile.');
          rows.push(...found); if(found.length<500)break;
        }
      }
      return rows;
    }
    async function calendarCall(operation,payload,revision) {
      const response = await calendar({httpMethod:'POST',body:JSON.stringify({
        accessToken:token, operation, payload, calendarRevision:revision,
      })});
      const result = JSON.parse(response.body);
      if(response.statusCode !== 200) throw error(response.statusCode, result.error || 'Il Calendario non ha confermato.');
      return result;
    }
    async function planFor(client, target, from) {
      const booked = (await appointments(from)).filter(row => row.status === 'prenotato' && row.client_ids?.includes(client.id));
      const protectedAppointments = new Set((await savedRecords(booked.map(row => row.id))).map(row => row.appointment_id));
      const movable = booked.filter(row => row.client_ids.length === 1 && row.operator_id && row.operator_id === client.pt_assegnato &&
        !protectedAppointments.has(row.id));
      const movableIds = new Set(movable.map(row => row.id));
      const retained = booked.filter(row => !movableIds.has(row.id));
      const signature = createHash('sha256').update(JSON.stringify({
        current:client.pt_assegnato || null, target:target.operator_id, from,
        moved:movable.map(row => [row.id,row.date,row.start_time]).sort(),
        preserved:retained.map(row => [row.id,row.operator_id,row.date,row.start_time,row.client_ids]).sort(),
      })).digest('hex');
      return { signature, moved:movable.length, preserved:retained.length,
        details:[...movable.map(row=>({date:row.date,time:row.start_time,destination:'Riassegnazione'})),
          ...retained.map(row=>({date:row.date,time:row.start_time,destination:row.client_ids.length > 1
            ? 'Seduta condivisa conservata' : row.operator_id !== client.pt_assegnato
            ? 'Assegnazione al sostituto conservata' : 'Seduta già registrata conservata'}))].slice(0,40) };
    }
    async function preview(args) {
      if(!exactKeys(args,['cliente','nuovo_pt','decorrenza']) || !short(args.cliente) || !short(args.nuovo_pt) ||
        !validDate(args.decorrenza) || args.decorrenza < dateNow()) return { data:{ chiarimento:'Indica cliente, nuovo PT e una decorrenza valida.' } };
      const [clients,staff] = await Promise.all([people(),operators()]);
      const candidates = matches(clients.filter(visibleClient),args.cliente,label);
      const trainers = matches(staff.filter(row => row.active !== false && role(row)),args.nuovo_pt,label);
      if(candidates.length !== 1 || trainers.length !== 1) return {data:{chiarimento:'Serve un cliente e un nuovo PT identificati senza ambiguità.',
        clienti:candidates.slice(0,8).map(label), pt:trainers.slice(0,8).map(label)}};
      const [customer] = candidates;
      const [target] = trainers;
      if(customer.pt_assegnato === target.operator_id) return {data:{errore:'Il PT indicato è già il referente.'}};
      const status = await calendarCall('client_transfer',{action:'status',clientId:customer.id},
        (await calendarCall('session')).calendarRevision);
      if(status.status === 'pending') return {data:{errore:'Esiste già un passaggio in programma.',decorrenza:status.effectiveDate}};
      const summary = await planFor(customer,target,args.decorrenza);
      const data = { cliente:label(customer), da:label(staff.find(row => row.operator_id === customer.pt_assegnato)) || 'Non assegnato',
        a:label(target), decorrenza:args.decorrenza, da_riassegnare:summary.moved, da_preservare:summary.preserved };
      return {data, review:{...data,sedute:summary.details,ticket:signedPlan({clientId:customer.id, previousTrainerId:customer.pt_assegnato || null,
        trainerId:target.operator_id, effectiveDate:args.decorrenza, requestId:randomUUID(),
        signature:summary.signature, expires:Date.now()+10*60*1000},identity)}};
    }
    async function confirm(ticket) {
      const plan = readPlan(ticket,identity);
      const session = await calendarCall('session');
      const current = await calendarCall('client_transfer',{action:'status',clientId:plan.clientId},session.calendarRevision);
      if(current.requestId === plan.requestId) return current;
      const [clients,staff] = await Promise.all([people(),operators()]);
      const customer = clients.find(row => row.id === plan.clientId && visibleClient(row));
      const target = staff.find(row => row.operator_id === plan.trainerId && row.active !== false && role(row));
      if(!customer || !target || current.status==='pending' || plan.effectiveDate < dateNow() ||
        (await planFor(customer,target,plan.effectiveDate)).signature !== plan.signature) {
        throw error(409,'Il Calendario è cambiato. Chiedi una nuova anteprima prima di confermare.');
      }
      return calendarCall('client_transfer',{action:'schedule',clientId:plan.clientId,previousTrainerId:plan.previousTrainerId,
        trainerId:plan.trainerId,effectiveDate:plan.effectiveDate,requestId:plan.requestId},session.calendarRevision);
    }
    async function query(args) {
      if (!exactKeys(args,['sezione','dal','al','ricerca','pagina']) || !Object.hasOwn(sources,args.sezione) ||
        ![args.dal,args.al].every(value=>value === null || validDate(value)) ||
        !(args.ricerca === null || typeof args.ricerca === 'string' && args.ricerca.length <= 140) ||
        !(args.pagina === null || Number.isInteger(args.pagina) && args.pagina >= 1 && args.pagina <= 10000)) {
        return {errore:'Filtri non validi per la lettura dello Studio.'};
      }
      const {sezione, ricerca} = args;
      const n = args.pagina || 1;
      const from = args.dal || dateNow();
      const to = args.al || from;
      if (to < from || to > plus(from,30)) return {errore:'Indica un intervallo fino a 31 giorni.'};
      if (sezione === 'acquisizione') {
        const rows = await scoped('acquisizioni',{select:'id,nome,cognome,stato,data_acquisizione,followup,impressioni',order:'data_acquisizione.desc,id.asc'});
        const pt = rows.filter(row => !/^\[ACQUISIZIONE_SEZIONE\] Nutrizione\s*$/m.test(String(row.impressioni || '')));
        const projected = pt.map(row => ({id:row.id, nome:label(row), stato:short(row.stato), data:short(row.data_acquisizione,10),
          prossimo_contatto:short(row.followup,10), anamnesi_collegata:/\[ANAMNESI_(?:PT(?:_REPORT)?|CLIENTE)[^\]]*\]|^\[ANAMNESI_RICEVUTA\].*\bPT\b/m.test(String(row.impressioni || ''))}));
        return page(matches(projected,ricerca,row=>row.nome+' '+row.stato),n);
      }
      if (sezione === 'pacchetti') {
        const rows = [];
        for(let offset=0;;offset+=500){
          const response = await readCalendarPackage(actor,{table:'calendar_package_summaries',method:'GET',
            query:new URLSearchParams({day:from,offset,limit:500}).toString()},database);
          rows.push(...response.rows); if(response.rows.length<500)break;
        }
        const projected = rows.map(row => ({ id:row.client?.id, nome:label(row.client), stato:short(row.client?.stato_abbonamento),
          totale:row.metrics?.total, residue:row.metrics?.remaining, da_programmare:row.metrics?.toSchedule, prossima_seduta:row.dates?.next || null }));
        const results = matches(projected,ricerca,row=>row.nome);
        return {riferimento:from,pacchetti_con_3_o_meno_sedute_senza_prossima:results.filter(p=>p.totale>0 && p.residue>=0 && p.residue<=3 && !p.prossima_seduta).length,
          ...page([...results].sort((a,b)=>(a.residue ?? Infinity)-(b.residue ?? Infinity)),n)};
      }
      const staff = await operators();
      const staffName = new Map(staff.map(row=>[row.operator_id,label(row)]));
      if (sezione === 'disponibilita') {
        const rows = await scoped('operator_availability',{select:'operator_id,day_key,slots'});
        return {tipo:'fasce ricorrenti', ...page(matches(rows.map(row=>({pt:staffName.get(row.operator_id),giorno:row.day_key,
          fasce:Array.isArray(row.slots) ? row.slots.filter(slot => typeof slot==='string').slice(0,48) : []})),ricerca,row=>row.pt),n)};
      }
      const [clients, bookings] = await Promise.all([people(),appointments(from,to)]);
      const byId = new Map(clients.map(row=>[row.id,row]));
      const details = bookings.flatMap(row=>(row.client_ids || []).map(clientId=>({row,client:byId.get(clientId)}))).filter(item=>item.client);
      const filtered = sezione === 'sostituzioni'
        ? details.filter(({row,client})=>row.operator_id && client.pt_assegnato && row.operator_id !== client.pt_assegnato && row.status !== 'annullato')
        : details;
      const reduced = matches(filtered,ricerca,({row,client})=>label(client)+' '+(staffName.get(row.operator_id) || ''));
      const first = page(reduced,n);
      const records = sezione === 'sostituzioni' ? await savedRecords(first.risultati.map(({row})=>row.id)) : [];
      first.risultati = first.risultati.map(({row,client})=>({ data:row.date, ora:row.start_time, cliente:label(client),
        pt:staffName.get(row.operator_id), referente:staffName.get(client.pt_assegnato), servizio:row.service_id, stato:row.status,
        registro:sezione === 'sostituzioni' ? (
          records.some(rec=>rec.appointment_id===row.id && rec.cliente_id===client.id && rec.status!=='draft') ? 'salvata' :
          records.some(rec=>rec.appointment_id===row.id && rec.cliente_id===client.id) ? 'bozza' : 'nessun risultato nel Registro') : undefined,
      }));
      return {dal:from,al:to,...first};
    }
    async function invoke(name,args) {
      if (name === 'prepara_trasferimento_pt') {
        return {fonte:'Anteprima trasferimento Calendario', ...(await preview(args)), nominativo:true};
      }
      if (name === 'confronta_sedute_calendario') {
        return {fonte:'Agenda Calendario Studio', data:await compareSessions(args), nominativo:true};
      }
      return {fonte:sources[args?.sezione] || 'Calendario Studio', data:await query(args), nominativo:args?.sezione!=='disponibilita'};
    }
    return { schemas, today:dateNow(), confirm, invoke };
  };
}

module.exports = { schemas, createStudioData };

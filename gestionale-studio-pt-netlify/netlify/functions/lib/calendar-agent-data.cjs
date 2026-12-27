'use strict';

const { db } = require('./calendar-audit-auth');
const { all } = require('./studio-private-read.cjs');
const { createService, upstream } = require('./calendar-client-finance');
const { readCalendarPackage } = require('./calendar-package-read.cjs');
const { createStudioData } = require('./studio-pt-data.cjs');
const { visibleClient } = require('./pt-client-scope');
const clientDirectory = require('../../../app/calendario-studio/js/calendar-client-directory');

const getTables = new Set(['clients','operators','operator_effective_roles','appointments','operator_availability']);
const field = (value,limit=120)=>String(value??'').trim().slice(0,limit);
const key = value=>field(value,300).normalize('NFD').replace(/\p{M}/gu,'').toLowerCase();
const fullName = row=>[field(row?.nome),field(row?.cognome)].filter(Boolean).join(' ');
const inPage = (rows,page)=>({risultati:rows.slice((page-1)*12,page*12),totale:rows.length,
  pagina:page,prossima_pagina:rows.length>page*12?page+1:null});
const pages = {type:'integer',minimum:1,maximum:10000};
const filter = {enum:['visibili','archiviati','tutti'],type:'string'};
const profileDetails = ['eta','pagamento_ciclo'];
const profileTool = 'consulta_profilo_cliente_calendario';
const ownerTools = [
  {type:'function',name:'consulta_clienti_calendario',strict:true,
    description:'Conta le anagrafiche del Calendario della Direzione, inclusi i profili non associati a un PT. Elenca al massimo 12 risultati per pagina quando la Direzione chiede nomi. Per un conteggio imposta elenca=false.',
    parameters:{type:'object',additionalProperties:false,required:['ricerca','pagina','elenca','perimetro'],
      properties:{ricerca:{type:['string','null']},pagina:pages,elenca:{type:'boolean'},perimetro:filter}}},
  {type:'function',name:profileTool,strict:true,
    description:'Legge l’età dall’anagrafica o l’importo incassato per il pacchetto corrente, con concordato e saldo. Cerca anche nello Storico se hai il nome. Se manca il nome, passa null per cercare l’unico cliente attivo.',
    parameters:{type:'object',additionalProperties:false,required:['cliente','dettaglio'],
      properties:{cliente:{type:['string','null']},dettaglio:{type:'string',enum:profileDetails}}}},
  {type:'function',name:'pacchetti_calendario',strict:true,
    description:'Consulta il quadro dei pacchetti per data. Se chiesto, filtra i clienti con al massimo un certo numero di sedute residue e senza prossima seduta. Data null indica oggi a Roma.',
    parameters:{type:'object',additionalProperties:false,required:['ricerca','pagina','data','residue_massime','senza_prossima'],
      properties:{ricerca:{type:['string','null']},pagina:pages,data:{type:['string','null']},
        residue_massime:{type:['integer','null'],minimum:0,maximum:200},senza_prossima:{type:'boolean'}}}},
];

function calendarOnlyDatabase(database = db) {
  return (table,options={})=>{
    const method = options.method || 'GET';
    if (getTables.has(table) && method==='GET' && options.body===undefined) return database(table,options);
    if (table==='rpc/calendar_package_summaries' && method==='POST') return database(table,options);
    throw Error('Operazione database esclusa dalla chat del Calendario.');
  };
}

function valid(args,fields) {
  return args && typeof args==='object' && !Array.isArray(args) &&
    Object.keys(args).length===fields.length && fields.every(name=>Object.hasOwn(args,name)) &&
    Number.isInteger(args.pagina) && args.pagina>=1 && args.pagina<=10000 &&
    (args.ricerca===null || typeof args.ricerca==='string' && args.ricerca.length<=140);
}

function matching(rows,search,name) {
  const words=key(search).split(/\s+/).filter(Boolean);
  return rows.filter(row=>words.every(word=>key(name(row)).includes(word)));
}

function safeDate(date) {
  if (typeof date!=='string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const time=Date.parse(date+'T12:00:00Z');
  return Number.isFinite(time) && new Date(time).toISOString().slice(0,10)===date;
}

function makeCalendarReader({database = db,provider=upstream}={}) {
  const readonly=calendarOnlyDatabase(database);
  const finance=createService({db:readonly,upstream:provider});
  const directory=async()=>(await all(readonly,'clients',
    {select:'id,nome,cognome,active,stato_abbonamento',order:'cognome.asc,nome.asc,id.asc'})).filter(clientDirectory.listed);
  return async (_token,identity)=>{
    const actor={id:identity.id,role:'owner'};
    const data=await createStudioData({
      calendarAuth:async()=>actor, database:readonly, calendar:async()=>{throw Error('Sola lettura');},
    })('',identity);
    const available = ['agenda','disponibilita'];
    const baseTools=data.schemas.filter(tool=>['consulta_studio_pt','confronta_sedute_calendario'].includes(tool.name))
      .map(tool=>tool.name==='consulta_studio_pt' ? {...tool,
        description:'Consulta in sola lettura agenda o disponibilità PT in un periodo massimo di 31 giorni.',
        parameters:{...tool.parameters,properties:{...tool.parameters.properties,sezione:{type:'string',enum:available}}},
      } : tool);

    async function clients(args) {
      if (!valid(args,['ricerca','pagina','elenca','perimetro']) || typeof args.elenca!=='boolean' ||
          !filter.enum.includes(args.perimetro)) return {errore:'Filtri clienti non validi.'};
      const rows=await directory();
      const selected=matching(rows,args.ricerca,fullName);
      const visible=selected.filter(clientDirectory.active);
      const archived=selected.filter(row=>!clientDirectory.active(row));
      const summary={totale_anagrafiche:selected.length,visibili:visible.length,archiviati_o_ibernati:archived.length,perimetro:args.perimetro};
      if (!args.elenca) return summary;
      const requested={tutti:selected,visibili:visible,archiviati:archived}[args.perimetro];
      return {...summary,...inPage(requested.map(row=>({nome:fullName(row),stato:field(row.stato_abbonamento,60)})),args.pagina)};
    }

    async function profile(args) {
      const source=args?.dettaglio==='pagamento_ciclo'?'Registro incassi · Calendario':'Anagrafica clienti · Calendario';
      const result=(data,fonte=source)=>({fonte,data,nominativo:Boolean(data.cliente || data.corrispondenze?.length)});
      if (!args || Object.keys(args).length!==2 || !profileDetails.includes(args.dettaglio) ||
          (args.cliente!==null && (typeof args.cliente!=='string' || !args.cliente.trim() || args.cliente.length>140))) {
        return result({errore:'Dati cliente non validi.'});
      }
      const rows=await directory();
      const pool=args.cliente?rows:rows.filter(clientDirectory.active);
      const exact=pool.filter(row=>key(fullName(row))===key(args.cliente));
      const candidates=exact.length?exact:matching(pool,args.cliente,fullName);
      if (!candidates.length) return result({errore:'Nessun cliente del Calendario corrisponde alla richiesta.'});
      if (candidates.length>1) {
        return result({chiarimento:'Quale cliente intendi?',totale_corrispondenze:candidates.length,
          corrispondenze:args.cliente?candidates.slice(0,12).map(fullName):[]});
      }
      const selected=candidates[0];
      const cliente=fullName(selected);
      if (args.dettaglio==='eta') {
        const query=new URLSearchParams({select:'id,nascita,active',id:'eq.'+selected.id});
        const rows=await readonly('clients',{query:'?'+query});
        if (rows.length!==1 || (!args.cliente && !clientDirectory.active(rows[0]))) {
          return result({errore:'Cliente non trovato nel perimetro della richiesta.'});
        }
        const birth=rows[0].nascita;
        const today=data.today;
        const eta_anni=safeDate(birth) && birth<=today
          ? Number(today.slice(0,4))-Number(birth.slice(0,4))-Number(today.slice(5)<birth.slice(5))
          : null;
        return result({cliente,eta_anni});
      }
      const {source:paymentSource,...amounts}=await finance.readPaymentSummary(actor,selected.id,{includeHistory:args.cliente!==null});
      return result({cliente,...amounts},paymentSource==='scadenze'?'Riscontro incassi · Gestione Scadenze':source);
    }

    async function packages(args) {
      if (!valid(args,['ricerca','pagina','data','residue_massime','senza_prossima']) ||
          (args.data!==null && !safeDate(args.data)) || typeof args.senza_prossima!=='boolean' ||
          (args.residue_massime!==null && !(Number.isInteger(args.residue_massime) && args.residue_massime>=0 && args.residue_massime<=200))) {
        return {errore:'Filtri pacchetti non validi.'};
      }
      const day=args.data || data.today;
      const rows=[];
      for (let offset=0;offset<100000;offset+=500) {
        const result=await readCalendarPackage(actor,{table:'calendar_package_summaries',method:'GET',
          query:new URLSearchParams({day,offset,limit:500}).toString()},readonly);
        rows.push(...result.rows);
        if (result.rows.length<500) break;
        if (offset===99500) throw Error('Quadro dei pacchetti incompleto');
      }
      const selected=matching(rows,args.ricerca,row=>fullName(row.client))
        .filter(row=>row.client && visibleClient(row.client) && row.metrics?.total>0 &&
          (args.residue_massime===null || Number.isInteger(row.metrics.remaining) &&
            row.metrics.remaining>=0 && row.metrics.remaining<=args.residue_massime) &&
          (!args.senza_prossima || !row.dates?.next));
      const results=selected.map(row=>({nome:fullName(row.client),residue:row.metrics.remaining,
        totale:row.metrics.total,prossima_seduta:row.dates?.next || null}));
      results.sort((a,b)=>(a.residue??Infinity)-(b.residue??Infinity)||a.nome.localeCompare(b.nome,'it'));
      return {riferimento:day,...inPage(results,args.pagina)};
    }

    async function invoke(name,args) {
      if (name==='consulta_clienti_calendario') return {fonte:'Clienti del Calendario',data:await clients(args),nominativo:args?.elenca===true};
      if (name===profileTool) return profile(args);
      if (name==='pacchetti_calendario') return {fonte:'Quadro pacchetti Calendario',data:await packages(args),nominativo:true};
      if (name==='confronta_sedute_calendario' || name==='consulta_studio_pt' && available.includes(args?.sezione)) return data.invoke(name,args);
      return {fonte:'Calendario Studio',data:{errore:'Operazione esclusa dalla chat del Calendario.'},nominativo:false};
    }
    return {today:data.today,schemas:[...ownerTools,...baseTools],invoke};
  };
}

module.exports={makeCalendarReader,calendarOnlyDatabase};

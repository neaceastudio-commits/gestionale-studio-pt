'use strict';

const {db}=require('./calendar-audit-auth');
const {read}=require('./studio-private-read.cjs');
const {createHandler:createAcquisitionHandler}=require('./studio-private-endpoint.cjs');
const {visibleClient}=require('./pt-client-scope');
const ptReads=require('./pt-agent-reads');

const ptSections=['clienti','schede','esercizi_scheda','sedute','serie_seduta','carichi'];
const ptReader={...ptReads.tool,description:'Consulta clienti, schede, prescrizioni e superserie, sedute e carichi dal Portale PT. Per la scheda attiva usa esercizi_scheda ed elemento=null.',
  parameters:{...ptReads.tool.parameters,properties:{...ptReads.tool.parameters.properties,sezione:{type:'string',enum:ptSections}}}};
const string={type:['string','null']};
const tool=(name,description,properties)=>({type:'function',name,description,strict:true,
  parameters:{type:'object',properties,required:Object.keys(properties),additionalProperties:false}});
const acquisitionReader=tool('consulta_acquisizione_pt','Cerca contatti in Acquisizione PT e legge stato e follow-up. Passa il nome, oppure null per l’elenco. Riusa il filtro per cambiare pagina.',
  {contatto:string,pagina:{type:'integer',minimum:1,maximum:10000}});
const programTool=tool('prepara_scheda_attiva_pt','Prepara l’attivazione di una scheda esistente su un cliente assegnato. Indica cliente e nome della scheda, oppure null se mancano. Usa sempre il riepilogo di conferma.',
  {cliente:string,scheda:string});
const followupTool=tool('prepara_followup_acquisizione','Prepara il cambio della data di prossimo contatto in Acquisizione PT. Usa data YYYY-MM-DD o null se non indicata. La conferma non manda messaggi al contatto.',
  {contatto:string,followup:string});

const fail=(message,statusCode)=>{throw Object.assign(Error(message),{statusCode});};
const list=value=>Array.isArray(value)?value:[];
const name=row=>[row?.nome,row?.cognome].filter(Boolean).join(' ');
const idValid=value=>typeof value==='string'&&/^[\w:-]{1,150}$/.test(value);
const key=value=>typeof value==='string'?value.trim().normalize('NFD').replace(/\p{M}/gu,'').toLowerCase():'';
const nonempty=value=>typeof value==='string'&&value.trim().length>0&&value.length<=140;
const isoDate=value=>{
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;
  const dt=new Date(value+'T12:00:00Z');
  return Number.isFinite(dt.getTime())&&dt.toISOString().slice(0,10)===value;
};
const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Rome',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const title=row=>row?.data?.name||row?.data?.period||'Scheda';
const ptLead=row=>!/^\[ACQUISIZIONE_SEZIONE\]\s*Nutrizione\s*$/m.test(String(row.impressioni||''));

function matching(rows,value,label) {
  const query=key(value);
  if(!query)return rows;
  const exact=rows.filter(row=>key(label(row))===query);
  return exact.length?exact:rows.filter(row=>query.split(/\s+/).every(part=>key(label(row)).includes(part)));
}

async function portalRequest(token,body) {
  const response=await fetch('https://pt.neacea.com/.netlify/functions/pt-data',{method:'POST',redirect:'error',
    signal:AbortSignal.timeout(12000),headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify(body)});
  const result=await response.json();
  if(!response.ok)fail(response.status===403?'Il Portale PT non consente la modifica con il tuo profilo.':
    response.status===401?'Accedi di nuovo al Portale PT.':'Il Portale PT non ha confermato l’operazione.',response.status);
  return result;
}

const rowsForClient=(snapshot,clientId)=>{
  const profile=list(snapshot.clients).find(row=>row.id===clientId);
  return {...snapshot,clients:profile?[profile]:[],acquisitions:[],
    ...Object.fromEntries(['programs','currentPrograms','loadHistory','sessionRecords','physicalMeasurements'].map(field=>
      [field,list(snapshot[field]).filter(row=>row.cliente_id===clientId)]))};
};

function makeStudioApps({database=db,requestPT=portalRequest,date=today}={}) {
  return (token,identity)=>{
    if(identity?.accessLevel!=='owner')fail('Azioni Studio riservate alla Direzione.',403);
    const actor={id:identity.id,role:'owner'};
    const acquisitionHandler=createAcquisitionHandler({authenticate:async()=>actor,db:database});
    const pt=body=>requestPT(token,body);
    const snapshots=new Map();
    let directory;

    function clients() {
      directory ||= Promise.resolve(read(actor,{table:'clients',query:'?select=id,nome,cognome,active,stato_abbonamento'},database))
        .then(rows=>rows.map(({id,nome,cognome,active,stato_abbonamento})=>({id,nome,cognome,active,stato_abbonamento})));
      return directory;
    }

    function snapshot(clientId,refresh=false) {
      if(refresh||!snapshots.has(clientId))snapshots.set(clientId,(async()=>{
        let result;
        try {result=await pt({action:'client_snapshot',clientId});}
        catch(error) {if(error.statusCode!==400)throw error;result=await pt({action:'bootstrap'});}
        return rowsForClient(result,clientId);
      })());
      return snapshots.get(clientId);
    }

    const ptRead=ptReads.createReader(token,{context:{clients,data:input=>snapshot(input.clientId)}});
    const lookupAcquisition=async id=>(await read(actor,{table:'acquisizioni',query:new URLSearchParams({
      select:'id,nome,cognome,stato,followup,updated_at,impressioni',...(id?{id:'eq.'+id}:{}),order:'id.asc',
    }).toString()},database)).filter(ptLead);

    async function readApp(app,args) {
      if(app===ptReader.name){
        const data=ptSections.includes(args?.sezione)&&ptReads.valid(args)?await ptRead(args):{errore:'Filtri Portale PT non validi.'};
        return {fonte:'Portale PT',nominativo:true,data};
      }
      const n=args?.pagina;
      if(!Number.isInteger(n)||n<1||n>10000||!(args.contatto===null||nonempty(args.contatto))) {
        return {fonte:'Acquisizione PT',nominativo:true,data:{errore:'Indica un contatto o chiedi l’elenco di Acquisizione PT.'}};
      }
      const results=matching(await lookupAcquisition(),args.contatto,name);
      const size=12;
      return {fonte:'Acquisizione PT',nominativo:true,data:{risultati:results.slice((n-1)*size,n*size).map(row=>({
        contatto:name(row),stato:row.stato||null,followup:row.followup||null})),totale:results.length,prossima_pagina:n*size<results.length?n+1:null}};
    }

    async function prepareProgram(args) {
      if(!nonempty(args?.cliente)||!nonempty(args?.scheda))return {data:{chiarimento:'Indica cliente e scheda PT da attivare.'}};
      const found=matching((await clients()).filter(visibleClient),args.cliente,name);
      if(found.length!==1)return {data:{chiarimento:'Identifica un cliente PT univoco.',clienti:found.slice(0,8).map(name)}};
      const [match]=found;
      if(!idValid(match.id))fail('Cliente PT non disponibile.',404);
      const current=await snapshot(match.id);
      const [client]=current.clients;
      if(!client||client.pt_assegnato!==identity.id)fail('Il Portale PT consente di attivare schede dei clienti assegnati a te.',403);
      const active=current.currentPrograms[0]?.program_id||null;
      const programs=matching(current.programs.filter(row=>!row.data?.archived),args.scheda,title);
      if(programs.length!==1)return {data:{chiarimento:'Identifica una scheda attivabile univoca.',schede:programs.slice(0,8).map(title)}};
      const [program]=programs;
      if(program.id===active)return {data:{cliente:name(client),scheda:title(program),stato:'già attiva'}};
      const previous=current.programs.find(row=>row.id===active);
      const summary={kind:'pt-program',client:name(client),program:title(program),previous:previous?title(previous):'Nessuna selezione esplicita'};
      return {data:{cliente:summary.client,scheda:summary.program,precedente:summary.previous},summary,
        plan:{clientId:match.id,programId:program.id,expectedProgram:active,updatedAt:program.updated_at||null}};
    }

    async function confirmProgram(_actor,plan) {
      const current=await snapshot(plan.clientId,true);
      const [client]=current.clients;
      if(!client||client.pt_assegnato!==identity.id)fail('Il cliente non è assegnato al tuo profilo PT.',403);
      const target=current.programs.find(row=>row.id===plan.programId&&!row.data?.archived);
      if(!target||(target.updated_at||null)!==plan.updatedAt)fail('La scheda è cambiata. Chiedi una nuova proposta.',409);
      const active=current.currentPrograms[0]?.program_id||null;
      if(active===plan.programId)return {kind:'pt-program',program:title(target),already:true};
      if(active!==plan.expectedProgram)fail('La scheda attiva è cambiata. Chiedi una nuova proposta.',409);
      const saved=await pt({action:'set_current_program',programId:plan.programId});
      if(saved.currentProgramId!==plan.programId||(await snapshot(plan.clientId,true)).currentPrograms[0]?.program_id!==plan.programId) {
        fail('Il Portale PT non ha confermato la rilettura della scheda attiva.',503);
      }
      return {kind:'pt-program',program:title(target)};
    }

    async function prepareFollowup(args) {
      if(!nonempty(args?.contatto)||!isoDate(args.followup)||args.followup<date())return {data:{chiarimento:'Indica contatto e data del prossimo follow-up.'}};
      const found=matching(await lookupAcquisition(),args.contatto,name);
      if(found.length!==1)return {data:{chiarimento:'Identifica un contatto univoco in Acquisizione PT.',contatti:found.slice(0,8).map(name)}};
      const [contact]=found;
      if(!idValid(contact.id)||!contact.updated_at)fail('Il contatto non è verificabile.',409);
      if(contact.followup===args.followup)return {data:{contatto:name(contact),followup:contact.followup,stato:'già programmato'}};
      const summary={kind:'acquisition-followup',client:name(contact),fromDate:contact.followup||null,toDate:args.followup};
      return {data:{contatto:summary.client,da:summary.fromDate,a:summary.toDate},summary,
        plan:{contactId:contact.id,updatedAt:contact.updated_at,date:args.followup}};
    }

    async function confirmFollowup(_actor,plan) {
      const [contact]=await lookupAcquisition(plan.contactId);
      if(!contact)fail('Contatto non disponibile in Acquisizione PT.',404);
      if(contact.followup===plan.date)return {kind:'acquisition-followup',date:plan.date,already:true};
      if(contact.updated_at!==plan.updatedAt||plan.date<date())fail('Il contatto o la data sono cambiati. Chiedi una nuova proposta.',409);
      const query=new URLSearchParams({id:'eq.'+contact.id,updated_at:'eq.'+plan.updatedAt});
      const response=await acquisitionHandler({httpMethod:'POST',body:JSON.stringify({accessToken:token,
        table:'acquisizioni',method:'PATCH',query:query.toString(),body:{followup:plan.date}})});
      if(response.statusCode!==200)fail('Acquisizione PT non ha confermato il salvataggio. Verifica il contatto e riprova.',response.statusCode);
      const [saved]=await lookupAcquisition(plan.contactId);
      if(saved?.followup!==plan.date)fail('La rilettura del follow-up non ha confermato la data.',503);
      return {kind:'acquisition-followup',date:plan.date};
    }

    return {schemas:[ptReader,acquisitionReader],invoke:readApp,commands:[
      {kind:'pt-program',source:'Portale PT',schema:programTool,preview:prepareProgram,confirm:confirmProgram},
      {kind:'acquisition-followup',source:'Acquisizione PT',schema:followupTool,preview:prepareFollowup,confirm:confirmFollowup},
    ]};
  };
}

module.exports={makeStudioApps};

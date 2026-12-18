'use strict';

const {createHash}=require('node:crypto');
const {visibleClient}=require('./pt-client-scope');

const fault=(message,statusCode=409)=>{throw Object.assign(Error(message),{statusCode});};
const time=value=>String(value||'').slice(0,5);
const minute=value=>{const [hours,minutes]=time(value).split(':').map(Number);return hours*60+minutes;};
const label=row=>[row?.nome,row?.cognome].filter(Boolean).join(' ');
const dateValid=value=>{
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;
  const at=new Date(value+'T12:00:00Z');
  return Number.isFinite(at.getTime())&&at.toISOString().slice(0,10)===value;
};
const timeValid=value=>typeof value==='string'&&/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const statusFor={iberna:'Ibernato',elimina:'Eliminato'};
const appointmentFields=['id','service_id','client_ids','operator_id','date','start_time','duration_min','buffer_min','status','notes'];
const snapshot=row=>appointmentFields.map(key=>row[key]);
const text={type:['string','null']};
const tool=(name,description,properties)=>({type:'function',name,description,strict:true,
  parameters:{type:'object',properties,required:Object.keys(properties),additionalProperties:false}});

const lifecycleTool=tool('prepara_stato_cliente',
  'Prepara l’ibernazione o l’eliminazione di un cliente dal Calendario. Entrambe usano lo Storico e mantengono pacchetto e pagamenti. Usa la scelta esplicita della Direzione. La conferma avviene fuori dalla chat.',
  {cliente:text,azione:{type:'string',enum:Object.keys(statusFor)}});
const moveTool=tool('prepara_spostamento_seduta',
  'Prepara lo spostamento di una seduta prenotata, mantenendo operatore e partecipanti. Usa le date YYYY-MM-DD di Roma. Passa null per data o ora della seduta di partenza se non indicata. Passa null per una destinazione mancante. Non scegliere fra più sedute.',
  {cliente:text,dal_giorno:text,dall_ora:text,al_giorno:text,all_ora:text});

function makePlanning({database,date,findCustomer}) {
  async function rows(table, filters) {
    const result=[];
    for(let offset=0;offset<50000;offset+=500){
      const query=new URLSearchParams({...filters,order:'id.asc',offset,limit:500});
      const page=await database(table,{query:'?'+query});
      if(!Array.isArray(page))fault('Calendario non leggibile. Riprova.',503);
      result.push(...page);
      if(page.length<500)return result;
    }
    fault('Lettura del Calendario incompleta.',503);
  }

  const future=(id,today)=>rows('appointments',{select:appointmentFields.join(','),date:'gte.'+today,
    status:'eq.prenotato',client_ids:'cs.'+JSON.stringify([id])});

  async function lifecycle(args) {
    if(!Object.hasOwn(statusFor,args?.azione||''))return {data:{chiarimento:'Indica se vuoi ibernare o eliminare dal Calendario.'}};
    const result=await findCustomer(args.cliente);
    if(!result.customer)return {data:result.data};
    const [customer]=await rows('clients',{select:'id,nome,cognome,active,stato_abbonamento,updated_at',id:'eq.'+result.customer.id});
    if(!customer||!visibleClient(customer)||!customer.updated_at)fault('Il cliente è cambiato. Riprova.');
    const appointments=await future(customer.id,date());
    const target=statusFor[args.azione];
    return {summary:{kind:'lifecycle',client:label(customer),target,appointments:appointments.length},
      plan:{clientId:customer.id,target,updatedAt:customer.updated_at,expected:hash(appointments.map(snapshot))},
      data:{cliente:label(customer),stato:target,prenotazioni_da_aggiornare:appointments.length,
        effetto:'La scheda passa allo Storico. Pacchetto, pagamenti e sedute già chiuse restano disponibili.'}};
  }

  async function checkSlot(appointment, day, start) {
    const end=minute(start)+Number(appointment.duration_min);
    if(!Number.isFinite(end)||end>1440)fault('La seduta oltrepassa la fine del giorno.');
    const [sameDay,operators]=await Promise.all([
      rows('appointments',{select:'id,operator_id,client_ids,start_time,duration_min',date:'eq.'+day,status:'neq.annullato'}),
      rows('operators',{select:'id,nome,cognome,active',id:'eq.'+appointment.operator_id}),
    ]);
    if(operators.length!==1||operators[0].active===false)fault('Il PT assegnato non è disponibile.');
    const conflicts=sameDay.filter(row=>row.id!==appointment.id&&minute(row.start_time)<end&&
      minute(start)<minute(row.start_time)+Number(row.duration_min));
    if(conflicts.some(row=>row.operator_id===appointment.operator_id))fault('Il PT ha già un impegno in quella fascia. Indica un altro orario.');
    if(conflicts.some(row=>row.client_ids?.some(id=>appointment.client_ids.includes(id))))fault('Un partecipante ha un altro appuntamento in quella fascia.');
    return label(operators[0]);
  }

  async function move(args) {
    const today=date();
    if(!dateValid(args?.al_giorno)||args.al_giorno<today||!timeValid(args.all_ora))return {data:{chiarimento:'Indica il nuovo giorno e l’orario della seduta.'}};
    if((args.dal_giorno!==null&&!dateValid(args.dal_giorno))||(args.dall_ora!==null&&!timeValid(args.dall_ora))) {
      return {data:{chiarimento:'Indica il giorno o l’ora della seduta di partenza.'}};
    }
    const result=await findCustomer(args.cliente);
    if(!result.customer)return {data:result.data};
    const {customer}=result;
    const found=(await future(customer.id,today)).filter(row=>(!args.dal_giorno||row.date===args.dal_giorno)&&
      (!args.dall_ora||time(row.start_time)===args.dall_ora));
    if(found.length!==1)return {data:{chiarimento:found.length?'Indica quale seduta vuoi spostare.':'Non risulta una seduta futura con questi dati.',
      sedute:found.slice(0,8).map(row=>({data:row.date,ora:time(row.start_time)}))}};
    const [appointment]=found;
    if(!appointment.operator_id)fault('La seduta deve avere un operatore assegnato.');
    if(appointment.date===args.al_giorno&&time(appointment.start_time)===args.all_ora)fault('La seduta è già in quell’orario.');
    const operator=await checkSlot(appointment,args.al_giorno,args.all_ora);
    const summary={kind:'move',client:label(customer),operator,fromDate:appointment.date,fromTime:time(appointment.start_time),
      toDate:args.al_giorno,toTime:args.all_ora,participants:appointment.client_ids.length};
    return {summary,plan:{appointmentId:appointment.id,expected:hash(snapshot(appointment)),fromDate:appointment.date,fromTime:appointment.start_time,
      toDate:summary.toDate,toTime:summary.toTime},
      data:{cliente:summary.client,operatore:operator,da:summary.fromDate+' '+summary.fromTime,
        a:summary.toDate+' '+summary.toTime,partecipanti:summary.participants}};
  }

  async function saveLifecycle(actor,plan) {
    const [client]=await rows('clients',{select:'id,active,stato_abbonamento,updated_at',id:'eq.'+plan.clientId});
    if(client?.active===false&&client.stato_abbonamento===plan.target)return {kind:'lifecycle',target:plan.target,already:true};
    const appointments=await future(plan.clientId,date());
    if(client?.updated_at!==plan.updatedAt||hash(appointments.map(snapshot))!==plan.expected)fault('Cliente o prenotazioni cambiati. Chiedi una nuova proposta.');
    const result=await database('rpc/calendar_client_lifecycle',{method:'POST',body:{p_actor_id:actor.id,p_request_id:plan.requestId,
      p_payload:{clientId:plan.clientId,action:'archive',status:plan.target,expectedUpdatedAt:plan.updatedAt,expectedAppointments:appointments}}});
    if(result?.client?.id!==plan.clientId||result.client.active!==false||result.client.stato_abbonamento!==plan.target)fault('Stato cliente in verifica. Riprova dallo stesso riepilogo.',503);
    const [persisted]=await rows('clients',{select:'id,active,stato_abbonamento',id:'eq.'+plan.clientId});
    if(persisted?.active!==false||persisted.stato_abbonamento!==plan.target)fault('Rilettura cliente non confermata. Riprova dallo stesso riepilogo.',503);
    return {kind:'lifecycle',target:plan.target,appointments:appointments.length};
  }

  async function saveMove(actor,plan) {
    const get=async()=> (await rows('appointments',{select:appointmentFields.join(','),id:'eq.'+plan.appointmentId}))[0];
    const before=await get();
    const atDestination=row=>row?.status==='prenotato'&&row.date===plan.toDate&&time(row.start_time)===plan.toTime;
    if(atDestination(before)&&hash(snapshot({...before,date:plan.fromDate,start_time:plan.fromTime}))===plan.expected) {
      return {kind:'move',date:plan.toDate,time:plan.toTime,already:true};
    }
    if(!before||hash(snapshot(before))!==plan.expected||before.status!=='prenotato'||plan.toDate<date())fault('La seduta è cambiata. Chiedi una nuova proposta.');
    await checkSlot(before,plan.toDate,plan.toTime);
    const result=await database('rpc/calendar_audit_write',{method:'POST',body:{p_actor_id:actor.id,p_actor_role:'owner',p_source:'calendar',
      p_request_id:plan.requestId,p_operation:'save',p_payload:{appointment:{...before,date:plan.toDate,start_time:plan.toTime},expected:before}}});
    if(!atDestination(result?.appointment)||!atDestination(await get()))fault('Spostamento in verifica. Riprova dallo stesso riepilogo.',503);
    return {kind:'move',date:plan.toDate,time:plan.toTime,warning:Boolean(result.planning_warnings?.length||result.warnings?.length)};
  }

  return [
    {kind:'lifecycle',schema:lifecycleTool,preview:lifecycle,confirm:saveLifecycle},
    {kind:'move',schema:moveTool,preview:move,confirm:saveMove},
  ];
}

module.exports={makePlanning};

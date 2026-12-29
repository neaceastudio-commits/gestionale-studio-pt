'use strict';
const {createHash}=require('node:crypto');
const stamp=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const owner=(actor,id)=>{
 if(!actor||actor!==id||process.env.CALENDAR_RENEWALS_V2!=='enabled')
  throw Object.assign(Error('Riesame riservato alla Direzione.'),{status:403})
};
function connect(db,approverId){
 const rpc=(op,body)=>db('rpc/calendar_renewal_review',{method:'POST',body:{p_action:op,p_input:body}});
 const cards=actor=>{owner(actor,approverId);return rpc('cards',{actor})};
 const call=(actor,p,op,body={})=>rpc('review',{actor,id:p.id,version:p.version,op,body});
 async function review(actor,input){
  const found=(await cards(actor)).find(x=>x.id===input.id);
  if(!found||found.version!==input.version||!['pending','confirmed'].includes(found.state))
   throw Error('Rinnovo già cambiato. Rileggi le proposte.');
  if(input.action==='resumeReview'){
   if(!found.reviewed||!found.current||found.open)throw Error('Attivazione sospesa. Verifica consenso e saldo.');
   return call(actor,found,'activate')
  }
  if(found.reviewed)throw Error('Decisione già registrata. Rileggi lo stato del ciclo.');
  const v=await call(actor,found,'preview');
  if(input.action==='previewReview'){
   return {id:v.id,version:v.version,stamp:stamp(v),people:v.people,charges:v.charges,missing:v.missing,
    dangling:v.dangling,legacy:v.legacy,shared:v.shared,alternate:v.alternate,start:v.start,first:v.first,
    old:v.plan.startDate,seats:v.seats.map(({id,d,time,tr})=>({id,d,time,tr})),remaining:v.remaining}
  }
  if(input.stamp!==stamp(v))throw Error('Agenda cambiata. Rileggi i dettagli prima di confermare.');
  return call(actor,found,'confirm',{snapshot:v,decision:input.decision});
 }
 async function afterLesson(actor,result){
  const a=result.appointment;
  if(actor!==approverId||!a||!['pt11','pt12'].includes(a.service_id)||
      !(a.status==='fatto'||a.status==='noshow'&&a.notes?.includes('[ASSENZA-SCALATA]')))return;
  const matches=(await cards(actor)).filter(x=>x.state==='confirmed'&&x.people.some(id=>a.client_ids.includes(id)));
  if(!matches.length)return;
  if(matches.length!==1)throw Error('Più rinnovi da verificare');
  const [p]=matches;
  if(p.open)return {...result,renewalState:'confirmed'};
  if(!p.current||!p.reviewed)throw Error('Verifica la decisione della Direzione.');
  const saved=await call(actor,p,'activate');
  if(saved.state!=='activated')throw Error('Rileggi il pacchetto');
  const view=await rpc('readback',{actor,id:p.id});
  const merged=(old,fresh)=>[...new Map([...(old||[]),...fresh].map(x=>[x.id,x])).values()];
  return {...result,renewalState:'activated',clients:merged(result.clients,view.clients),
    renewal_appointments:merged(result.renewal_appointments,view.currentBookings)}
 }
 async function protect(actor,id){
  if(id&&(await cards(actor)).some(p=>p.id===id&&['pending','confirmed'].includes(p.state)))
   throw Error('Apri il riesame della Direzione in Rinnovi previsti.')
 }
 return {review,cards,afterLesson,protect}
}
// Opt-in dopo la migrazione. Il controllo periodico resta indipendente.
const enabled=()=>process.env.CALENDAR_RENEWALS_V2==='enabled'&&process.env.CALENDAR_RENEWALS_REVIEW==='enabled';
module.exports={connect,enabled};

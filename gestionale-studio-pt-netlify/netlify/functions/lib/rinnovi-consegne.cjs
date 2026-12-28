'use strict'
const {randomUUID}=require('node:crypto')
const {createService,upstream}=require('./calendar-client-finance.js')
// A lease serialises competing reopenings. A lost acknowledgement is retried
// against the same external movement id, never against its amount/date.
async function reconcile(db,actor,state,deliver){
 const id=state.id
 const rpc=(action,body={})=>db('rpc/calendar_rinnovi_v2',{method:'POST',body:{p_actor:actor,p_input:{action,id,...body}}})
 let report=await rpc('receipts')
 if(deliver && report.bound && process.env.CALENDAR_RENEWALS_DELIVERY==='enabled'){
  const finance=createService({db,upstream})
  for(const {rev,destinazione,contenuto} of report.jobs){
   if(destinazione!=='Incassi')continue
   const ticket=randomUUID()
   if(!(await rpc('claim',{ticket,rev})).ok)break
   try{
    const ack=await finance.proposalPayment({role:'owner',id:actor},{id,...contenuto})
    if(ack.confirmed!==true||!ack.id)throw Error('Riscontro assente')
    await rpc('ack',{ticket,rev,target:destinazione,reference:ack.id})
   }catch{
    await rpc('release',{ticket,rev}).catch(()=>{})
    break
   }
  }
  if(report.jobs.length)report=await rpc('receipts')
 }
 const pending=[...new Set(report.jobs.map(j=>j.destinazione))]
 if(report.apple)pending.push('Apple')
 const cash={...state.cash}
 let suspended=0
 for(const x of report.jobs)if(x.destinazione==='Incassi'){
  const k=x.contenuto.key
  if(cash[k]){suspended+=cash[k].value;delete cash[k]}
 }
 return {pending,suspended,cash,decision:report.declined===true&&Object.keys(cash).length>0}
}
module.exports={reconcile}

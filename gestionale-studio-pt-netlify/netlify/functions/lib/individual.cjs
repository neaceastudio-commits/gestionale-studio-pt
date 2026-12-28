const crypto=require('node:crypto'),engine=require('./expected-renewals')
function review(cs,plan,id,existing=[],version=0){
 const items=engine.appointmentsFor({id,plan},[],plan.startDate,cs,existing)
 return items.map(a=>{
  const hash=crypto.createHash('sha256').update(JSON.stringify([id,plan.slots.map(s=>[s.day,s.time,s.duration,s.operatorId]),(plan.periods||[]).map(z=>[z.from,z.slots.map(s=>[s.day,s.time,s.duration,s.operatorId])]),...(plan.choice?[plan.choice]:[]),plan.startDate,plan.clients.map(c=>[c.sessions,c.amount]),cs.map(c=>[c.id,c.updated_at]),a.date,a.start_time,a.duration_min,a.operator_id,a.service_id])).digest('hex')
  a.id='hold_'+hash
  a.notes+='\n[APPROVAZIONE-NOTIFICA-RICHIESTA]'
  // The original reservation key included the price and quantity. Recognise an
  // unchanged booking by proposal, participants, service and exact slot as well.
  const held=existing.find(x=>x.id===a.id)||existing.find(x=>
    x.status==='prenotato'&&x.notes?.includes('[RINNOVO-PREVISTO '+id+']')&&
    x.service_id===a.service_id&&x.operator_id===a.operator_id&&x.duration_min===a.duration_min&&
    x.date===a.date&&x.start_time.slice(0,5)===a.start_time&&
    JSON.stringify(x.client_ids)===JSON.stringify(a.client_ids));
  if(held)a.id=held.id
  if(held&&(held.status!=='prenotato'||held.date!==a.date||held.start_time.slice(0,5)!==a.start_time))throw Error('Riserva da verificare')
  return {date:a.date,time:a.start_time,minutes:a.duration_min,pt:a.operator_id,service:a.service_id,held:!!held,
   payload:{id,version,plan:{...plan,individual:true},clients:cs.map(c=>({id:c.id,expectedUpdatedAt:c.updated_at})),appointment:a}}
 })
}
module.exports={review}
module.exports.handle=async function(actor,input,s,db){
 const first=s.clients.find(c=>c.id===input.client)
 if(!first)throw Error('Pacchetto assente')
 if(s.issues[first.id])throw Error(s.issues[first.id])
 if(first.pt_partner_id&&!s.clients.some(x=>x.id===first.pt_partner_id&&x.active!==false&&x.pt_partner_id===first.id))throw Error('Coppia corrente incompleta o inattiva.')
 const cs=first.pt_partner_id?[first,s.clients.find(c=>c.id===first.pt_partner_id)].sort((a,b)=>a.id.localeCompare(b.id)):[first]
 for(const c of cs){
 if(s.issues[c.id])throw Error(s.issues[c.id])
 if(!c.package_types?.includes(cs.length===1?'PT 1:1':'PT 1:2')||c.package_types.includes(cs.length===1?'PT 1:2':'PT 1:1'))throw Error('Pacchetto PT e partecipanti discordanti.')
 }
 const group=cs.map(c=>c.id)
 const open=s.proposals.filter(x=>['pending','confirmed'].includes(x.state)&&x.client_ids.some(i=>group.includes(i)&&!x.excludedIds.includes(i)))
 if(open.length>1)throw Error('Più rinnovi aperti')
 const obsolete=open.find(x=>cs.length===1&&first.package_types.includes('PT 1:1')&&!first.package_types.includes('PT 1:2')&&x.plan.serviceId==='pt12'&&x.client_ids.length===2&&x.state==='confirmed'&&!s.appointments.some(a=>a.notes?.includes('[RINNOVO-PREVISTO '+x.id+']')&&a.status!=='annullato'))
 if(obsolete&&input.action!=='review')throw Error('Riallineare prima il rinnovo condiviso')
 const p=obsolete?null:s.proposals.find(x=>['pending','confirmed'].includes(x.state)&&x.client_ids.some(i=>group.includes(i)&&!x.excludedIds.includes(i)))
 if(p&&(!p.plan.individual||p.state!=='pending'))throw Error('Verifica la proposta esistente')
 const start=p?.plan.startDate||input.start,count=p?.plan.clients[0].sessions||input.count
 if(!Number.isInteger(count)||count<1||count>100||!/^\d{4}-\d\d-\d\d$/.test(start))throw Error('Verifica decorrenza e numero sedute')
 const day=new Date(Date.parse(start+'T12:00Z')-86400000).toISOString().slice(0,10)
 const plan=p?.plan||engine.infer(cs.map(c=>({...c,sessions_total:count})),[],day)
 if(!p&&input.choice!=null)plan.choice=input.choice
 if(cs.length===1&&!p){
 const src=plan.clients[0].source
 const link=s.links.find(l=>l.client_id===first.id&&l.source_key===src.cycleId+'|'+src.start&&l.split_start)
 if(link&&link.split_start!==start)throw Error('Decorrenza diversa dal ciclo separato');if(link?.skip_day)plan.skipDay=link.skip_day
 }
 if(plan.issue)throw Error(plan.issue)
 if(!p&&s.proposals.some(x=>x!==obsolete&&x.plan.clients.some(y=>!x.excludedIds.includes(y.id)&&plan.clients.some(z=>y.id===z.id))))throw Error('Ciclo già proposto')
 const id=p?.id||input.id||crypto.randomUUID()
 if(!p&&s.allIds.includes(id))throw Error('Identificativo già usato. Ricarica il ciclo.')
 if(!p)for(const c of plan.clients)c.cycleId='expected_'+crypto.createHash('sha256').update(JSON.stringify([id,c.id,c.source])).digest('hex').slice(0,32)
 const items=review(cs,plan,id,s.appointments,p?.version||0)
 if(input.action==='review')return {id,alignment:engine.alignment(p,s),version:p?.version??null,start,count,group,choice:plan.choice,blocked:!!obsolete,items:items.map(({payload,...row})=>({...row,code:payload.appointment.id}))}
 if(s.appointments.some(a=>a.status==='prenotato'&&a.notes?.includes('[RINNOVO-PREVISTO '+id+']')&&!items.some(x=>x.payload.appointment.id===a.id)))throw Error('Piano cambiato, verificare riserve')
 const chosen=items.find(x=>x.payload.appointment.id===input.approved)
 if(!chosen||input.id!==id||input.approved!==input.code)throw Error('Aggiorna l’anteprima')
 if(chosen.held)return {id,held:true}
 return db('rpc/lab_reserve',{method:'POST',body:{actor_id_in:actor,data_in:{...chosen.payload,approved:input.approved}}})
}

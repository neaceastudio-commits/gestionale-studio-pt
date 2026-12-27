const {test}=require('node:test'), assert=require('node:assert/strict')
const mod=require('../netlify/functions/lib/expected-renewals')
const inspect=async run=>(await import('../netlify/functions/expected-renewals-scheduled.mjs')).inspect(run)
function fixture(){
 const clients=[],proposals=[],links=[],proof=[],appointments=[]
 const start='2026-10-01'
 function add(kind,verdict,pair=false){
  const id='r'+proposals.length
  const ids=pair?[id+'a',id+'b']:[id+'a']
  const plan={serviceId:pair?'pt12':'pt11',clients:[],startDate:'2027-01-05',fixedMinutes:60,slots:[{day:2,time:'17:00',duration:60,operatorId:'t'}]}
  const sources={}
  for(const [i,c] of ids.entries()){
   const noLedger=kind==='absent'||kind==='legacy'&&i===1
   const cycleId=kind==='current'?'id'+c:''
   const source={cycleId,start}
   sources[c]={...source}
   const l={version:1,cycles:[{id:cycleId,legacy:!cycleId,startDate:start,operatorId:'t',closedAt:''}]}
   const schedule={version:1,cycle:source,patterns:[{from:start,slots:plan.slots}]}
   const notes=(noLedger?'':'[NEACEA-PACKAGE-LEDGER-V1]'+JSON.stringify(l)+'[/NEACEA-PACKAGE-LEDGER-V1]')+
     (noLedger?'[NEACEA-SCHEDULE-V1]'+JSON.stringify(schedule)+'[/NEACEA-SCHEDULE-V1]':'')
   clients.push({id:c,active:true,pt_assegnato:'t',pt_partner_id:ids[1-i]||null,package_types:[pair?'PT 1:2':'PT 1:1'],notes,data_conferma:start,sessions_total:1,sessions_remaining:1})
   links.push({client_id:c,proposal_id:id,source_key:cycleId+'|'+start})
   plan.clients.push({id:c,source,sessions:1})
  }
  proposals.push({id,state:'pending',client_ids:ids,plan,version:3})
  proof.push({pid:id,rev:3,sources,verdict})
  appointments.push({id:'s'+id,date:'2027-01-05',start_time:'17:00',duration_min:60,client_ids:ids,status:'prenotato',operator_id:'t',service_id:plan.serviceId,notes:'[RINNOVO-PREVISTO '+id+']'})
 }
 const db=async(t,o)=>{
  if(t==='rpc/calendar_reserved_review')return structuredClone(proof)
  assert.ok(!o.method||o.method==='GET','no write')
  const rows={clients,appointments,calendar_expected_renewals:proposals,calendar_expected_renewal_clients:links}[t]
  assert.ok(rows);return structuredClone(rows)
 }
 const svc=mod.createService({db})
 return {add,proof,clients,proposals,links,appointments,svc,run:()=>svc.run('test','2026-12-27')}
}
function batch(){
 const f=fixture()
 for(const verdict of ['review','covered','covered','review','covered'])f.add('current',verdict,f.proposals.length===2)
 f.add('legacy','covered');f.add('legacy','conflict');f.add('absent','covered');f.add('legacy','covered',true)
 return f
}
test('nine existing plans, six covered, two checks, one conflict, no generated preview or write',async()=>{
 const f=batch(),before=JSON.stringify(f)
 const r=await f.run()
 assert.equal(r.results.length,9)
 const response=await inspect(f.run),s=await response.json()
 assert.equal(response.status,207)
 assert.deepEqual([s.covered,s.previews,s.review,s.failures],[6,0,3,0])
 assert.deepEqual(s.reasons,{verifica_riserve:2,conflitto_riserve:1})
 assert.equal(JSON.stringify(f),before)
 assert.deepEqual(await f.run(),r)
})
test('paired legacy record does not become an inactive partner and writes stay guarded',async()=>{
 const f=fixture();f.add('legacy','covered',true)
 const view=await f.svc.handle('owner',{action:'list'})
 assert.ok(Object.values(view.issues).every(s=>s.includes('Date già riservate')))
 await assert.rejects(f.svc.handle('owner',{action:'edit',id:'r0',version:3}),/Verifica ciclo/)
})
test('a complete reserved plan is a useful check, not a new preview',async()=>{
 const f=fixture();f.add('current','covered')
 const r=await inspect(f.run);assert.equal(r.status,200);assert.equal((await r.json()).covered,1)
})
for(const [why,change] of Object.entries({
 'missing proof':f=>f.proof.pop(),
 'wrong source':f=>f.proof[0].sources.r0a.start='2026-03-01',
 'replaced version':f=>f.proof[0].rev++,
 'ambiguous':f=>f.proof.push(f.proof[0]),
 'unrecognized':f=>f.proof[0].verdict='done',
 'stale link':f=>f.links[0].source_key='|2020-06-06',
 'missing booking':f=>f.appointments.pop(),
 'cancelled':f=>f.appointments[0].status='annullato',
 'wrong group':f=>f.appointments[0].client_ids=['r0b'],
 'incomplete proof':f=>delete f.proof[0].sources.r0b,
 'separated pair':f=>f.clients[1].pt_partner_id=null,
 'corrupt ledger':f=>f.clients[0].notes=f.clients[0].notes.replace('"legacy":true','"legacy":false'),
 'extra slot':f=>f.appointments.push(f.appointments[0]),
 'expired date':f=>f.appointments[0].date='2026-12-26',
 'invalid duration':f=>f.appointments[0].duration_min=15
}))test('keep alert on '+why,async()=>{
 const f=fixture();f.add('legacy','covered',true);change(f)
 const r=await f.run()
 assert.ok(r.results.some(x=>x.error))
 assert.ok(!r.results.some(x=>x.reservation))
 await assert.rejects(inspect(f.run),/RINNOVI_ZERO_UTILI/)
})
test('unrelated errors still fail, unavailable verification is not a successful check',async()=>{
 await assert.rejects(inspect(async()=>({results:[{id:'p',reservation:'covered'},{id:'other',error:'unexpected'}]})),/RINNOVI_GUASTO/)
 await assert.rejects(inspect(async()=>{throw Error('offline')}),/RINNOVI_LETTURA/)
 await assert.rejects(inspect(async()=>({results:[{id:'p',reservation:'conflict'}]})),/RINNOVI_ZERO_UTILI/)
})
test('a broken schedule marker cannot be mistaken for missing history',async()=>{
 const f=fixture();f.add('current','covered')
 f.clients[0].notes+='[/NEACEA-SCHEDULE-V1]'
 assert.ok((await f.run()).results.some(x=>x.error))
})
test('proof alone cannot remove the alert for an ambiguous calendar',async()=>{
 const f=fixture();f.add('legacy','covered')
 f.clients[0].notes+='[NEACEA-SCHEDULE-V1]{}[/NEACEA-SCHEDULE-V1]'.repeat(2)
 assert.ok((await f.run()).results.some(x=>x.error))
})
test('exact volume and states, only existing sessions counted once',async()=>{
 const f=batch()
 const sizes=[8,12,8,8,4,8,8,8,8]
 f.proposals.forEach((p,i)=>{
  p.state=[2,4].includes(i)?'confirmed':'pending'
  p.plan.clients.forEach(c=>c.sessions=sizes[i])
  for(let n=1;n<sizes[i];n++)f.appointments.push({...f.appointments[i],id:'copy-'+i+'-'+n,date:new Date(Date.UTC(2027,0,5+n*7)).toISOString().slice(0,10)})
 })
 assert.equal(f.appointments.length,72)
 const r=await f.run()
 assert.equal(r.results.length,9)
 assert.equal(r.results.reduce((n,x)=>n+(x.reservation==='covered'?sizes[Number(x.id.slice(1))]:0),0),48)
 assert.deepEqual(await f.svc.tick('2026-12-27'),{review:3,proposals:0})
})

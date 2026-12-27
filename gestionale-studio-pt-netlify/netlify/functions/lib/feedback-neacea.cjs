'use strict'
const {createHmac}=require('node:crypto')
const {viste}=require('./segnalazioni-schema.cjs')
const target='https://signal.openbot.run/v1/webhooks/95d4bf34-5aed-4e28-8f07-628909fdc30d'
const topics={
 rinnovi:/rinnov|pacchett/,sincronizzazione:/sincronizz|apple|icloud/,
 accesso:/login|accesso|acced|entrare|autentic/,
 salvataggio:/salv|registrazion/,caricamento:/carica|lent|blocca/,
 orari:/orari|prenotaz|appuntament|sovrappos/,
 visualizzazione:/visualizz|scherm|grafic|leggibil|vedo/
}
const runtime=()=>({secret:process.env.WEBHOOK_SECRET_7AF595D7E57A42A488FA1B0F56822204,fetch:globalThis.fetch,now:Date.now})
function event(row){
 const {id:ref,app,vista,tipo}=row
 if(typeof ref!=='string'||!/^[a-f0-9]{12}$/.test(ref)||typeof app!=='string'||typeof vista!=='string'||!Object.hasOwn(viste,app)||!Object.hasOwn(viste[app],vista)||!['Malfunzionamento','Suggerimento','Nota','Altro'].includes(tipo))throw Error('Formato')
 const tema=Object.keys(topics).find(k=>topics[k].test(String(row.testo).toLowerCase()))||'generico'
 return {type:'neacea.feedback.created',data:{versione:1,ref,app,vista,tipo,tema}}
}
async function notify(row,io=runtime()){
 const body=JSON.stringify(event(row)),id='feedback-'+row.id,ts=String(Math.floor(io.now()/1000))
 if(!io.secret)return 'configurazione'
 const signature=createHmac('sha256',io.secret).update(ts+'.'+id+'.'+body).digest('hex')
 const res=await io.fetch(target,{method:'POST',redirect:'error',cache:'no-store',credentials:'omit',
  signal:AbortSignal.timeout(2400),body,headers:{'content-type':'application/json','x-openbot-timestamp':ts,
  'x-openbot-delivery-id':id,'x-openbot-signature':'sha256='+signature}})
 if(res.status===202||res.status===200)return 'accettato'
 return [400,401,404,413].includes(res.status)?'configurazione':'attesa'
}
// Authoritative receipt and conditional lease are separate from v1/ feedback.
// A secondary, rebuildable index bounds the work for the next submission.
const read={type:'json',consistency:'strong'}
const stateKey=id=>'neacea-state/'+id
const waiting=id=>'neacea-wait/'+id
const idOk=id=>typeof id==='string'&&/^[a-f0-9]{12}$/.test(id)
async function status(s,row){
 if(row.neacea!==1)return 'precedente'
 if(!idOk(row.id))return 'indisponibile'
 try{
  const cur=await s.get(stateKey(row.id),read)
  return ['accettato','configurazione'].includes(cur?.state)?cur.state:'attesa'
 }catch{return 'indisponibile'}
}
async function deliver(s,key,row,io=runtime(),manual=false){
 if(row.neacea!==1||!idOk(row.id)||key!=='v1/'+row.autore+'/'+row.app+'/'+row.chiave)return 'precedente'
 const id=row.id,k=stateKey(id),now=io.now()
 const prev=await s.getWithMetadata(k,read)
 if(prev?.data.state==='accettato'){
  await s.delete(waiting(id)).catch(()=>{})
  return 'accettato'
 }
 if(prev&&(prev.data.until>now||(!manual&&prev.data.after>now)))return status(s,row)
 const tag=require('node:crypto').randomUUID()
 const attempt=(prev?.data.attempt||0)+1
 const claim={tag,attempt,state:'attesa',until:now+30000,after:0}
 const acquired=await s.setJSON(k,claim,prev?{onlyIfMatch:prev.etag}:{onlyIfNew:true})
 if(!acquired.modified)return status(s,row)
 const current=await s.getWithMetadata(k,read)
 if(!current?.etag||current.data.tag!==tag)return status(s,row)
 await s.setJSON(waiting(id),{key,after:now+30000}).catch(()=>{})
 let state
 try{state=await notify(row,io)}catch{state='attesa'}
 const after=now+(state==='configurazione'?1800000:Math.min(3600000,30000*2**Math.min(attempt-1,7)))
 const saved=await s.setJSON(k,{attempt,state,after,until:0},{onlyIfMatch:current.etag})
 if(!saved.modified)return status(s,row)
 if(state==='accettato')await s.delete(waiting(id)).catch(()=>{})
 else await s.setJSON(waiting(id),{key,after}).catch(()=>{})
 return state
}
async function resumeOne(s,exclude,io=runtime()){
 const {blobs}=await s.list({prefix:'neacea-wait/'})
 const ids=blobs.map(b=>b.key.split('/')[1]).filter(x=>idOk(x)&&x!==exclude)
 if(!ids.length)return
 const offset=Math.floor(io.now()/1000)%ids.length
 for(const id of ids.slice(offset).concat(ids.slice(0,offset)).slice(0,4)){
   const pending=await s.get(waiting(id),read)
   if(!pending||pending.after>io.now()||!/^v1\/[a-f0-9]{64}\/[A-Za-z]+\/[a-f0-9-]{36}$/.test(pending.key))continue
   const row=await s.get(pending.key,read)
   if(row?.id===id&&row.neacea===1)return deliver(s,pending.key,row,io)
 }
}
async function saved(s,key,row,io=runtime()){
 const first=deliver(s,key,row,io).catch(async()=>{
  if(idOk(row.id)&&row.neacea===1){
   await s.setJSON(waiting(row.id),{key,after:io.now()+30000},{onlyIfNew:true})
  }
 })
 await Promise.allSettled([first,resumeOne(s,row.id,io)])
}
module.exports={saved,status,deliver}

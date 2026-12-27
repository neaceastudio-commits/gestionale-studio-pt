const relay=require('./lib/feedback-neacea.cjs')
const {connectLambda,getStore}=require('@netlify/blobs'),{gestisci,decisioni}=require('./lib/segnalazioni-schema.cjs'),{createHash}=require('node:crypto')
const hash=x=>createHash('sha256').update(x).digest('hex')
const sites={'https://dashboard-pt.neacea.com':'Dashboard','https://cruscotto-pt.neacea.com':'Cruscotto','https://preventivi.neacea.com':'Preventivi','https://acquisizione.neacea.com':'Acquisizione','https://pt.neacea.com':'PT','https://calendario.neacea.com':'Calendario','https://coaching.neacea.com':'Coaching','https://nutrizione.neacea.com':'Suite'}
const check=x=>{if(!x)throw Error()}
async function read(url,options){
 const r=await fetch(url,{...options,signal:AbortSignal.timeout(6000),redirect:'error'})
 check(r.ok);return r.json()
}
function nome(x){
 const n=[x?.nome||x?.first_name,x?.cognome||x?.last_name].filter(v=>typeof v==='string'&&!v.includes('@')).join(' ').trim()
 return n.slice(0,100)||null
}
async function auth(app,t,nuova){
 check(typeof t==='string'&&t.length>=12&&t.length<=6000&&!/\s/.test(t))
 const json=body=>({method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)})
 if(app==='Suite'){
 check(/^[\w-]{16,128}$/.test(t))
 const x=await read('https://nutrizione.neacea.com/api/gas',json({action:'authToken',token:t}))
 check(x.success===true);return {id:hash('nutrizione:'+t),mittente:nome(x.cliente)||nome(x),ruolo:'cliente'}
 }
 if(app==='Atleta'||app==='Coaching'||app==='Gestionale'){
 const base='https://cdywqyqqmjhgkzwrrixc.supabase.co',apikey=process.env.SUPABASE_SERVICE_ROLE_KEY
 check(apikey&&t.split('.').length===3)
 const {id}=await read(base+'/auth/v1/user',{headers:{apikey,authorization:'Bearer '+t}})
 check(/^[a-f0-9-]{36}$/i.test(id))
 if(app==='Atleta'){
 const rows=await read(base+'/rest/v1/pt_ap_athlete_accounts?select=athlete_id,clients!inner(active)&auth_user_id=eq.'+id+'&clients.active=not.is.false&limit=2',{headers:{apikey,authorization:'Bearer '+apikey}})
 check(rows.length===1&&rows[0].athlete_id)
 return {id:hash('athlete:'+id),mittente:null,ruolo:'cliente'}
 }
 if(app==='Gestionale'){
 const ok=await read(base+'/rest/v1/rpc/coaching_is_coach',{...json({}),headers:{apikey,authorization:'Bearer '+t,'content-type':'application/json'}})
 check(ok===true)
 return {id:hash('gestionale:'+id),mittente:null,ruolo:'pt'}
 }
 const a=await read(base+'/rest/v1/coaching_clients?select=id,first_name,last_name&auth_user_id=eq.'+id+'&pathway_status=neq.archived&limit=2',{headers:{apikey,authorization:'Bearer '+apikey}})
 check(a.length===1);return {id:hash('coach:'+id),mittente:nome(a[0]),ruolo:'cliente'}
 }
 const actor=await require('./lib/calendar-audit-auth').authenticate(t)
 check(actor?.id&&['pt','owner'].includes(actor.role))
 if(app==='Cruscotto')check(actor.role==='owner')
 let mittente=null
 if(nuova)try{
 const rows=await require('./lib/calendar-audit-auth').db('operators',{query:'?select=nome,cognome&id=eq.'+encodeURIComponent(actor.id)+'&limit=1'})
 mittente=nome(rows[0])
 }catch{}
 return {mittente:mittente||(actor.role==='owner'?'Direzione':null),id:hash('studio:'+actor.role+':'+actor.id),ruolo:'pt',owner:actor.role==='owner'}

}
async function handle(e,open,verify=auth,io){
 const origin=e.headers.origin
 let app=Object.hasOwn(sites,origin)?sites[origin]:null
 const headers={'Cache-Control':'private, no-store','Content-Type':'application/json','Vary':'Origin','Access-Control-Allow-Methods':'POST, OPTIONS','Access-Control-Allow-Headers':'Content-Type, Authorization'}
 const reply=(statusCode,x)=>({statusCode,headers,body:JSON.stringify(x)})
 if(!app||e.headers.host!=='calendario.neacea.com')return reply(403,null)
 headers['Access-Control-Allow-Origin']=origin
 if(e.httpMethod==='OPTIONS')return {...reply(204,null),body:''}
 if(e.httpMethod!=='POST'||e.isBase64Encoded||e.headers['content-type']!=='application/json'||Buffer.byteLength(e.body||'')>252000)return reply(400,null)
 try{
 const b=JSON.parse(e.body)
 if(app==='PT'&&b.atleta===true){app='Atleta';delete b.atleta}
 if(app==='Coaching'&&b.gestionale===true){app='Gestionale';delete b.gestionale}
 if(b.op==='pronto'){const s=open();check(await s.get('verifica-assenza')===null);return reply(200,true)}
 const u=await verify(app,/^Bearer (.+)$/.exec(e.headers.authorization||'')?.[1],b.op==='nuova')
 const admin=app==='Calendario'&&u.owner===true&&b.direzione===true
 if(b.direzione&&!admin)return reply(403,null)
 if(b.op==='accesso')return reply(200,app==='Calendario'&&u.owner===true)
 const s=open(),prefix='v1/'+u.id+'/'+app+'/'
 if(b.op==='nuova'){
 const rows=[];gestisci({...u,app,attivo:true},b,rows)
 const row=rows[0];check(!admin&&row&&typeof b.vista==='string'&&/^[a-f0-9-]{36}$/.test(b.chiave))
 const key=prefix+b.chiave
 if(u.mittente)row.mittente=u.mittente
 row.id=hash(key).slice(0,12)
 row.neacea=1
 const {modified}=await s.setJSON(key,row,{onlyIfNew:true})
 const stored=modified?row:await s.get(key,{type:'json',consistency:'strong'})
 check(stored?.id===row.id)
 if(stored.neacea===1)await relay.saved(s,key,stored,io).catch(()=>{})
 return reply(200,row.id)
 }
 if(b.op==='lista'){
 const {blobs}=await s.list({prefix:admin?'v1/':prefix})
 const list=[],nomi=new Map()
 for(let i=0;i<blobs.length;i+=8){
 const rows=await Promise.all(blobs.slice(i,i+8).map(x=>s.get(x.key,{type:'json'})))
 for(const row of rows)if(row){
 const {autore,chiave,...item}=row
 if(admin&&item.mittente)nomi.set(autore,item.mittente)
 if(admin)item.ref='v1/'+autore+'/'+item.app+'/'+chiave
 else {delete item.mittente;check(autore===u.id&&row.app===app);item.storia=item.storia.map(({stato,quando})=>({stato,quando}))}
 list.push(item)
 }}
 if(admin)for(const item of list)if(!item.mittente)item.mittente=nomi.get(item.ref.split("/")[1])||null
 list.sort((a,b)=>b.storia[0].quando-a.storia[0].quando)
 const start=Number.isSafeInteger(b.start)&&b.start>=0?b.start:0
 const items=list.slice(start,start+15)
 await Promise.all(items.map(async item=>{
  if(admin)item.inoltro=await relay.status(s,item)
  delete item.neacea
 }))
 return reply(200,{items,more:list.length>start+15})
 }
 check(admin&&['valuta','riprova_neacea'].includes(b.op)&&typeof b.ref==='string'&&/^v1\/[a-f0-9]{64}\/(Atleta|PT|Suite|Coaching|Calendario|Dashboard|Cruscotto|Preventivi|Acquisizione|Gestionale)\/[a-f0-9-]{36}$/.test(b.ref))
 if(b.op==='riprova_neacea'){
  const original=await s.get(b.ref,{type:'json',consistency:'strong'})
  check(original?.id===b.id&&b.id===hash(b.ref).slice(0,12)&&original.neacea===1)
  return reply(200,await relay.deliver(s,b.ref,original,io,true))
 }
 const {data,etag}=await s.getWithMetadata(b.ref,{type:'json'})
 check(etag&&data.id===b.id&&data.storia.length===b.versione&&decisioni.includes(b.stato)&&typeof b.bozza==='string'&&b.bozza.trim()&&b.bozza.length<=1000)
 data.storia.push({quando:Date.now(),stato:b.stato,bozza:b.bozza.trim()})
 check((await s.setJSON(b.ref,data,{onlyIfMatch:etag})).modified)
 return reply(200,true)
 }catch{return reply(403,null)}
}
exports.handler=e=>handle(e,()=>{connectLambda(e);return getStore('segnalazioni-neacea')})
exports.test=handle

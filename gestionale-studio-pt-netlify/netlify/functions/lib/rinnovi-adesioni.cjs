'use strict'
const {randomUUID}=require('node:crypto')
function check(ok,msg='Controlla adesioni e partecipanti'){if(!ok)throw Error(msg)}
function update(f,{op,args:a}){
 const money=v=>Number.isSafeInteger(v)&&v>=0
 const {p,selected,price,shares}=a
 if(op==='aderisci'){
  check(f.people.includes(p))
  if(!f.votes.includes(p))f.votes.push(p)
 }else if(op==='ritira'){
  check(!f.owed&&f.mode==='coppia'&&f.people.includes(p)&&a.accept===true,'Conferma la rinuncia del solo partecipante scelto')
  f.people=f.people.filter(x=>x!==p)
  f.votes=f.votes.filter(x=>x!==p)
  for(const row of f.rows){row.people=f.people;delete row.links[p]}
  Object.assign(f,{mode:'scelta',price:null,shares:null,owner:null})
 }else if(op==='sospendiPosti'){
  check(f.mode==='coppia'&&f.people.includes(p)&&Array.isArray(selected)&&selected.length&&new Set(selected).size===selected.length&&selected.every(id=>f.rows.some(x=>x.id===id&&x.people.length===2)),'Seleziona soltanto date comuni')
  f.owed={...f.owed,[p]:(f.owed?.[p]||0)+selected.length}
  for(const row of f.rows)if(selected.includes(row.id)){row.people=row.people.filter(x=>x!==p);delete row.links[p]}
 }else if(op==='singolo'){
  check(['scelta','singolo'].includes(f.mode)&&money(price)&&Number.isSafeInteger(a.n)&&a.n<=100&&a.n>=Math.max(1,f.rows.length),'Inserisci prezzo manuale e numero di lezioni')
  Object.assign(f,{mode:'singolo',n:a.n,price})
 }else if(op==='affianca'){
  check(f.mode==='scelta'&&f.choices.some(([id])=>id===p)&&Array.isArray(selected)&&selected.length&&new Set(selected).size===selected.length&&selected.every(id=>f.rows.some(x=>x.id===id)),'Verifica il nuovo partecipante e scegli le date')
  check(Number.isSafeInteger(a.credits)&&a.credits>=selected.length&&a.credits<=100,'Inserisci i crediti del nuovo partecipante. Devono coprire i posti scelti.')
  f.partnerCredits=a.credits
  f.newCycle=randomUUID();f.people=[...f.people,p];f.mode='nuova'
  for(const row of f.rows)if(selected.includes(row.id)){
   row.people=f.people;row.links[p]={cycleId:f.newCycle,start:f.start,status:'prenotato'}
  }
 }else if(op==='ripartisci'){
  check(f.people.length===2&&money(price)&&(shares===null||shares&&Object.keys(shares).length===2&&f.people.every(id=>Object.hasOwn(shares,id)&&money(shares[id]))&&Object.values(shares).reduce((a,b)=>a+b,0)===price),'Controlla prezzo e quote')
  check(shares ? a.owner==null : typeof a.owner==='string' && f.people.includes(a.owner),
    'Scegli un intestatario della coppia per il totale unico oppure inserisci due quote separate.')
  Object.assign(f,{price,shares,owner:shares?null:a.owner})
 }else throw Error('Azione assente')
 delete f.names;delete f.choices
 f.rev++;f.ready=f.people.every(id=>f.votes.includes(id))&&money(f.price)&&(f.people.length===1||!!f.shares||f.people.includes(f.owner))
 return f
}
async function handle(db,actor,input){
 const rpc=(mode,state)=>db('rpc/calendar_adesioni',{method:'POST',body:{p_actor:actor,p_input:{...input,mode,state}}})
 const f=await rpc('read')
 if(input.op==='adesioni'||f.replay)return f
 return rpc('write',update(f,input))
}
module.exports={handle}

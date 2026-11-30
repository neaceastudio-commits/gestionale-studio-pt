'use strict';

const targets={dates:'Date della settimana',times:'Orari delle sedute',counts:'Contatori del riepilogo'};
const hex=/^#[\da-f]{6}$/i;
const fault=(message,statusCode)=>{throw Object.assign(Error(message),{statusCode});};
const schema={type:'function',name:'prepara_stile_calendario',strict:true,
  description:'Prepara un colore per date della settimana, orari o contatori. Chiedi quale elemento se l’utente dice soltanto numeri. Usa un colore esadecimale di sei cifre o la parola predefinito quando l’utente chiede il ripristino. Il cambiamento richiede anteprima e pubblicazione dalla scheda.',
  parameters:{type:'object',additionalProperties:false,required:['elemento','colore'],properties:{
    elemento:{type:['string','null'],enum:[...Object.keys(targets),null]},colore:{type:['string','null']},
  }}};

function makeTheme(store) {
  const load=target=>store.getWithMetadata('color/'+target,{type:'json'});

  async function read() {
    const entries=await Promise.all(Object.keys(targets).map(async target=>{
      const entry=await load(target);
      return [target,hex.test(entry?.data?.color||'')?entry.data.color:null];
    }));
    return Object.fromEntries(entries);
  }

  async function preview(args) {
    if(!Object.hasOwn(targets,args?.elemento||''))return {data:{chiarimento:'Quali numeri o elementi vuoi cambiare?',elementi:Object.values(targets)}};
    if(args.colore!=='predefinito'&&!hex.test(args.colore||''))return {data:{chiarimento:'Indica il colore o chiedi di ripristinare quello predefinito.'}};
    const target=args.elemento;
    const entry=await load(target);
    const color=args.colore==='predefinito'?null:args.colore.toLowerCase();
    return {summary:{kind:'theme',target,label:targets[target],color},plan:{target,color,etag:entry?.etag||null},
      data:{elemento:targets[target],colore:color||'Predefinito',stato:'pronto per anteprima'}};
  }

  async function confirm(_actor,plan) {
    const entry=await load(plan.target);
    if(entry?.data?.requestId===plan.requestId)return {kind:'theme',target:plan.target,color:plan.color};
    if((entry?.etag||null)!==plan.etag)fault('Lo stile è cambiato. Chiedi una nuova anteprima.',409);
    const result=await store.setJSON('color/'+plan.target,{color:plan.color,requestId:plan.requestId},
      entry?{onlyIfMatch:entry.etag}:{onlyIfNew:true});
    if(!result.modified)fault('Lo stile è cambiato. Chiedi una nuova anteprima.',409);
    return {kind:'theme',target:plan.target,color:plan.color};
  }

  return {kind:'theme',schema,read,preview,confirm};
}

module.exports={makeTheme};

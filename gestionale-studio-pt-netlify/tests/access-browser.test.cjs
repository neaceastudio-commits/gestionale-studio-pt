const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const read=p=>fs.readFileSync(path.resolve(__dirname,'../app',p),'utf8');
const plain=x=>JSON.parse(JSON.stringify(x));
function apiHarness(){
 const calls=[];let answer=[];
 const c=vm.createContext({window:{NeaceaPrivateData:{request:async(table,input)=>{calls.push({table,...plain(input)});if(answer instanceof Error)throw answer;return plain(answer);}}},URLSearchParams,clienteAtt:{id:'client-a'},oggi:()=> '2026-12-09'});
 vm.runInContext(read('scheda-cliente/js/api.js'),c);
 return {c,calls,set answer(a){answer=a}};
}
test('legacy screen sends the version actually displayed, not unrelated versions returned by a save',async()=>{
 const h=apiHarness(),stamp='2026-12-09T12:00:00.123456+00:00',newStamp='2026-12-09T12:01:00.000000+00:00';
 const a={id:'a',cliente_id:'client-a',updated_at:stamp,data:{note:'old-a'}},b={id:'b',cliente_id:'client-a',updated_at:stamp,data:{note:'old-b'}};
 h.answer=[a,b];await h.c.apiGet('getSchede',{clienteId:'client-a'});
 h.answer=[{...a,updated_at:newStamp},{...b,updated_at:newStamp,data:{note:'external change'}}];
 await h.c.apiPost({action:'saveScheda',id:'a',clienteId:'client-a',note:'changed'});assert.equal(h.calls.at(-1).expected.a,stamp);
 await h.c.apiPost({action:'saveScheda',id:'b',clienteId:'client-a',note:'stale display'});assert.equal(h.calls.at(-1).expected.b,stamp,'unread update must not advance cached version');
});
test('legacy bulk loads are one atomic replacement request, without a prior destructive delete',async()=>{
 const h=apiHarness();h.answer=[{id:'old',cliente_id:'client-a',updated_at:'2026-12-09T12:00:00Z',data:{esercizio:'squat',data:'2026-12-09',seduta:'1'}}];
 await h.c.apiGet('getCarichi',{clienteId:'client-a'});h.calls.length=0;h.answer=[];
 const result=await h.c.apiPost({action:'saveCarichiBulk',clienteId:'client-a',esercizio:'squat',data:'2026-12-09',seduta:1,righe:[{kg:20,rip:5}]});
 assert.equal(result.success,true);assert.equal(h.calls.length,1);assert.equal(h.calls[0].method,'POST');assert.equal(h.calls[0].operation,'replace_session');assert.equal(h.calls[0].expected.old,'2026-12-09T12:00:00Z');assert.deepEqual(h.calls[0].selector,{esercizio:'squat',data:'2026-12-09',seduta:'1'});
 h.answer=Error('Dati cambiati');assert.equal((await h.c.apiPost({action:'saveScheda',id:'stale',clienteId:'client-a'})).error,'Dati cambiati');
});
test('legacy general mutations fail closed with no direct database fallback',async()=>{
 const h=apiHarness();for(const action of ['modificaCliente','assegnaPT','rinnovaAbbonamento','importClienti']){const result=await h.c.apiPost({action,id:'a',clienteId:'client-a',clienti:[{id:'a'}]});assert.match(result.error,/Calendario NEACEA/);}
 assert.equal(h.calls.length,0);
 const source=read('scheda-cliente/js/api.js');assert(!source.includes('fetch(sbUrl'));assert.equal(read('scheda-cliente/js/studio-private-data.js'),read('calendario-studio/studio-private-data.js'));
});
function formHarness(hash='',search=''){
 const elements=new Map(),calls=[];let fail=false;
 const defaults={nome:'Esempio',cognome:'Locale',email:'synthetic@example.test',firma:'Esempio Locale'};
 const get=id=>{if(!elements.has(id))elements.set(id,{value:defaults[id]||'',checked:['c1','c2','c3','c4'].includes(id),classList:{add(){},remove(){}},style:{},addEventListener(type,fn){this[type]=fn;}});return elements.get(id);};
 const c=vm.createContext({window:{},document:{getElementById:get},location:{hash,search,hostname:'form.test'},navigator:{userAgent:'test'},URLSearchParams,setTimeout(){},Date,fetch:async(url,options)=>{const input=JSON.parse(options.body);calls.push(input);if(input.action==='start')return {ok:true,json:async()=>({token:'synthetic-capability'})};if(fail)throw Error('Network interrupted');return {ok:true,json:async()=>({success:true})};}});
 vm.runInContext(read('consenso-cliente/index.html').match(/<script>([\s\S]*?)<\/script>/)[1],c);
 return {calls,get,set fail(v){fail=v},submit:()=>get('consensoForm').submit({preventDefault(){}})};
}
test('public consent retries reuse a capability and never call raw DB or notification endpoints',async()=>{
 const h=formHarness();h.fail=true;await h.submit();h.fail=false;await h.submit();
 assert.equal(h.calls.filter(c=>c.action==='start').length,1);assert.equal(h.calls.filter(c=>c.action==='submit').length,2);assert(h.calls.filter(c=>c.action==='submit').every(c=>c.token==='synthetic-capability'));assert.equal(h.get('consensoForm').style.display,'none');
 const linked=formHarness('#cap=signed-invitation');await linked.submit();assert.equal(linked.calls.length,1);assert.equal(linked.calls[0].token,'signed-invitation');
});

test('old unsigned association links fail visibly instead of silently losing the client association',async()=>{
 const h=formHarness('','?cliente=client-victim&id=existing-consent');await h.submit();assert.equal(h.calls.length,0);assert.match(h.get('toast').textContent,/link va aggiornato/);
});

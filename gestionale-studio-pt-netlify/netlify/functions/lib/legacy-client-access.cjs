'use strict';
const TABLES=new Set(['carichi_allenamento','dati_fisici','schede_allenamento','visite_allenamento']);
const fail=(message,status=400)=>Object.assign(Error(message),{status});
const id=x=>typeof x==='string'&&/^[a-zA-Z0-9_:-]{1,500}$/.test(x);
function parse(input){
 if(!TABLES.has(input.table))return null;
 const method=input.method||'GET',q=new URLSearchParams(input.query||'');
 if(String(input.query||'').length>4000)throw fail('Filtro non valido');
 const allowed=new Set(['id','cliente_id','select','order','on_conflict','data->>esercizio','data->>data','data->>seduta']);
 for(const [k,v] of q){if(!allowed.has(k)||q.getAll(k).length!==1)throw fail('Filtro non consentito');}
 const eq=k=>{const v=q.get(k);if(v===null)return null;if(!v.startsWith('eq.')||!id(v.slice(3)))throw fail('Identificativo non valido');return v.slice(3);};
 const clientId=input.clientId||eq('cliente_id')||input.body?.cliente_id||(Array.isArray(input.body)?input.body[0]?.cliente_id:null);
 if(!id(clientId))throw fail('Cliente richiesto');
 const recordId=eq('id');
 if(q.has('select')&&q.get('select')!=='*')throw fail('Selezione non consentita');
 if(q.has('order')&&!['created_at.desc','updated_at.desc'].includes(q.get('order')))throw fail('Ordine non consentito');
 if(q.has('on_conflict')&&q.get('on_conflict')!=='id')throw fail('Conflitto non valido');
 const selector={};for(const k of ['esercizio','data','seduta']){const v=q.get('data->>'+k);if(v!==null){if(!v.startsWith('eq.')||v.length>205)throw fail('Filtro seduta non valido');selector[k]=v.slice(3);}}
 let operation=method==='GET'?'read':method==='POST'?'save':method==='DELETE'?'delete':null;
 if(input.operation==='replace_session'){if(method!=='POST')throw fail('Metodo seduta non valido');operation='replace_session';Object.assign(selector,input.selector||{});}
 if(!operation)throw fail('Operazione non consentita',403);
 if(Object.keys(selector).some(k=>!['esercizio','data','seduta'].includes(k)))throw fail('Selettore non valido');
 if(Object.values(selector).some(v=>typeof v!=='string'||!v.length||v.length>200))throw fail('Selettore non valido');
 if(Object.keys(selector).length&&Object.keys(selector).length!==3)throw fail('Seduta incompleta');
 if(operation==='replace_session'&&(input.table!=='carichi_allenamento'||Object.keys(selector).length!==3))throw fail('Seduta non valida');
 if(operation==='delete'&&!recordId&&Object.keys(selector).length!==3)throw fail('Cancellazione non delimitata');
 const rows=operation==='read'||operation==='delete'?[]:Array.isArray(input.body)?input.body:[input.body];
 if(rows.length>200||rows.some(r=>!r||!id(r.id)||r.cliente_id!==clientId||!r.data||typeof r.data!=='object'||Array.isArray(r.data)))throw fail('Righe non valide');
 if(new Set(rows.map(r=>r.id)).size!==rows.length)throw fail('Identificativi duplicati');
 const expected=input.expected||{};if(typeof expected!=='object'||Array.isArray(expected))throw fail('Versione non valida');
 for(const [k,v] of Object.entries(expected))if(!id(k)||(v!==null&&(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}T/.test(v)||!Number.isFinite(Date.parse(v)))))throw fail('Versione non valida');
 return {p_table:input.table,p_operation:operation,p_client_id:clientId,p_record_id:recordId,p_rows:rows.map(r=>({id:r.id,cliente_id:clientId,data:{...r.data,id:r.id,clienteId:clientId}})),p_expected:expected,p_selector:selector};
}
async function handle(actor,input,db){
 const args=parse(input);if(args===null)return null;
 if(!actor||!['owner','pt'].includes(actor.role))throw fail('Accesso non autorizzato',403);
 try{return await db('rpc/studio_legacy_access',{method:'POST',body:{...args,p_actor_id:actor.id}});}
 catch(e){if(/NEACEA_STALE/.test(e.message))throw fail('Dati cambiati: ricarica la scheda prima di salvare.',409);if(/NEACEA_FORBIDDEN/.test(e.message))throw fail('Operazione non autorizzata per questo cliente.',403);if(/NEACEA_INVALID/.test(e.message))throw fail('Dati non validi');throw fail('Servizio scheda cliente non disponibile',503);}
}
module.exports={handle,parse,TABLES};

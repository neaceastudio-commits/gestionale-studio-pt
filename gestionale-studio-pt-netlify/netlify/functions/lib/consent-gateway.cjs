'use strict';
const {createHash,createHmac,randomBytes,timingSafeEqual}=require('node:crypto');
const hash=x=>createHash('sha256').update(x).digest('hex');
const fail=(message,status=400)=>Object.assign(Error(message),{status});
const PURPOSE='neacea:consent-submit:v1';
const signature=(body,key)=>createHmac('sha256',key).update(PURPOSE+'\0'+body).digest('base64url');
function mint(key,clientId,now){
 const claims={purpose:PURPOSE,id:'cons_'+randomBytes(16).toString('hex'),clientId,iat:now,exp:now+3600};
 const body=Buffer.from(JSON.stringify(claims)).toString('base64url');
 return body+'.'+signature(body,key);
}
function verify(token,key,now){
 if(typeof token!=='string'||token.length>2000||!/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/.test(token))throw fail('Autorizzazione di invio non valida',401);
 const [body,sig]=token.split('.'),actual=signature(body,key);
 if(!timingSafeEqual(Buffer.from(sig),Buffer.from(actual)))throw fail('Autorizzazione di invio non valida',401);
 let c;try{c=JSON.parse(Buffer.from(body,'base64url').toString());}catch{throw fail('Autorizzazione di invio non valida',401);}
 if(c.purpose!==PURPOSE||!/^cons_[a-f0-9]{32}$/.test(c.id)||!(c.clientId===null||typeof c.clientId==='string'&&/^[a-zA-Z0-9_:-]{1,250}$/.test(c.clientId))||!Number.isSafeInteger(c.iat)||!Number.isSafeInteger(c.exp)||c.iat>now+30||c.exp<=now||c.exp-c.iat!==3600)throw fail('Autorizzazione scaduta o non valida',401);
 return c;
}
function validate(raw,now){
 if(!raw||typeof raw!=='object'||Array.isArray(raw))throw fail('Compilazione non valida');
 const text=(obj,k,max=200,required=false)=>{const v=obj?.[k]??'';if(typeof v!=='string'||v.length>max||required&&!v.trim())throw fail('Controlla i campi obbligatori');return v.trim();};
 const p={};for(const k of ['nome','cognome','email','telefono','codice_fiscale','firma'])p[k]=text(raw,k,200,['nome','cognome','email','firma'].includes(k));
 if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(p.email))throw fail('Email non valida');
 for(const k of ['nascita','data_consenso']){p[k]=text(raw,k,10,k==='data_consenso');if(p[k]&&(!/^\d{4}-\d{2}-\d{2}$/.test(p[k])||!Number.isFinite(Date.parse(p[k]))||new Date(p[k]+'T00:00:00Z').toISOString().slice(0,10)!==p[k]||Date.parse(p[k])>now*1000))throw fail('Data non valida');}
 if(typeof raw.minorenne!=='boolean')throw fail('Indica se il cliente è minorenne');
 p.minorenne=raw.minorenne;
 if(p.nascita){const adult=new Date(p.nascita+'T00:00:00Z');adult.setUTCFullYear(adult.getUTCFullYear()+18);if(adult.getTime()>now*1000&&!p.minorenne)throw fail('Compila la sezione minorenni');}
 p.tutore={};for(const k of ['nome','rapporto','telefono','email','codice_fiscale','documento'])p.tutore[k]=text(raw.tutore,k,200,p.minorenne&&['nome','rapporto','telefono'].includes(k));
 p.firma_tutore=text(raw,'firma_tutore',200,p.minorenne);
 p.consensi={};for(const k of ['salute','attivita','rischio','privacy','minore','foto_tecniche','marketing']){if(typeof raw.consensi?.[k]!=='boolean')throw fail('Controlla i consensi');p.consensi[k]=raw.consensi[k];}
 if(['salute','attivita','rischio','privacy'].some(k=>!p.consensi[k])||p.minorenne&&!p.consensi.minore)throw fail('Mancano consensi obbligatori');
 p.note=text(raw,'note',10000);p.studio='NEACEA S.r.l. - C.F./P.IVA 04168050922';
 return p;
}
const reply=(statusCode,body)=>({statusCode,headers:{'Content-Type':'application/json','Cache-Control':'no-store','Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'Content-Type','Access-Control-Allow-Methods':'POST, OPTIONS'},body:JSON.stringify(body)});
function createHandler({db,authenticate,key,notify,notificationsEnabled=false,clock=()=>Math.floor(Date.now()/1000)}){
 return async event=>{
  if(event.httpMethod==='OPTIONS')return reply(204,null);
  if(event.httpMethod!=='POST')return reply(405,{error:'Metodo non consentito'});
  if(!key||key.length<32)return reply(503,{error:'Servizio non configurato'});
  if(Buffer.byteLength(event.body||'')>30000)return reply(413,{error:'Compilazione troppo lunga'});
  try{
   let input;try{input=JSON.parse(event.body||'{}');}catch{throw fail('Dati non validi');}
   if(!input||typeof input!=='object'||Array.isArray(input))throw fail('Dati non validi');
   const now=clock();
   if(input.action==='start'||input.action==='issue'){
    let clientId=null;
    if(input.action==='issue'){
     const actor=await authenticate(input.accessToken);if(actor?.role!=='owner')throw fail('Accesso Direzione richiesto',403);
     if(typeof input.clientId!=='string'||!/^[a-zA-Z0-9_:-]{1,250}$/.test(input.clientId))throw fail('Cliente richiesto');
     const rows=await db('clients',{query:'?select=id&id=eq.'+encodeURIComponent(input.clientId)+'&limit=1'});if(!rows?.length)throw fail('Cliente non disponibile',404);
     clientId=input.clientId;
    }
    // Public start never trusts an id or association supplied by the browser.
    return reply(200,{token:mint(key,clientId,now),expiresIn:3600,linked:clientId!==null});
   }
   if(input.action!=='submit')throw fail('Operazione non consentita');
   const claims=verify(input.token,key,now),payload=validate(input.payload,now);
   let receipt;
   try{receipt=await db('rpc/studio_submit_consent',{method:'POST',body:{p_id:claims.id,p_client_id:claims.clientId,p_token_hash:hash(input.token),p_payload_hash:hash(JSON.stringify(payload)),p_payload:payload}});}
   catch(e){if(/NEACEA_CONSENT_REPLAY_CONFLICT/.test(e.message))throw fail('Invio già acquisito con dati differenti. Contatta lo Studio.',409);throw fail('Invio non confermato: riprova mantenendo la pagina aperta',503);}
   let notification=receipt.notification;
   // Claim persisted before the provider call. Ambiguous delivery is never retried automatically.
   if(notificationsEnabled&&notify&&notification==='pending'){
    try{
     const claimed=await db('rpc/studio_consent_notification',{method:'POST',body:{p_id:claims.id,p_action:'claim'}});
     if(claimed){
      notification='uncertain';
      try{await notify({...payload,consenso_id:claims.id,print_url:'https://new-calendar-neacea.netlify.app/consenso/?consenso='+encodeURIComponent(claims.id)});notification='sent';}catch{}
      await db('rpc/studio_consent_notification',{method:'POST',body:{p_id:claims.id,p_action:notification}});
     }else notification='processing';
    }catch{notification='uncertain';}
   }
   return reply(200,{success:true,id:claims.id,created:receipt.created,notification});
  }catch(e){return reply(e.status||503,{error:e.status?e.message:'Servizio temporaneamente non disponibile'});}
 };
}
module.exports={createHandler,mint,verify,validate};

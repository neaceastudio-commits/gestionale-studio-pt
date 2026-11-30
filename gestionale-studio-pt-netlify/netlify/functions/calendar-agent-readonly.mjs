import auth from './lib/pt-auth.js';
import agent from './lib/pt-agent-core.js';
import calendar from './lib/calendar-agent-data.cjs';
import calendarAuth from './lib/calendar-audit-auth.js';

const calendarSite='28855faa-de52-4e4c-b1c2-e2db4965670f';
const ownerEmail='nutrizione.gianlucapirisi@gmail.com';
const ownerId='staff_1';
const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'};
const send=(body,status=200)=>Response.json(body,{status,headers});

function signingSecret() {
  return process.env.PT_ACCESS_SECRET || process.env.RESEND_API_KEY;
}

async function calendarOwner(token) {
  const claims=calendarAuth.verify(token,signingSecret());
  if (!claims) return null;
  if (claims.operatorId!==ownerId || claims.email!==ownerEmail || claims.accessLevel!=='owner') {
    return {id:claims.operatorId,accessLevel:'other'};
  }
  const actor=await auth.findPersonalTrainer(claims.email,claims.operatorId);
  if(!actor || actor.accessVersion!==Number(claims.accessVersion || 0)) return null;
  return actor;
}

export function createCalendarAgent({authenticate=calendarOwner,createDialogue=agent.createHandler,
  studioData=calendar.makeCalendarReader(),siteId=calendarSite}={}) {
  return async (request,context)=>{
    if(context?.site?.id!==siteId) return send({error:'Servizio riservato al Calendario Studio.'},404);
    if(request.method!=='POST') return send({error:'Metodo non consentito.'},405);
    if(request.headers.get('origin')!==new URL(request.url).origin ||
       request.headers.get('content-type')?.split(';')[0].trim()!=='application/json') {
      return send({error:'Richiesta non autorizzata.'},403);
    }
    try {
      const token=request.headers.get('authorization')?.match(/^Bearer ([\w.-]{1,2000})$/)?.[1];
      if(!token) return send({error:'Accedi al Calendario come Direzione.'},401);
      const actor=await authenticate(token);
      if(!actor) return send({error:'Sessione scaduta. Accedi di nuovo al Calendario.'},401);
      if(actor.id!==ownerId || actor.accessLevel!=='owner' || actor.email!==ownerEmail) {
        return send({error:'Chat riservata alla Direzione autorizzata.'},403);
      }
      const text=await request.text();
      if(Buffer.byteLength(text)>70000) return send({error:'Richiesta troppo lunga.'},413);
      let body;
      try {body=JSON.parse(text);} catch {return send({error:'Richiesta non valida.'},400);}
      const action=body?.action;
      if(action==='session') return send({ok:true});
      if(!['resume','message'].includes(action)) return send({error:'La chat è in sola lettura.'},403);
      const deployment=context.deploy?.published===true ? 'published' : 'preview';
      const handler=createDialogue({authenticate:async()=>({...actor,conversationScope:'calendar-readonly:'+deployment}),
        studioData,calendarPreview:true,conversationSecret:signingSecret});
      const result=await handler({httpMethod:'POST',headers:{authorization:'Bearer '+token},
        body:JSON.stringify({action,message:body.message,conversation:body.conversation})});
      return send(JSON.parse(result.body),result.statusCode);
    }catch {
      return send({error:'La chat non riesce a consultare il Calendario. Riprova.'},503);
    }
  };
}

export default createCalendarAgent();
export const config={rateLimit:{action:'rate_limit',aggregateBy:['ip','domain'],windowSize:60,windowLimit:30}};

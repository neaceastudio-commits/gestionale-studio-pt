import auth from './lib/pt-auth.js';
import agent from './lib/pt-agent-core.js';
import calendar from './lib/calendar-agent-data.cjs';
import calendarAuth from './lib/calendar-audit-auth.js';
import calendarActions from './lib/calendar-agent-actions.cjs';
import calendarTheme from './lib/calendar-agent-theme.cjs';
import studioApps from './lib/studio-agent-apps.cjs';
import {getStore,getDeployStore} from '@netlify/blobs';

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
  studioData=calendar.makeCalendarReader(),actions=calendarActions.makeActions(),siteId=calendarSite,
  conversationSecret=signingSecret,dataEnvironment='live',
  connectStudioApps=studioApps.makeStudioApps(),allowStudioApps=context=>context.deploy?.published===true,
  openThemeStore=context=>(context.deploy?.published===true?getStore:getDeployStore)({name:'calendar-appearance',consistency:'strong'}),
  allowManagement=context=>context.deploy?.published===true}={}) {
  return async (request,context)=>{
    if(context?.site?.id!==siteId) return send({error:'Servizio riservato al Calendario Studio.'},404);
    const theme=()=>calendarTheme.makeTheme({getWithMetadata:(...args)=>openThemeStore(context).getWithMetadata(...args),
      setJSON:(...args)=>openThemeStore(context).setJSON(...args)});
    if(request.method==='GET'&&new URL(request.url).searchParams.get('view')==='appearance'){
      try {return send({theme:await theme().read()});}catch {return send({error:'Stile non disponibile.'},503);}
    }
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
      const deployment=context.deploy?.published===true ? 'published' : 'preview';
      const connected=allowStudioApps(context)?connectStudioApps(token,actor):null;
      const management=allowManagement(context)?actions.forSession(actor,conversationSecret,siteId+':'+deployment,theme(),connected?.commands):null;
      if(action==='session') return send({ok:true});
      if(action==='confirm_action'&&management){
        if(Object.keys(body).length!==2||typeof body.ticket!=='string')return send({error:'Conferma non valida.'},400);
        try {return send({receipt:await management.confirm(body.ticket)});} catch(error){
          const status=error.statusCode||(error.financeError&&error.status);
          if(status)return send({error:error.message},status);
          if(error.status===400||error.status===409)return send({error:'Il Calendario ha rifiutato la modifica. Verifica lo stato del cliente o della seduta prima di riprovare.'},409);
          throw error;
        }
      }
      if(!['resume','message'].includes(action)) return send({error:'Azione non disponibile dalla chat.'},403);
      const scopedData=async (...args)=>{
        const reads=await studioData(...args);
        const appSources=[management,connected,reads].filter(Boolean);
        return {...reads,management:Boolean(management),connectedApps:Boolean(connected),dataEnvironment,schemas:appSources.flatMap(app=>app.schemas),
          invoke:async (name,params)=>appSources.find(app=>app.schemas.some(schema=>schema.name===name)).invoke(name,params)};
      };
      const handler=createDialogue({authenticate:async()=>({...actor,conversationScope:'calendar-readonly:'+deployment}),
        studioData:scopedData,calendarPreview:true,conversationSecret});
      const result=await handler({httpMethod:'POST',headers:{authorization:'Bearer '+token},
        body:JSON.stringify({action,message:body.message,conversation:body.conversation})});
      return send({...JSON.parse(result.body),dataEnvironment},result.statusCode);
    }catch {
      return send({error:'La chat non riesce a consultare il Calendario. Riprova.'},503);
    }
  };
}

export default createCalendarAgent();
export const config={rateLimit:{action:'rate_limit',aggregateBy:['ip','domain'],windowSize:60,windowLimit:30}};

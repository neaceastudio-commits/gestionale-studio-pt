import gateway from './lib/consent-gateway.cjs';
import auth from './lib/calendar-audit-auth.js';
import notifications from './form-notify.js';
export default async request=>{
 const result=await gateway.createHandler({
  db:auth.db,authenticate:auth.authenticate,key:process.env.PT_ACCESS_SECRET,
  notificationsEnabled:process.env.CONSENT_NOTIFICATIONS_ENABLED==='true',
  notify:async payload=>{
   const r=await notifications.handler({httpMethod:'POST',body:JSON.stringify({type:'consenso_cliente',payload})});
   let data;try{data=JSON.parse(r.body);}catch{throw Error('Notification acknowledgement missing');}
   if(r.statusCode>=300||data.success!==true)throw Error('Notification acknowledgement missing');
  }
 })({httpMethod:request.method,body:request.method==='POST'?await request.text():''});
 return new Response(result.statusCode===204?null:result.body,{status:result.statusCode,headers:result.headers});
};
export const config={rateLimit:{action:'rate_limit',aggregateBy:['ip','domain'],windowSize:60,windowLimit:10}};

'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),http=require('node:http'),net=require('node:net'),crypto=require('node:crypto');
const {pathToFileURL}=require('node:url');
const root=path.resolve(__dirname,'../..'),app=path.join(root,'gestionale-studio-pt-netlify/app'),functions=path.join(root,'gestionale-studio-pt-netlify/netlify/functions');
const specs={studio_legacy_access:['p_actor_id','p_table','p_operation','p_client_id','p_record_id','p_rows','p_expected','p_selector'],studio_submit_consent:['p_id','p_token_hash','p_payload_hash','p_client_id','p_payload'],studio_consent_notification:['p_id','p_action']};
const allowed=new Set(['clients','operators','operator_effective_roles','trainer_client_assignments','appointments','acquisizioni','consensi_cliente']);
async function start(){
 const native=path.join(root,'governance/native-postgres/node_modules/embedded-postgres/dist/index.js');
 const {default:EmbeddedPostgres}=await import(pathToFileURL(native));
 const port=await new Promise(r=>{const s=net.createServer();s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>r(p));});});
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'neacea-lab-004-'));
 const pg=new EmbeddedPostgres({databaseDir:dir,port,user:'postgres',password:'synthetic-local-only',persistent:false,postgresFlags:['-h','127.0.0.1','-k',''],onLog(){},onError(){}});
 await pg.initialise();await pg.start();const admin=pg.getPgClient('postgres','127.0.0.1');await admin.connect();await admin.query('create database neacea_gsr_lab_browser');
 const c=pg.getPgClient('neacea_gsr_lab_browser','127.0.0.1');await c.connect();await c.query("set neacea.environment='local-test'");
 await c.query(fs.readFileSync(path.join(__dirname,'fixture.sql'),'utf8'));await c.query(fs.readFileSync(path.join(root,'governance/candidates/access-003.sql'),'utf8'));
 const svc=pg.getPgClient('neacea_gsr_lab_browser','127.0.0.1');await svc.connect();await svc.query('set role service_role');
 let pending=Promise.resolve();const query=svc.query.bind(svc);svc.query=(...args)=>{const job=pending.then(()=>query(...args));pending=job.catch(()=>{});return job;};
 const secret=crypto.randomBytes(32).toString('hex');const stats={requests:0,notifications:0,logins:0};
 async function db(table,{query='',body}={}){
  if(table.startsWith('rpc/')){const name=table.slice(4),keys=specs[name];if(!keys)throw Error('Fixture RPC denied');const values=keys.map(k=>body[k]!==null&&typeof body[k]==='object'?JSON.stringify(body[k]):body[k]);return (await svc.query('select public.'+name+'('+values.map((_,i)=>'$'+(i+1)).join(',')+') result',values)).rows[0].result;}
  if(!allowed.has(table))throw Error('Fixture table denied');
  const q=new URLSearchParams(query),where=[],values=[];
  for(const [k,v] of q){if(['select','order','limit','offset'].includes(k))continue;if(!/^[a-z_]+$/.test(k))throw Error('Fixture filter denied');if(v.startsWith('eq.')){values.push(v.slice(3));where.push('"'+k+'"=$'+values.length);}else if(v.startsWith('in.(')&&v.endsWith(')')){values.push(v.slice(4,-1).split(','));where.push('"'+k+'"=any($'+values.length+')');}else if(v.startsWith('ilike.')){values.push(v.slice(6));where.push('"'+k+'" ilike $'+values.length);}else throw Error('Fixture filter unsupported');}
  let sql='select * from public.'+table+(where.length?' where '+where.join(' and '):'');
  const order=q.get('order');if(order){if(!/^[a-z_]+\.(?:asc|desc)(?:,[a-z_]+\.(?:asc|desc))*$/.test(order))throw Error('Fixture order denied');sql+=' order by '+order.replaceAll('.',' ');}
  const n=Number(q.get('limit')||500),offset=Number(q.get('offset')||0);if(!Number.isSafeInteger(n)||n<0||n>5000||!Number.isSafeInteger(offset)||offset<0)throw Error('Fixture limit denied');
  // to_jsonb preserves timestamp microseconds, which are the optimistic-lock version.
  const rows=(await svc.query('select to_jsonb(t) row from ('+sql+' limit '+n+' offset '+offset+') t',values)).rows.map(x=>x.row);
  const fields=q.get('select');return fields&&fields!=='*'?rows.map(r=>Object.fromEntries(fields.split(',').filter(k=>Object.hasOwn(r,k)).map(k=>[k,r[k]]))):rows;
 }
 const authenticate=token=>require(path.join(functions,'lib/calendar-audit-auth.js')).authenticate(token,{db,secret});
 const privateHandler=require(path.join(functions,'lib/studio-private-endpoint.cjs')).createHandler({authenticate,db});
 const consentHandler=require(path.join(functions,'lib/consent-gateway.cjs')).createHandler({authenticate,db,key:secret,notificationsEnabled:true,notify:async()=>{stats.notifications++;}});
 let origin;
 const server=http.createServer(async(req,res)=>{
  const json=(status,body)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(body));};
  try{
   if(req.headers.host!==new URL(origin).host)return json(403,{error:'Local host required'});
   const url=new URL(req.url,origin);
   if(req.method==='POST'){
    if(req.headers.origin!==origin)return json(403,{error:'Local origin required'});
    let body='';for await(const chunk of req){body+=chunk;if(Buffer.byteLength(body)>180000)return json(413,{error:'Too large'});}
    stats.requests++;let handler;
    if(url.pathname==='/.netlify/functions/pt-access-email'){
     const input=JSON.parse(body);if(input.action!=='verify'||input.code!=='123456')return json(401,{error:'Codice simulato non valido'});
     const op=(await c.query('select * from operators where email=$1 and active',[input.email])).rows[0];if(!op)return json(401,{error:'Utente simulato non valido'});
     const data=Buffer.from(JSON.stringify({operatorId:op.id,email:op.email,exp:Date.now()+3600000,accessLevel:op.roles.includes('owner')?'owner':'pt',accessVersion:op.portal_access_version})).toString('base64url');stats.logins++;
     return json(200,{token:data+'.'+crypto.createHmac('sha256',secret).update(data).digest('base64url')});
    }
    if(url.pathname==='/.netlify/functions/calendar-private-data')handler=privateHandler;
    if(url.pathname==='/.netlify/functions/consent-gateway')handler=consentHandler;
    if(!handler)return json(404,{error:'No external service in local fixture'});
    const result=await handler({httpMethod:'POST',body});res.writeHead(result.statusCode,result.headers);return res.end(result.body);
   }
   if(req.method!=='GET')return json(405,{error:'Denied'});
   const rel=decodeURIComponent(url.pathname).replace(/^\//,'')+(url.pathname.endsWith('/')?'index.html':'');
   if(!/^(scheda-cliente\/|consenso-cliente\/|calendario-studio\/(consenso\/|studio-private-data\.js))/.test(rel))return json(404,{error:'Fixture page only'});
   const file=path.resolve(app,rel);if(!file.startsWith(app+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile())return json(404,{error:'Not found'});
   let bytes=fs.readFileSync(file);const ext=path.extname(file);
   if(ext==='.html')bytes=Buffer.from(bytes.toString().replace('<head>','<head><script>window.NEACEA_LOCAL_TEST=true;</script>'));
   res.writeHead(200,{'Content-Type':{'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css'}[ext]||'application/octet-stream','Cache-Control':'no-store','Content-Security-Policy':"default-src 'self'; connect-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; frame-src 'none'; form-action 'self'; base-uri 'none'"});res.end(bytes);
  }catch{json(500,{error:'Local fixture request failed'});}
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));origin='http://127.0.0.1:'+server.address().port;
 return {origin,c,svc,db,stats,pg,port,async close(){await new Promise(r=>server.close(r));await svc.end();await c.end();await admin.end();await pg.stop();fs.rmSync(dir,{recursive:true,force:true});}};
}
module.exports={start};
if(require.main===module)start().then(lab=>{console.log('Synthetic local laboratory: '+lab.origin+'/scheda-cliente/');console.log('Fixture login: owner@example.test / 123456. No production credentials.');for(const sig of ['SIGINT','SIGTERM'])process.once(sig,()=>lab.close().then(()=>process.exit()));}).catch(e=>{console.error(e.message);process.exitCode=1;});

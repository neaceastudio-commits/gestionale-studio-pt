const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),net=require('node:net');
const {pathToFileURL}=require('node:url');
const {handle}=require('../netlify/functions/lib/legacy-client-access.cjs');
const {createHandler,mint}=require('../netlify/functions/lib/consent-gateway.cjs');
const sql=fs.readFileSync(path.resolve(__dirname,'../../governance/candidates/access-003.sql'),'utf8');
const tables=['carichi_allenamento','dati_fisici','schede_allenamento','visite_allenamento','consensi_cliente'];
const specs={studio_legacy_access:['p_actor_id','p_table','p_operation','p_client_id','p_record_id','p_rows','p_expected','p_selector'],studio_submit_consent:['p_id','p_token_hash','p_payload_hash','p_client_id','p_payload'],studio_consent_notification:['p_id','p_action']};
const key='synthetic-key-for-isolated-tests-only-003',now=1796817600;
const payload=()=>({nome:'Sintetico',cognome:'Locale',email:'synthetic@example.test',telefono:'',nascita:'1990-01-01',minorenne:false,tutore:{},firma:'Sintetico Locale',data_consenso:'2026-12-09',consensi:{salute:true,attivita:true,rischio:true,privacy:true,minore:false,foto_tecniche:false,marketing:false},note:''});
async function start(){
 if(!process.env.EMBEDDED_POSTGRES_MODULE)throw Error('Set EMBEDDED_POSTGRES_MODULE to a local embedded-postgres installation');
 const {default:EmbeddedPostgres}=await import(pathToFileURL(require.resolve(process.env.EMBEDDED_POSTGRES_MODULE)));
 const port=await new Promise(resolve=>{const s=net.createServer();s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>resolve(p));});});
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'neacea-access-003-'));
 const pg=new EmbeddedPostgres({databaseDir:dir,port,user:'postgres',password:'synthetic-local-only',persistent:false,postgresFlags:['-h','127.0.0.1','-k',''],onLog(){},onError(){}});
 await pg.initialise();await pg.start();const connections=[];
 const open=async(name='neacea_gsr_lab_access')=>{const c=pg.getPgClient(name,'127.0.0.1');await c.connect();connections.push(c);return c;};
 const admin=await open('postgres');await admin.query('create database neacea_gsr_lab_access');
 const c=await open();
 return {pg,c,admin,open,async close(){for(const x of connections.reverse())await x.end();await pg.stop();fs.rmSync(dir,{recursive:true,force:true});}};
}
const rpc=c=>async(table,{body})=>{
 const name=table.replace('rpc/','');assert(specs[name]);
 const values=specs[name].map(k=>typeof body[k]==='object'&&body[k]!==null?JSON.stringify(body[k]):body[k]);
 return (await c.query('select public.'+name+'('+values.map((_,i)=>'$'+(i+1)).join(',')+') result',values)).rows[0].result;
};
test('native PostgreSQL: access boundary, transactional conflicts and consent replay',async t=>{
 const lab=await start(),{c,admin}=lab;
 try{
 await c.query("create role anon;create role authenticated;create role service_role bypassrls; create table clients(id text primary key,pt_assegnato text);create table operator_effective_roles(operator_id text primary key,active boolean,system_roles text[],legacy_roles text[]);insert into clients values('client-a','pt-a'),('client-b','pt-b');insert into operator_effective_roles values('pt-a',true,array['pt'],array[]::text[]),('pt-b',true,array['pt'],array[]::text[]),('owner',true,array['owner'],array[]::text[]);");
 for(const table of tables)await c.query(`create table ${table}(id text primary key,cliente_id text,data jsonb not null default '{}',created_at timestamptz not null default now(),updated_at timestamptz not null default now()${table==='consensi_cliente'?',email text':''});alter table ${table} enable row level security; grant select,insert,update,delete on ${table} to service_role;`);
 await c.query('grant select,update on clients to service_role; grant select on operator_effective_roles to service_role;');
 await t.test('candidate refuses wrong database and missing laboratory marker',async()=>{
  await assert.rejects(admin.query(sql),/NEACEA_LOCAL_LAB_REQUIRED/);await assert.rejects(c.query(sql),/NEACEA_LOCAL_LAB_REQUIRED/);
 });
 await c.query("set neacea.environment='local-test'");
 await c.query('begin');await c.query(sql);await c.query('rollback');assert.equal((await c.query("select to_regprocedure('public.studio_submit_consent(text,text,text,text,jsonb)') f")).rows[0].f,null);
 await c.query(sql);
 const svc=await lab.open();await svc.query('set role service_role');const db=rpc(svc);
 const req=(table='carichi_allenamento',patch={})=>({table,clientId:'client-a',...patch});
 const row=(id,data={})=>({id,cliente_id:'client-a',data});
 const actor={id:'pt-a',role:'pt'};
 const read=table=>handle(actor,req(table),db);
 const save=(table,id,data={},expected={})=>handle(actor,req(table,{method:'POST',body:row(id,data),expected}),db);
 await t.test('anon and authenticated cannot call RPCs or read/write sensitive tables',async()=>{
  for(const role of ['anon','authenticated']){await c.query('set role '+role);
   for(const table of tables){await assert.rejects(c.query('select * from '+table),{code:'42501'});await assert.rejects(c.query(`insert into ${table}(id) values('intruder')`),{code:'42501'});}
   for(const [name,args] of Object.entries(specs))await assert.rejects(c.query('select '+name+'('+args.map(()=> 'null').join(',')+')'),{code:'42501'});
   await c.query('reset role');
  }
 });
 await t.test('only current referent edits; read consultation matches the existing PT rule',async()=>{
  for(const table of tables.slice(0,4)){
   await save(table,'one',{note:'synthetic'});assert.equal((await read(table)).length,1);
   await assert.rejects(handle({id:'pt-b',role:'pt'},req(table,{method:'POST',body:row('two')}),db),{status:403});
   assert.equal((await handle({id:'pt-b',role:'pt'},req(table),db)).length,1);
   await assert.rejects(handle({id:'owner',role:'owner'},req(table,{method:'POST',body:row('two')}),db),{status:403});
  }
 });
 await t.test('cross-client ID collision and stale save fail without changing rows',async()=>{
  const before=await read('carichi_allenamento');
  await assert.rejects(save('carichi_allenamento','one',{overwrite:true}),{status:409});
  await assert.rejects(handle({id:'pt-b',role:'pt'},{table:'carichi_allenamento',clientId:'client-b',method:'POST',body:{id:'one',cliente_id:'client-b',data:{}}},db),{status:403});
  assert.deepEqual(await read('carichi_allenamento'),before);
  await save('carichi_allenamento','one',{next:true},{one:before[0].updated_at});
  await assert.rejects(save('carichi_allenamento','one',{stale:true},{one:before[0].updated_at}),{status:409});
 });
 await t.test('session replacement is atomic including failures after deletion and removed snapshot rows',async()=>{
  const selector={esercizio:'squat',data:'2026-12-09',seduta:'1'};
  await save('carichi_allenamento','set1',{...selector,kg:10});let before=await read('carichi_allenamento'),v=before.find(r=>r.id==='set1').updated_at;
  const replace=(rows,expected)=>handle(actor,req('carichi_allenamento',{method:'POST',operation:'replace_session',selector,body:rows,expected}),db);
  await assert.rejects(replace([row('set2',{...selector,seduta:'different'})],{set1:v}),{status:400});assert.deepEqual(await read('carichi_allenamento'),before);
  await replace([row('set2',{...selector,kg:20})],{set1:v});assert(!(await read('carichi_allenamento')).some(r=>r.id==='set1'));
  await assert.rejects(replace([row('set1',selector)],{set1:v}),{status:409});
 });
 await t.test('two transactions editing the same snapshot serialize, one loses and cannot overwrite',async()=>{
  const b=await lab.open();await b.query('set role service_role');const pid=(await b.query('select pg_backend_pid() pid')).rows[0].pid;
  const before=(await read('dati_fisici'))[0];await svc.query('begin');await b.query('begin');
  await save('dati_fisici','one',{winner:true},{one:before.updated_at});
  let settled=false;const pending=handle(actor,req('dati_fisici',{method:'POST',body:row('one',{loser:true}),expected:{one:before.updated_at}}),rpc(b)).then(value=>({value}),error=>({error})).finally(()=>settled=true);
  let waiting=false;for(let i=0;i<100;i++){if((await c.query('select 1 from pg_locks where pid=$1 and not granted',[pid])).rowCount){waiting=true;break;}if(settled)break;await new Promise(r=>setTimeout(r,10));}
  assert(waiting,'must observe actual PostgreSQL lock contention');await svc.query('commit');const result=await pending;assert.equal(result.error?.status,409);await b.query('rollback');assert.equal((await read('dati_fisici'))[0].data.winner,true);
 });
 await t.test('role revocation and transfer are checked from current database state',async()=>{
  await c.query("update clients set pt_assegnato='pt-b' where id='client-a'");await assert.rejects(save('dati_fisici','new'),{status:403});await c.query("update clients set pt_assegnato='pt-a' where id='client-a'");
  await c.query("update operator_effective_roles set active=false where operator_id='pt-a'");await assert.rejects(read('dati_fisici'),{status:403});await c.query("update operator_effective_roles set active=true where operator_id='pt-a'");
 });
 const submit=async(h,input)=>{const r=await h({httpMethod:'POST',body:JSON.stringify(input)});return {status:r.statusCode,...JSON.parse(r.body)}};
 await t.test('consent: one persisted row, identical retries succeed, different replay conflicts',async()=>{
  const token=mint(key,'client-a',now),h=createHandler({key,db,clock:()=>now});const input={action:'submit',token,payload:payload()};
  const a=await submit(h,input);assert.equal(a.status,200);assert.equal(a.created,true);const b=await submit(h,input);assert.equal(b.created,false);assert.equal(b.id,a.id);
  assert.equal((await submit(h,{...input,payload:{...payload(),nome:'Changed'}})).status,409);
  const stored=(await c.query('select to_jsonb(t) r from consensi_cliente t where id=$1',[a.id])).rows[0].r;assert.equal(stored.cliente_id,'client-a');assert.equal(stored.data.nome,'Sintetico');assert.equal(stored.data.source,'consent-gateway-v1');
 });
 await t.test('parallel identical submissions create one row and one notification claim',async()=>{
  const b=await lab.open();await b.query('set role service_role');let notifications=0;const notify=async()=>{notifications++;};
  const a=createHandler({key,db,clock:()=>now,notify,notificationsEnabled:true}),h=createHandler({key,db:rpc(b),clock:()=>now,notify,notificationsEnabled:true});
  const input={action:'submit',token:mint(key,null,now),payload:payload()};const results=await Promise.all([submit(a,input),submit(h,input)]);
  assert(results.every(r=>r.status===200));assert.equal(results.filter(r=>r.created).length,1);assert.equal(notifications,1);assert.equal((await c.query('select count(*)::int n from consensi_cliente where id=$1',[results[0].id])).rows[0].n,1);
 });
 await t.test('an uncertain notification remains reviewable, with no automatic duplicate',async()=>{
  let sent=0;const h=createHandler({key,db,clock:()=>now,notificationsEnabled:true,notify:async()=>{sent++;throw Error('simulated timeout');}}),input={action:'submit',token:mint(key,null,now),payload:payload()};
  const a=await submit(h,input);assert.equal(a.status,200);assert.equal(a.notification,'uncertain');assert.equal((await submit(h,input)).notification,'uncertain');assert.equal(sent,1);
 });
 await t.test('write audit stores metadata, without training or consent payload',async()=>{
  const rows=(await c.query('select to_jsonb(a) r from neacea_access.write_audit a')).rows;assert(rows.length>0);assert(rows.every(({r})=>Object.keys(r).sort().join(',')==='actor_id,at,changed_count,client_id,id,operation,resource'));
 });
 }finally{await lab.close();}
});

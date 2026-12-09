const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto'),cp=require('node:child_process'),net=require('node:net');
const {pathToFileURL}=require('node:url'),{seal,open}=require('./encrypted-bundle.cjs'),{start}=require('../lab/server.cjs');
const root=path.resolve(__dirname,'../..');
test('native pg_dump / encrypted DB, storage and config bundle / fresh-cluster pg_restore',async t=>{
 if(!process.env.PG_TOOLS_BIN)throw Error('Set PG_TOOLS_BIN to reviewed PostgreSQL 17 client tools');
 const bin=fs.realpathSync(process.env.PG_TOOLS_BIN),lib=process.env.PG_TOOLS_LIB||'';
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'neacea-recovery-004-'));let source,dest,destAdmin,destClient;let destDir;
 const env={PATH:process.env.PATH,HOME:dir,LANG:'C.UTF-8',PGPASSWORD:'synthetic-local-only',PGOPTIONS:'-c neacea.environment=local-test',...(lib?{LD_LIBRARY_PATH:lib}:{})};
 function run(name,args){assert(['pg_dump','pg_dumpall','pg_restore','psql'].includes(name));const p=cp.spawnSync(path.join(bin,name),args,{env,encoding:'utf8',timeout:45000,maxBuffer:5000000});if(p.status!==0)throw Error(name+' failed: '+p.stderr);return p.stdout;}
 const connect=(port,db,user='postgres')=>{assert(Number.isInteger(port)&&port>0&&/^neacea_gsr_lab_/.test(db));return ['--host=127.0.0.1','--port='+port,'--username='+user,'--no-password','--dbname='+db];};
 async function snapshot(c){
  const rows={};for(const table of ['clients','visite_allenamento','consensi_cliente','neacea_access.consent_receipts','neacea_access.write_audit'])rows[table]=(await c.query('select to_jsonb(t) row from '+table+' t order by id')).rows.map(x=>x.row);
  const schema=(await c.query("select n.nspname,c.relname,c.relkind,c.relrowsecurity,c.relacl::text acl from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname in ('public','neacea_access') and c.relkind in ('r','v','S') order by 1,2")).rows;
  const functions=(await c.query("select p.proname,pg_get_function_identity_arguments(p.oid) args,p.prosecdef,p.proacl::text acl,md5(pg_get_functiondef(p.oid)) digest from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.prokind='f' order by 1,2")).rows;
  return {rows,schema,functions};
 }
 try{
 source=await start();
 const submit=require('../../gestionale-studio-pt-netlify/netlify/functions/lib/consent-gateway.cjs');const key=crypto.randomBytes(32).toString('hex'),now=Math.floor(Date.now()/1000),handler=submit.createHandler({db:source.db,key,clock:()=>now});
 const body={action:'submit',token:submit.mint(key,'lab-client',now),payload:{nome:'Backup',cognome:'Sintetico',email:'backup@example.test',firma:'Backup Sintetico',data_consenso:new Date().toISOString().slice(0,10),minorenne:false,consensi:{salute:true,attivita:true,rischio:true,privacy:true,minore:false,foto_tecniche:false,marketing:false}}};
 assert.equal((await handler({httpMethod:'POST',body:JSON.stringify(body)})).statusCode,200);
 await source.c.query("insert into neacea_access.write_audit(actor_id,client_id,resource,operation,changed_count) values('lab-owner','lab-client','fixture','save',1)");
 const expected=await snapshot(source.c),artifacts=path.join(dir,'artifacts');fs.mkdirSync(artifacts,{mode:0o700});
 await t.test('consistent custom-format dump and roles without password hashes',async()=>{
  run('pg_dump',[...connect(source.port,'neacea_gsr_lab_browser'),'--format=custom','--file='+path.join(artifacts,'database.dump')]);
  run('pg_dumpall',['--host=127.0.0.1','--port='+source.port,'--username=postgres','--no-password','--roles-only','--no-role-passwords','--file='+path.join(artifacts,'roles.sql')]);
  assert(!fs.readFileSync(path.join(artifacts,'roles.sql'),'utf8').includes('PASSWORD'));
  fs.mkdirSync(path.join(artifacts,'storage'));fs.writeFileSync(path.join(artifacts,'storage/synthetic.txt'),'NEACEA synthetic storage fixture\n');fs.writeFileSync(path.join(artifacts,'config.json'),JSON.stringify({environment:'local-test',notifications:false,credentials:'supplied separately; no production secrets'}));
 });
 const keyFile=path.join(dir,'separate.key');fs.writeFileSync(keyFile,crypto.randomBytes(32),{mode:0o600});const bundle=path.join(dir,'recovery.gsr');let manifest;
 await t.test('bundle encrypts all components; key is outside archive',async()=>{manifest=seal(artifacts,keyFile,bundle);assert.equal(manifest.files.length,4);assert(!fs.readFileSync(bundle).includes(Buffer.from('backup@example.test')));assert(!manifest.files.some(x=>x.path.includes('key')));});
 await t.test('tampered bundle and wrong key are rejected before creating restore files',async()=>{
  const altered=Buffer.from(fs.readFileSync(bundle));altered[altered.length-1]^=1;const bad=path.join(dir,'bad.gsr');fs.writeFileSync(bad,altered);const target=path.join(dir,'rejected');assert.throws(()=>open(bad,keyFile,target,manifest.sha256),/integrity/);assert(!fs.existsSync(target));
  const wrong=path.join(dir,'wrong.key');fs.writeFileSync(wrong,crypto.randomBytes(32),{mode:0o600});assert.throws(()=>open(bundle,wrong,target,manifest.sha256),/authentication/);assert(!fs.existsSync(target));
 });
 const recovered=path.join(dir,'recovered');open(bundle,keyFile,recovered,manifest.sha256);
 const started=performance.now();
 await t.test('restore roles, schema, data and ACL into a second empty PostgreSQL cluster',async()=>{
  const {default:EmbeddedPostgres}=await import(pathToFileURL(path.join(root,'governance/native-postgres/node_modules/embedded-postgres/dist/index.js')));
  const port=await new Promise(r=>{const s=net.createServer();s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>r(p));});});destDir=fs.mkdtempSync(path.join(os.tmpdir(),'neacea-recovered-004-'));
  dest=new EmbeddedPostgres({databaseDir:destDir,port,user:'lab_restore_admin',password:'synthetic-local-only',persistent:false,postgresFlags:['-h','127.0.0.1','-k',''],onLog(){},onError(){}});await dest.initialise();await dest.start();
  destAdmin=dest.getPgClient('postgres','127.0.0.1');await destAdmin.connect();await destAdmin.query('create database neacea_gsr_lab_restore');
  run('psql',[...connect(port,'neacea_gsr_lab_restore','lab_restore_admin'),'--set=ON_ERROR_STOP=1','--single-transaction','--file='+path.join(recovered,'roles.sql')]);
  run('pg_restore',[...connect(port,'neacea_gsr_lab_restore','lab_restore_admin'),'--exit-on-error','--single-transaction',path.join(recovered,'database.dump')]);
  destClient=dest.getPgClient('neacea_gsr_lab_restore','127.0.0.1');await destClient.connect();assert.deepEqual(await snapshot(destClient),expected);
 });
 await t.test('restored database denies anon, preserves receipt replay and restores audit sequence',async()=>{
  await destClient.query('set role anon');await assert.rejects(destClient.query('select * from consensi_cliente'),{code:'42501'});await assert.rejects(destClient.query("select public.studio_submit_consent(null,null,null,null,null)"),{code:'42501'});await destClient.query('reset role');
  const row=(await destClient.query('select * from neacea_access.consent_receipts')).rows[0];await destClient.query('set role service_role');const result=(await destClient.query('select public.studio_submit_consent($1,$2,$3,$4,$5) result',[row.id,row.token_hash,row.payload_hash,'lab-client',JSON.stringify(body.payload)])).rows[0].result;assert.equal(result.created,false);await destClient.query("insert into neacea_access.write_audit(actor_id,client_id,resource,operation,changed_count) values('lab-owner','lab-client','fixture','save',1)");await destClient.query('reset role');assert.equal((await destClient.query('select max(id)::int n from neacea_access.write_audit')).rows[0].n,2);
 });
 await t.test('storage and configuration recovered byte-for-byte; repeat restore cannot overwrite',async()=>{
  for(const name of ['storage/synthetic.txt','config.json'])assert(fs.readFileSync(path.join(recovered,name)).equals(fs.readFileSync(path.join(artifacts,name))));assert.throws(()=>open(bundle,keyFile,recovered,manifest.sha256),/already exists/);
 });
 console.log(JSON.stringify({scope:'Synthetic full laboratory database only; not Supabase service recovery',restore_ms:Math.round(performance.now()-started),components:manifest.files.map(x=>x.path),client_version:run('pg_dump',['--version']).trim(),server_version:(await source.c.query('show server_version')).rows[0].server_version}));
 }finally{if(destClient)await destClient.end();if(destAdmin)await destAdmin.end();if(dest)await dest.stop();if(destDir)fs.rmSync(destDir,{recursive:true,force:true});if(source)await source.close();fs.rmSync(dir,{recursive:true,force:true});}
});

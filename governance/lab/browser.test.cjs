const {test}=require('node:test'),assert=require('node:assert/strict'),path=require('node:path');
const {chromium}=require(path.resolve(__dirname,'../../gestionale-studio-pt-netlify/tools/coaching-editor/node_modules/playwright'));
const {start}=require('./server.cjs');
test('isolated Chromium and PostgreSQL: actual frontend routes, authentication and persistence',async t=>{
 const lab=await start();let browser;
 try{
 browser=await chromium.launch({executablePath:process.env.CHROME_PATH,headless:true,args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost']});
 const errors=[],blocked=[];const context=await browser.newContext({viewport:{width:1280,height:900},serviceWorkers:'block'});
 context.setDefaultTimeout(7000);
 await context.route('**/*',route=>{if(new URL(route.request().url()).origin!==lab.origin){blocked.push(new URL(route.request().url()).hostname);return route.abort();}return route.continue();});
 const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());
 async function login(p,email='owner@example.test'){
  await p.locator('[role=dialog] input[name=email]').fill(email);await p.locator('[role=dialog] input[name=code]').fill('123456');await p.locator('[role=dialog] button').click();await p.locator('[role=dialog]').waitFor({state:'detached'});
 }
 await t.test('login uses signed fixture session; protected roster and client detail load from PostgreSQL',async()=>{
  await page.goto(lab.origin+'/scheda-cliente/');await page.locator('[role=dialog]').waitFor();assert.equal((await lab.c.query('select count(*)::int n from visite_allenamento')).rows[0].n,1);
  await login(page);await page.locator('#lista-body .trow').waitFor();assert.match(await page.locator('#lista-body').innerText(),/Cliente Sintetico/);
  await page.locator('#lista-body .trow').click();await page.locator('#view-scheda.active').waitFor();assert.match(await page.locator('#riep-visite').innerText(),/Visita sintetica/);
 });
 await t.test('UI visit save persists, while a stale delete retains the row and shows the conflict',async()=>{
  await page.evaluate(()=>openMo('mo-visita'));await page.locator('#v-data').fill('2026-12-09');await page.locator('#v-peso').fill('72');await page.locator('#v-note').fill('Nuova visita sintetica');
  await page.locator('[onclick="salvaVisita()"]:visible').click();await page.locator('#mo-visita.open').waitFor({state:'hidden'});
  assert.equal((await lab.c.query('select count(*)::int n from visite_allenamento')).rows[0].n,2);
  await lab.c.query("update visite_allenamento set updated_at=clock_timestamp(),data=jsonb_set(data,'{note}','\"Modifica concorrente sintetica\"') where id='lab-visit'");
  await page.locator('[onclick="eliminaVisita(\'lab-visit\')"]').click();await page.waitForFunction(()=>document.getElementById('toast').textContent.includes('Dati cambiati'));
  assert.equal(await page.locator('[onclick="eliminaVisita(\'lab-visit\')"]').count(),1);assert.equal((await lab.c.query("select count(*)::int n from visite_allenamento where id='lab-visit'")).rows[0].n,1);
 });
 await t.test('blocked general edit is visibly rejected without changing the displayed client',async()=>{
  await page.evaluate(()=>{openMo('mo-modifica');document.getElementById('mod-nome').value='Name must not persist';});
  await page.locator('[onclick="salvaModifica()"]:visible').click();await page.waitForFunction(()=>document.getElementById('toast').textContent.includes('Calendario NEACEA'));
  assert.equal(await page.evaluate(()=>clienteAtt.nome),'Cliente');assert.equal(await page.locator('#mo-modifica.open').count(),1);
 });
 let invite;
 await t.test('authenticated print generates a signed local client invitation',async()=>{
  await page.goto(lab.origin+'/calendario-studio/consenso/?cliente=lab-client');await page.locator('#doc').waitFor({state:'visible'});
  await page.locator('#invite-button').click();await page.locator('#consent-invite').waitFor();invite=await page.locator('#consent-invite').inputValue();assert(invite.startsWith(lab.origin+'/consenso-cliente/#cap='));
 });
 async function fill(p){await p.locator('#nome').fill('Cliente');await p.locator('#cognome').fill('Sintetico');await p.locator('#email').fill('client@example.test');await p.locator('#firma').fill('Cliente Sintetico');for(const id of ['c1','c2','c3','c4'])await p.locator('#'+id).check();}
 await t.test('mobile form validates minor fields and submits once to the real local gateway/SQL',async()=>{
  const mobile=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'});
  await mobile.route('**/*',r=>new URL(r.request().url()).origin===lab.origin?r.continue():r.abort());const p=await mobile.newPage();p.on('pageerror',e=>errors.push(e.message));
  await p.goto(invite);await fill(p);await p.locator('#clienteMinorenne').check();await p.locator('#submitBtn').click();assert.equal((await lab.c.query('select count(*)::int n from consensi_cliente')).rows[0].n,0);
  await p.locator('#tutoreNome').fill('Tutore Sintetico');await p.locator('#tutoreRapporto').fill('Genitore');await p.locator('#tutoreTelefono').fill('000');await p.locator('#firmaTutore').fill('Tutore Sintetico');await p.locator('#cMinore').check();await p.locator('#submitBtn').click();await p.locator('#doneBox.show').waitFor();
  const rows=(await lab.c.query('select to_jsonb(c) r from consensi_cliente c')).rows;assert.equal(rows.length,1);assert.equal(rows[0].r.cliente_id,'lab-client');assert.equal(rows[0].r.data.minorenne,true);assert.equal(rows[0].r.data.tutore.nome,'Tutore Sintetico');assert.equal(lab.stats.notifications,1);
  assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'mobile form overflow');await mobile.close();
 });
 await t.test('archived consent prints saved signature and rejects a PT session',async()=>{
  const id=(await lab.c.query('select id from consensi_cliente')).rows[0].id;
  await page.goto(lab.origin+'/calendario-studio/consenso/?consenso='+id);await page.locator('#doc').waitFor({state:'visible'});assert.match(await page.locator('#doc').innerText(),/Cliente Sintetico/);
  const pt=await context.newPage();await pt.goto(lab.origin+'/scheda-cliente/');await login(pt,'pt@example.test');await pt.goto(lab.origin+'/calendario-studio/consenso/?consenso='+id);await pt.waitForFunction(()=>document.getElementById('status').className==='error');assert.equal(await pt.locator('#doc').isVisible(),false);await pt.close();
 });
 await t.test('tablet viewport shows consent form without overflow and remote configuration is rejected',async()=>{
  await page.setViewportSize({width:820,height:1180});await page.goto(lab.origin+'/consenso-cliente/');assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  const source=require('node:fs').readFileSync(path.resolve(__dirname,'../../gestionale-studio-pt-netlify/app/calendario-studio/studio-private-data.js'),'utf8');
  assert.throws(()=>require('node:vm').runInNewContext(source,{window:{NEACEA_LOCAL_TEST:true},location:{hostname:'production.example.test',origin:'https://production.example.test'}}),/Ambiente locale/);
 });
 assert.deepEqual(errors,[]);await context.close();console.log('No real provider invoked; notifications are local counters; Chromium tablet emulation is not Safari/iPad hardware.');
 }finally{if(browser)await browser.close();await lab.close();}
});

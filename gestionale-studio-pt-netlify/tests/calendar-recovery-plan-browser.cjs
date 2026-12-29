'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {chromium}=require('playwright');

// Chromium usa solo i file del candidato e il gateway locale autenticato.
// Le richieste RPC passano sulla stessa connessione della transazione di prova.
module.exports=async function open({c,owner,trainer,all,withDB}){
  const lib=process.env.D+'/netlify/functions/';
  const service=async fn=>{
    await c.query('set local role service_role');
    try{return await fn(c)}finally{await c.query('reset role')}
  };
  const directoryService=fn=>withDB('original',async client=>{
    await client.query('set role service_role');
    return fn(client);
  });
  const auth=await require(process.cwd()+'/prova-accesso.cjs')({service:directoryService,lib,actor:owner,trainer});
  const directory=global.fetch;
  global.fetch=async (url,options)=>{
    const u=new URL(url);
    assert.equal(u.origin,'https://replica.invalid');
    if(options.method==='GET')return directory(url,options);
    assert.equal(u.pathname,'/rest/v1/rpc/calendar_recovery_plan');
    const b=JSON.parse(options.body);
    assert.equal(b.p_actor_id,owner);
    assert.equal(b.p_actor_role,'owner');
    const {rows}=await service(client=>client.query('select public.calendar_recovery_plan($1,$2,$3,$4) r',
      [b.p_actor_id,b.p_actor_role,b.p_expected,b.p_confirmation]));
    return Response.json(rows[0].r);
  };
  const handler=require(lib+'calendar-activity').handler;
  const browser=await chromium.launch();
  const page=await browser.newPage({locale:'it-IT',timezoneId:'Europe/Rome'});
  const errors=[],writes=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('dialog',d=>d.dismiss());
  page.setDefaultTimeout(4500);
  let result,cache;
  const read=async table=>cache[table]||[];
  await page.route('**/*',async route=>{
    const req=route.request(),u=new URL(req.url());
    if(u.hostname.startsWith('fonts.'))return route.fulfill({body:''});
    if(u.pathname.endsWith('/segnalazioni'))return require('./helpers/calendar-feedback-route.cjs')(route);
    if(u.pathname.endsWith('calendar-runtime'))return route.fulfill({json:{CALENDAR_FLEX_MODE:true}});
    if(u.pathname.endsWith('calendar-private-data'))return require('./helpers/calendar-private-route.cjs').fulfill(route,{all:read},auth.owner);
    if(u.pathname.endsWith('calendar-agent-readonly'))return route.fulfill({json:{theme:{}}});
    if(u.pathname.endsWith('apple-caldav-link'))return route.fulfill({json:{eligible:false}});
    if(/(whatsapp-agenda|calendar-client-finance)$/.test(u.pathname))return route.fulfill({status:403,json:{error:'disabled'}});
    if(u.pathname.endsWith('calendar-activity')){
      const op=req.postDataJSON().operation;
      if(!['session','preview_recovery','cancel_and_recover'].includes(op))return route.fulfill({json:[]});
      const response=await handler({httpMethod:'POST',body:req.postData()});
      if(op==='cancel_and_recover'){writes.push(op);result=JSON.parse(response.body)}
      if(response.statusCode!==200)errors.push(op+' '+response.statusCode);
      return route.fulfill({status:response.statusCode,contentType:'application/json',body:response.body});
    }
    if(u.pathname.includes('/rest/v1/')){
      assert.equal(req.method(),'GET');
      const t=u.pathname.split('/').pop();
      return route.fulfill({json:['clients','operators','appointments'].includes(t)?await read(t):[]});
    }
    assert.equal(u.hostname,'calendar.test');
    const asset=u.pathname==='/'?'/index.html':u.pathname;
    const file=path.join(process.env.D,'app/calendario-studio',asset);
    return route.fulfill({contentType:asset.endsWith('.js')?'application/javascript':asset.endsWith('.css')?'text/css':'text/html',body:fs.readFileSync(file)});
  });
  const navigate=async source=>{
    cache={operators:await all('operators'),clients:await all('clients'),appointments:await all('appointments')};
    await page.goto('https://calendar.test/?access='+encodeURIComponent(auth.owner));
    await page.waitForFunction(id=>State.getAppointments().some(a=>a.id===id),source.id);
  };
  return {
    close:async()=>{await browser.close();auth.finish();assert.deepEqual(errors,[])},
    run:async(source,preview,i,unchanged)=>{
      await page.setViewportSize({width:i%2?360:1440,height:800});
      await navigate(source);
      await page.evaluate(id=>App.openDetail(id),source.id);
      const click=()=>page.getByRole('button',{name:'Annullata · da recuperare',exact:true}).click();
      const dlg=page.locator('dialog#recovery-plan');
      const count=writes.length;
      await click();
      await dlg.waitFor();
      assert.equal(await dlg.locator('tbody tr').count(),preview.moves.length);
      const date=(day,t)=>day.split('-').reverse().join('/')+' '+t.slice(0,5);
      assert.ok((await dlg.innerText()).includes(date(preview.date,preview.time)));
      for(const [j,m] of preview.moves.entries()){
        const cells=await dlg.locator('tbody tr').nth(j).locator('td').allTextContents();
        assert.deepEqual(cells,[date(m.from,m.fromTime),date(m.date,m.time)]);
      }
      assert.ok(await dlg.evaluate(d=>d.scrollWidth<=d.clientWidth && d.getBoundingClientRect().right<=innerWidth));
      await dlg.getByRole('button',{name:'Indietro'}).click();
      await dlg.waitFor({state:'detached'});
      await unchanged();
      assert.equal(writes.length,count);
      await click();
      await dlg.getByRole('button',{name:/Conferma/}).click();
      await page.locator('#calendar-recovery-notice').waitFor();
      assert.equal(writes.length,count+1);
      const verify=()=>page.evaluate(({moves,recovery})=>{
        const rows=State.getAppointments();
        return [...moves,recovery].every(row=>rows.some(a=>a.id===row.id && a.date===row.date && a.startTime===row.time.slice(0,5)));
      },{moves:preview.moves,recovery:{id:result.recovery.id,date:preview.date,time:preview.time}});
      assert.ok(await verify());
      await navigate(source);
      assert.ok(await verify());
      return result;
    }
  };
};

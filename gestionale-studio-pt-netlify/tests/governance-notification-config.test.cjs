const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../netlify/functions/form-notify.js'),'utf8');
function fixture(env){let calls=0;const c={exports:{},process:{env},URL,fetch:async()=>{calls++;return {ok:true,status:200,text:async()=>JSON.stringify({success:true})}},console:{error(){},warn(){},log(){}}};vm.runInNewContext(source,c);return {handler:c.exports.handler,calls:()=>calls};}
test('notification is unavailable without configured credentials; no fallback or outbound request',async()=>{
 for(const env of [{},{GAS_WEBAPP_URL:'https://script.google.com/macros/s/synthetic/exec'},{GAS_SECRET_TOKEN:'synthetic'},{GAS_WEBAPP_URL:'http://script.google.com/x',GAS_SECRET_TOKEN:'synthetic'},{GAS_WEBAPP_URL:'https://example.test/x',GAS_SECRET_TOKEN:'synthetic'}]){const f=fixture(env),r=await f.handler({httpMethod:'POST',body:'{}'});assert.equal(r.statusCode,503);assert.equal(f.calls(),0);}
 assert(!source.includes('DEFAULT_TOKEN'));assert(!source.includes('DEFAULT_SCRIPT_URL'));
});
test('configured existing GAS protocol preserves acknowledgment using only a mock transport',async()=>{
 const f=fixture({GAS_WEBAPP_URL:'https://script.google.com/macros/s/synthetic/exec',GAS_SECRET_TOKEN:'synthetic'});const r=await f.handler({httpMethod:'POST',body:JSON.stringify({type:'consenso_cliente',payload:{nome:'Synthetic'}})});assert.equal(r.statusCode,200);assert.equal(JSON.parse(r.body).success,true);assert.equal(f.calls(),1);
});

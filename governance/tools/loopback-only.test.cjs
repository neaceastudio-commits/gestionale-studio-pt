const test=require('node:test');
const assert=require('node:assert/strict');
const net=require('node:net');
require('./loopback-only.cjs');
test('rejects nonlocal TCP before connecting',()=>{
 assert.throws(()=>net.connect({host:'198.51.100.1',port:9}),/NEACEA_NONLOCAL_CONNECTION_BLOCKED/);
 assert.throws(()=>net.connect(9,'example.invalid'),/NEACEA_NONLOCAL_CONNECTION_BLOCKED/);
});
test('rejects fetch, HTTP and TLS',()=>{
 assert.throws(()=>fetch('https://example.invalid'),/NEACEA_NETWORK_DISABLED/);
 assert.throws(()=>require('node:https').get('https://example.invalid'),/NEACEA_NETWORK_DISABLED/);
 assert.throws(()=>require('node:tls').connect({host:'example.invalid',port:443}),/NEACEA_NETWORK_DISABLED/);
});
test('allows an isolated loopback TCP fixture',async()=>{
 const server=net.createServer(s=>s.end('fixture'));
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 try{
  const body=await new Promise((resolve,reject)=>{
   let text='';const s=net.connect({host:'127.0.0.1',port:server.address().port});
   s.on('data',x=>text+=x);s.on('end',()=>resolve(text));s.on('error',reject);
  });assert.equal(body,'fixture');
 }finally{await new Promise(resolve=>server.close(resolve));}
});

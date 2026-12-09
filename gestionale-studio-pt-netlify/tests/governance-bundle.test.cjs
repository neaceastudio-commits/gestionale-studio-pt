const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const {seal,open}=require('../../governance/recovery/encrypted-bundle.cjs');
test('encrypted bundle rejects traversal, duplicate artifacts, unsafe key placement and symlinks',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'neacea-bundle-unit-')),key=path.join(root,'key'),art=path.join(root,'artifacts');fs.mkdirSync(art);fs.writeFileSync(key,crypto.randomBytes(32),{mode:0o600});fs.writeFileSync(path.join(art,'file'),'synthetic');
 try{
  const internal=path.join(art,'secret');fs.copyFileSync(key,internal);fs.chmodSync(internal,0o600);assert.throws(()=>seal(art,internal,path.join(root,'out')),/outside/);fs.unlinkSync(internal);
  fs.symlinkSync(key,path.join(art,'link'));assert.throws(()=>seal(art,key,path.join(root,'out')),/symlink/);fs.unlinkSync(path.join(art,'link'));
  fs.chmodSync(key,0o644);assert.throws(()=>seal(art,key,path.join(root,'out')),/private/);fs.chmodSync(key,0o600);
  const magic=Buffer.from('NEACEA-GSR-BUNDLE-V1\n'),good={path:'a',bytes:1,sha256:crypto.createHash('sha256').update('x').digest('hex'),base64:Buffer.from('x').toString('base64')};
  for(const files of [[{...good,path:'../escape'}],[{...good,path:'/absolute'}],[good,good],[{...good,sha256:'0'.repeat(64)}]]){
   const nonce=crypto.randomBytes(12),cipher=crypto.createCipheriv('aes-256-gcm',fs.readFileSync(key),nonce);cipher.setAAD(magic);const encrypted=Buffer.concat([cipher.update(JSON.stringify({version:1,files})),cipher.final()]);const bytes=Buffer.concat([magic,nonce,cipher.getAuthTag(),encrypted]),p=path.join(root,'invalid');fs.writeFileSync(p,bytes);
   assert.throws(()=>open(p,key,path.join(root,'destination'),crypto.createHash('sha256').update(bytes).digest('hex')));assert(!fs.existsSync(path.join(root,'destination')));
  }
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});

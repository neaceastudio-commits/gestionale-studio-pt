'use strict';
// Offline artifact envelope; no network, production export or key management service.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const MAGIC=Buffer.from('NEACEA-GSR-BUNDLE-V1\n'),LIMIT=100*1024*1024;
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
function relative(name){if(typeof name!=='string'||!name||name.includes('\\')||name.startsWith('/')||name.split('/').some(x=>!x||x==='.'||x==='..')||name.includes('\0'))throw Error('Unsafe artifact path');return name;}
function readKey(file){const st=fs.lstatSync(file);if(!st.isFile()||st.isSymbolicLink()||(st.mode&0o077)!==0)throw Error('Key must be a private regular file (0600)');const key=fs.readFileSync(file);if(key.length!==32)throw Error('Invalid key length');return key;}
function seal(directory,keyFile,output){
 const root=fs.realpathSync(directory),keyPath=fs.realpathSync(keyFile),out=path.resolve(output);
 if(keyPath===root||keyPath.startsWith(root+path.sep)||out.startsWith(root+path.sep))throw Error('Key and output must be outside artifacts');
 const files=[];let total=0;
 function walk(dir){for(const name of fs.readdirSync(dir).sort()){const p=path.join(dir,name),s=fs.lstatSync(p);if(s.isSymbolicLink())throw Error('Artifact symlink rejected');if(s.isDirectory())walk(p);else if(s.isFile()){if(s.size>LIMIT||files.length>=10000)throw Error('Artifact size or count limit');const b=fs.readFileSync(p);total+=b.length;if(total>LIMIT)throw Error('Artifact size limit');files.push({path:relative(path.relative(root,p).split(path.sep).join('/')),bytes:b.length,sha256:hash(b),base64:b.toString('base64')});}else throw Error('Unsupported artifact');}}
 walk(root);if(!files.length)throw Error('Empty artifact set');
 const nonce=crypto.randomBytes(12),cipher=crypto.createCipheriv('aes-256-gcm',readKey(keyFile),nonce);cipher.setAAD(MAGIC);
 const payload=Buffer.from(JSON.stringify({version:1,files})),encrypted=Buffer.concat([cipher.update(payload),cipher.final()]);
 const result=Buffer.concat([MAGIC,nonce,cipher.getAuthTag(),encrypted]);fs.writeFileSync(output,result,{flag:'wx',mode:0o600});return {sha256:hash(result),files:files.map(({base64,...metadata})=>metadata),encrypted_bytes:result.length};
}
function open(bundle,keyFile,destination,expectedSha256){
 if(!/^[a-f0-9]{64}$/.test(expectedSha256||''))throw Error('Expected digest required from protected record');
 const st=fs.lstatSync(bundle);if(!st.isFile()||st.isSymbolicLink()||st.size>LIMIT*2)throw Error('Invalid bundle');const data=fs.readFileSync(bundle);if(hash(data)!==expectedSha256)throw Error('Bundle integrity mismatch');if(!data.subarray(0,MAGIC.length).equals(MAGIC))throw Error('Unsupported bundle format');
 const start=MAGIC.length,decipher=crypto.createDecipheriv('aes-256-gcm',readKey(keyFile),data.subarray(start,start+12));decipher.setAAD(MAGIC);decipher.setAuthTag(data.subarray(start+12,start+28));
 let payload;try{payload=JSON.parse(Buffer.concat([decipher.update(data.subarray(start+28)),decipher.final()]).toString());}catch{throw Error('Bundle authentication failed');}
 if(payload.version!==1||!Array.isArray(payload.files)||!payload.files.length)throw Error('Invalid manifest');
 const seen=new Set();let total=0;
 const files=payload.files.map(x=>{const name=relative(x.path);if(seen.has(name))throw Error('Duplicate artifact');seen.add(name);const bytes=Buffer.from(x.base64,'base64');total+=bytes.length;if(total>LIMIT||bytes.length!==x.bytes||hash(bytes)!==x.sha256)throw Error('Artifact integrity mismatch');return {name,bytes};});
 // Validate completely before making the destination visible. Never overwrite an existing tree.
 if(fs.existsSync(destination))throw Error('Restore destination already exists');fs.mkdirSync(destination,{mode:0o700});
 try{for(const {name,bytes} of files){const target=path.join(destination,name);fs.mkdirSync(path.dirname(target),{recursive:true,mode:0o700});fs.writeFileSync(target,bytes,{flag:'wx',mode:0o600});}}
 catch(e){fs.rmSync(destination,{recursive:true,force:true});throw e;}
 return {files:files.length};
}
module.exports={seal,open};

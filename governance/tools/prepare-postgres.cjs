// Only hydrate the reviewed, pinned Linux x64 package. Never run npm lifecycle scripts.
'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
if(process.platform!=='linux'||process.arch!=='x64')throw Error('Reviewed native fixture requires Linux x64');
const root=path.resolve(__dirname,'../native-postgres/node_modules/@embedded-postgres/linux-x64');
const pkg=JSON.parse(fs.readFileSync(path.join(root,'package.json')));
if(pkg.version!=='17.6.0-beta.15')throw Error('Unexpected PostgreSQL fixture version');
const bytes=fs.readFileSync(path.join(root,'native/pg-symlinks.json'));
if(crypto.createHash('sha256').update(bytes).digest('hex')!=='4d6f8c95e9e50784db1a50339a33202f6908c7f1dd71636e9315c16ed33a88ba')throw Error('Unreviewed native symlink manifest');
const native=fs.realpathSync(path.join(root,'native'))+path.sep;
for(const {source,target} of JSON.parse(bytes)){
 const s=path.resolve(root,source),t=path.resolve(root,target);
 if(!s.startsWith(native)||!t.startsWith(native)||!fs.realpathSync(s).startsWith(native)||!fs.realpathSync(path.dirname(t)).startsWith(native))throw Error('Native path escapes fixture');
 try{fs.symlinkSync(path.relative(path.dirname(t),s),t);}catch(e){if(e.code!=='EEXIST'||fs.realpathSync(t)!==fs.realpathSync(s))throw e;}
}
console.log('Pinned native PostgreSQL fixture prepared; no provider credentials required.');

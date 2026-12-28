// Keep the original source tree for dependencies outside the functions folder.
// Other Calendar functions retain their existing packaging and configuration.
const fs=require('node:fs'),path=require('node:path');
const {execFileSync}=require('node:child_process');
const target=path.resolve(__dirname,'../../.netlify/calendar-functions/calendar-client-finance.js');
fs.mkdirSync(path.dirname(target),{recursive:true});
fs.writeFileSync(target,'exports.handler = require("../../gestionale-studio-pt-netlify/netlify/functions/calendar-client-finance.js").handler;\n');
const agent=path.join(path.dirname(target),'calendar-agent-readonly.mjs');
const agentRuntime=path.join(__dirname,'calendar-agent-runtime');
execFileSync('npm',['ci','--prefix',agentRuntime,'--omit=dev','--ignore-scripts','--no-audit','--no-fund'],{stdio:'inherit'});
fs.writeFileSync(agent,`import handler from "../../gestionale-studio-pt-netlify/netlify/functions/calendar-agent-readonly.mjs";
export default handler;
export const config = { rateLimit: { action: 'rate_limit', aggregateBy: ['ip','domain'], windowSize: 60, windowLimit: 30 } };
`);

// The copied renewal function uses the same schedule module as the browser.
const lib=path.join(path.dirname(target),'lib');
for(const name of ['whatsapp-agenda-text.js','whatsapp-client-models.js'])fs.copyFileSync(path.resolve(__dirname,'../app/calendario-studio/js/'+name),path.join(lib,name));
fs.copyFileSync(path.resolve(__dirname,'../app/calendario-studio/js/package-schedule.js'),path.join(lib,'package-schedule.js'));
const imported="require('../../../app/calendario-studio/js/package-schedule')";
for(const name of ['expected-renewals.js','calendar-fixed-schedule.cjs']){
 const file=path.join(lib,name),source=fs.readFileSync(file,'utf8');
 if(!source.includes(imported))throw Error('Weekly schedule dependency is missing: '+name);
 fs.writeFileSync(file,source.replace(imported,"require('./package-schedule')"));
}

// Activity endpoints use the same ledger as the browser and the finance endpoint.
const finance=path.join(lib,'calendar-client-finance.js');
const ledgerImport="require('../../../app/calendario-studio/js/package-ledger')";
const financeSource=fs.readFileSync(finance,'utf8');
if(!financeSource.includes(ledgerImport))throw Error('Missing Calendar package ledger import');
fs.copyFileSync(path.resolve(__dirname,'../app/calendario-studio/js/package-ledger.js'),path.join(lib,'package-ledger.js'));
fs.writeFileSync(finance,financeSource.replace(ledgerImport,"require('./package-ledger')"));

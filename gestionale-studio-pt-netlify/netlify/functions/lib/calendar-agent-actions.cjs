'use strict';

const {createHmac,randomUUID,timingSafeEqual}=require('node:crypto');
const {createService,upstream}=require('./calendar-client-finance');
const {db}=require('./calendar-audit-auth');
const {visibleClient}=require('./pt-client-scope');
const {makePlanning}=require('./calendar-agent-planning.cjs');

const paymentTool={type:'function',name:'prepara_incasso_calendario',strict:true,
  description:'Prepara la registrazione di un incasso già ricevuto. Cerca il cliente e restituisce il riepilogo da confermare nell’interfaccia. Usa null per importo, data, metodo o nota quando la Direzione non li ha indicati. Per oggi usa la data di Roma indicata. Non scegliere il metodo al posto della Direzione.',
  parameters:{type:'object',additionalProperties:false,required:['cliente','importo','data','metodo','nota'],properties:{
    cliente:{type:['string','null']},importo:{type:['number','null']},data:{type:['string','null']},
    metodo:{type:['string','null'],enum:['Contanti','Carta / POS','Bonifico','Altro',null]},nota:{type:['string','null']},
  }},
};
const fields=['cliente','importo','data','metodo','nota'];
const methods=new Set(['Contanti','Carta / POS','Bonifico','Altro']);
const normalize=value=>String(value||'').normalize('NFD').replace(/\p{M}/gu,'').trim().toLocaleLowerCase('it');
const name=customer=>[customer.nome,customer.cognome].filter(Boolean).join(' ');
const fail=(message,statusCode=409)=>{throw Object.assign(new Error(message),{statusCode});};
const currentDate=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Rome',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());

function validDate(value,today) {
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value)||value>today)return false;
  const date=new Date(value+'T12:00:00Z');
  return Number.isFinite(date.getTime())&&date.toISOString().slice(0,10)===value;
}

function sign(payload,actor,secret,scope) {
  return createHmac('sha256',secret()).update(JSON.stringify(['calendar-agent/action/v1',scope,actor.id,actor.accessVersion??0,payload])).digest();
}

function seal(plan,actor,secret,scope) {
  const payload=Buffer.from(JSON.stringify(plan)).toString('base64url');
  return payload+'.'+sign(payload,actor,secret,scope).toString('base64url');
}

function unseal(ticket,actor,secret,scope) {
  if(typeof ticket!=='string'||!/^[-\w]{1,3500}\.[-\w]{43}$/.test(ticket))fail('Conferma non valida.',400);
  const [payload,signed]=ticket.split('.');
  const signature=Buffer.from(signed,'base64url');
  const expected=sign(payload,actor,secret,scope);
  if(signature.length!==expected.length||!timingSafeEqual(signature,expected))fail('Questa proposta non appartiene alla sessione.',403);
  const plan=JSON.parse(Buffer.from(payload,'base64url'));
  if(plan.expires<=Date.now())fail('La proposta è scaduta. Chiedine una nuova.',410);
  return plan;
}

function makeActions({database=db,provider=upstream,date=currentDate}={}) {
  const finance=createService({db:database,upstream:provider});

  async function findCustomers(term) {
    const all=[];
    for(let offset=0;offset<50000;offset+=500){
      const rows=await database('clients',{query:'?select=id,nome,cognome,active,stato_abbonamento&order=id.asc&limit=500&offset='+offset});
      if(!Array.isArray(rows))fail('Elenco clienti indisponibile.',503);
      all.push(...rows.filter(visibleClient));
      if(rows.length<500) {
        const exact=all.filter(row=>normalize(name(row))===term);
        return exact.length?exact:all.filter(row=>term.split(/\s+/).every(part=>normalize(name(row)).includes(part)));
      }
    }
    fail('Elenco clienti incompleto. Riprova più tardi.',503);
  }

  async function findCustomer(value) {
    const term=typeof value==='string'&&value.length<=140?normalize(value):'';
    if(!term)return {data:{chiarimento:'Indica il nome del cliente.'}};
    const matches=await findCustomers(term);
    if(matches.length===1)return {customer:matches[0]};
    return {data:{chiarimento:matches.length?'Indica il cognome o il nome completo.':'Cliente attivo non trovato.',clienti:matches.slice(0,8).map(name)}};
  }

  const planning=makePlanning({database,date,findCustomer});

  function forSession(actor,secret,scope,theme,extraCommands=[]) {
    if(actor?.accessLevel!=='owner')fail('Azioni riservate alla Direzione.',403);
    const financeActor={id:actor.id,role:'owner'};
    const commands=[...planning,...(theme?[theme]:[]),...extraCommands];

    async function preview(args) {
      if(!args||Array.isArray(args)||Object.keys(args).length!==fields.length||!fields.every(field=>Object.hasOwn(args,field))) {
        return {data:{errore:'Campi dell’incasso non validi.'}};
      }
      const match=await findCustomer(args.cliente);
      if(!match.customer)return {data:match.data};
      const {customer}=match;
      const missing=[];
      const cents=Math.round(args.importo*100);
      if(typeof args.importo!=='number'||!Number.isSafeInteger(cents)||cents<=0||Math.abs(args.importo-cents/100)>1e-8)missing.push('un importo positivo con massimo due decimali');
      if(!validDate(args.data,date()))missing.push('una data di incasso non futura');
      if(!methods.has(args.metodo))missing.push('il metodo (Contanti, Carta / POS, Bonifico o Altro)');
      if(args.nota!==null&&(typeof args.nota!=='string'||args.nota.trim().length>160))missing.push('una nota di massimo 160 caratteri');
      if(missing.length)return {data:{cliente:name(customer),chiarimento:'Indica '+missing.join(', ')+'.'}};
      const account=await finance.describePayment(financeActor,customer.id);
      if(account.pending)return {data:{errore:'C’è un incasso da verificare. Usa Riprova conferma in Pagamenti.'}};
      if(cents>Math.round(account.balance*100))return {data:{errore:'L’incasso supera il saldo del ciclo.',saldo:account.balance}};
      const plan={kind:'payment',clientId:customer.id,amount:cents/100,date:args.data,method:args.metodo,
        note:args.nota?.trim()||'',snapshot:account.snapshot,source:account.source,requestId:randomUUID(),expires:Date.now()+10*60*1000};
      const summary={kind:plan.kind,client:account.name,amount:plan.amount,date:plan.date,method:plan.method,note:plan.note,
        register:plan.source==='scadenze'?'Gestione Scadenze':'Calendario'};
      return {data:{cliente:summary.client,importo:summary.amount,data:summary.date,metodo:summary.method,registro:summary.register,stato:'da confermare'},
        review:{...summary,ticket:seal(plan,actor,secret,scope)}};
    }

    async function confirm(ticket) {
      const plan=unseal(ticket,actor,secret,scope);
      if(plan.kind!=='payment'){
        const command=commands.find(item=>item.kind===plan.kind);
        if(!command)fail('Azione non disponibile.',400);
        return command.confirm(financeActor,plan);
      }
      const result=await finance.registerAgentPayment(financeActor,plan);
      return {kind:'payment',amount:plan.amount,date:plan.date,balance:result.balance};
    }

    async function invoke(name,args) {
      if(name===paymentTool.name)return {fonte:'Pagamenti Calendario',nominativo:true,...await preview(args)};
      const command=commands.find(item=>item.schema.name===name);
      if(!command)fail('Azione non disponibile.',400);
      try {
        const result=await command.preview(args);
        const ticket=result.plan&&seal({kind:command.kind,...result.plan,requestId:randomUUID(),expires:Date.now()+10*60*1000},actor,secret,scope);
        return {fonte:command.source||'Calendario Studio',nominativo:true,data:result.data,...(ticket?{review:{...result.summary,ticket}}:{})};
      }catch(error) {
        if(!error.statusCode)throw error;
        return {fonte:command.source||'Calendario Studio',nominativo:true,data:{errore:error.message}};
      }
    }

    return {schemas:[paymentTool,...commands.map(command=>command.schema)],preview,invoke,confirm};
  }

  return {forSession};
}

module.exports={makeActions};

'use strict';
// Riscontro diagnostico sullo stesso insieme letto dal Calendario.
// Non costituisce una prova di copertura, un consenso o un diritto all'attivazione.
function conflict(c,proposals,refs,appointments,day){
 if(!c?.active||c.pt_partner_id||!c.package_types?.includes('PT 1:1')||c.package_types.includes('PT 1:2'))return;
 const open=proposals.filter(p=>['pending','confirmed'].includes(p.state)&&(p.client_ids.includes(c.id)||p.plan?.future?.people?.includes(c.id)));
 if(open.length!==1)return;
 const [p]=open,plan=p.plan,src=plan?.clients?.[0]?.source;
 if(!p.id||!Number.isInteger(p.version)||p.client_ids.length!==1||p.client_ids[0]!==c.id||p.retired?.length||plan?.serviceId!=='pt11'||plan.issue||
    plan.clients?.length!==1||plan.clients[0].id!==c.id||src?.cycleId!==''||src.start!==c.package_start||
    !/^\d{4}-\d{2}-\d{2}$/.test(src.start)||!Number.isFinite(Date.parse(src.start))||
    new Date(src.start).toISOString().slice(0,10)!==src.start)return;
 const links=refs.filter(x=>x.proposal_id===p.id&&!x.retired_at);
 if(links.length!==1||links[0].client_id!==c.id||links[0].source_key!=='|'+src.start)return;
 const parts=String(c.notes).split('[NEACEA-PACKAGE-LEDGER-V1]');
 if(parts.length!==2||parts[0].includes('[/NEACEA-PACKAGE-LEDGER-V1]')||parts[1].split('[/NEACEA-PACKAGE-LEDGER-V1]').length!==2)return;
 let record;
 try{record=JSON.parse(parts[1].split('[/NEACEA-PACKAGE-LEDGER-V1]')[0])}catch{return}
 const cycle=record?.cycles?.[0];
 if(record?.version!==1||!Array.isArray(record.cycles)||record.cycles.length!==1||
    cycle?.legacy!==true||cycle.id!==''||cycle.closedAt||cycle.startDate!==src.start)return;
 const rows=appointments.filter(x=>x.status==='prenotato'&&x.date>=day&&x.client_ids.includes(c.id));
 const held=rows.filter(x=>x.notes?.includes('[RINNOVO-PREVISTO '+p.id+']'));
 if(!Number.isInteger(plan.clients[0].sessions)||plan.clients[0].sessions<1||held.length!==plan.clients[0].sessions||new Set(held.map(x=>x.date)).size!==held.length||
    !held.every(x=>x.service_id==='pt11'&&x.client_ids.length===1&&x.operator_id&&x.duration_min===60&&/^([01]\d|2[0-3]):[0-5]\d/.test(x.start_time)))return;
 for(const r of held){
  const duplicate=rows.find(x=>x.id!==r.id&&x.date===r.date&&x.start_time===r.start_time&&x.service_id===r.service_id&&!x.notes?.includes('[RINNOVO-PREVISTO '));
  if(duplicate)return {id:p.id,date:r.date,time:r.start_time.slice(0,5)}
 }
}
module.exports={conflict};

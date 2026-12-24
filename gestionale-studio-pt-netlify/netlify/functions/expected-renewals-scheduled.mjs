import auth from './lib/calendar-audit-auth.js';
import renewals from './lib/expected-renewals.js';
export const config = { schedule: '*/10 * * * *' };
const checks = new Map([
 ['Il secondo profilo è inattivo, separato o su un ciclo diverso. Verifica il legame corrente.','partecipanti'],
 ['Il rinnovo del ciclo attuale ha un pacchetto o partecipanti diversi. Verifica il legame prima di procedere.','pacchetto'],
 ['Riferimento al ciclo mancante o discordante. Verifica il pacchetto di origine prima di rinnovare.','ciclo'],
 ['Serve un solo ciclo aperto. Verifica le chiusure.','ciclo']
]);
export async function inspect(run) {
 const {results}=await run();
 const reasons={};
 let failures=0, previews=0, review=0;
 for(const r of results){
   if(Array.isArray(r.preview)&&!r.error){previews++;continue}
   const reason=checks.get(r.error)||(typeof r.error==='string'&&r.error.startsWith('Quadro pacchetto → Orari abituali: ')?'orari_o_pacchetto':null);
   if(!reason){failures++;continue}
   review++;reasons[reason]=(reasons[reason]||0)+1;
 }
 const summary={previews,review,reasons,failures};
 if(review||failures)console.warn('Rinnovi da verificare',summary);
 if(failures)throw Error('Errore tecnico rinnovi: '+failures);
 return Response.json(summary,{status:review?207:200});
}
export default async () => inspect(()=>renewals.createService({db:auth.db}).run());

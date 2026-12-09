# Calendario Studio — Avvisi per le variazioni degli orari fissi

Il riepilogo mostra oggi e domani. Giorno e Settimana mostrano in arancione lo slot abituale interessato. I movimenti individuali restano visibili anche quando la seduta è stata chiusa come svolta. La riga è informativa e non entra nel calcolo di disponibilità, saturazione o residui.

L'operazione in sola lettura `fixed_schedule_variations` di `calendar-activity` confronta l'orario originale del registro, il piano settimanale del pacchetto e le prenotazioni correnti. Una prenotazione ripristinata nello slot sopprime l'avviso. La Direzione vede il quadro complessivo. Il PT vede le variazioni pertinenti all'agenda assegnata e non riceve i dettagli della nuova seduta se appartiene a un altro PT. Il registro e le note del pacchetto restano lato server.

Riferimento di produzione prima del rilascio: `a31f305d530f03b64b723a57abba34ee78b450e8`, deploy `6b16fff8098daf57a2efabb1`. Il candidato parte da quel commit e non comprende le modifiche già presenti nel checkout di lavoro. Nessuna migrazione o nuova pianificazione di invio è inclusa.

Le prove automatiche verificano lo slot originale di una seduta già svolta, il PT autorizzato, l'assenza di doppioni per una seduta condivisa, il ripristino dello slot e una nuova matrice settimanale. Il fixture browser verifica l'avviso nella griglia desktop e in ordine cronologico nella vista mobile, con le prenotazioni effettive separate.

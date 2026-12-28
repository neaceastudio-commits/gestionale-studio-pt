begin;
do $r$ declare t record;
begin
 if (select count(*) from i011.pre77)<>2 then raise exception 'Definizioni mancanti';end if;
 for t in select * from i011.pre77 loop
  if pg_get_functiondef(t.identita) is distinct from t.installata then raise exception 'Definizioni cambiate';end if;
  execute t.precedente;
  if pg_get_functiondef(t.identita) is distinct from t.precedente then raise exception 'Rientro incompleto';end if;
 end loop;
end $r$;
drop function public.neacea_revoca(text,uuid,int,text,jsonb);
drop function public.calendar_ritiro_in_transito(uuid,text,jsonb,jsonb);
drop function public.calendar_ritiro_convalidato(uuid,uuid,text,text,int);
drop function public.calendar_controllo77(uuid,text,int);
drop function i011.storico77(uuid,uuid,text);
-- Conservare registrazioni, ricevute e definizioni. La riapplicazione richiede revisione.
commit;

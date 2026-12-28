-- Restore the previous application first. Already activated cycles stay intact.
begin;
drop function public.calendar_renewal_keep_bookings(text,jsonb);
-- Replace only the membership predicates in the verified release. Retain all other checks.
do $scope$
declare item record; definition text; revised text; needle text; replacement text;
begin
 for item in select * from (values
  ('i011.storico77(uuid, uuid, text)','bd2a333685e930608d36445b2d8f94a722deb10f0b0de5dca0a63df070179361','z.client_id=persona and z.retired_at is null',' and not i011.prior_activated_renewal(z.proposal_id,n.id,z.client_id,z.source_key)'),
  ('public.calendar_controllo77(uuid, text, integer)','4c5a01736cf81d59fffc0db233ff5b62090f2544c7e2db7d0b4f0c159f12fc95','l.client_id=w.cid and l.retired_at is null',' and not i011.prior_activated_renewal(l.proposal_id,p.id,l.client_id,l.source_key)'),
  ('public.neacea_revoca(text, uuid, integer, text, jsonb)','b84bf734ca6fa9f75d47f420dc3d0dc7eff2afde9adb967a3d7f964e8d0ba8c1','where a.client_id=w.cid and a.retired_at is null',' and not i011.prior_activated_renewal(a.proposal_id,p.id,a.client_id,a.source_key)')
 ) as input(fn,digest,part,extra) loop
  definition:=pg_get_functiondef(item.fn::regprocedure);
  needle:=item.part||item.extra;
  replacement:=item.part;
  if cardinality(string_to_array(definition,needle))<>2 then raise exception 'Controllo inatteso in %',item.fn; end if;
  revised:=replace(definition,needle,replacement);
  if encode(sha256(convert_to(revised,'UTF8')),'hex') is distinct from item.digest
   then raise exception 'Revisione inattesa in %',item.fn; end if;
  execute revised;
  if pg_get_functiondef(item.fn::regprocedure) is distinct from revised then raise exception 'Verifica fallita per %',item.fn; end if;
 end loop;
end $scope$;
drop function i011.prior_activated_renewal(uuid,uuid,text,text);
commit;

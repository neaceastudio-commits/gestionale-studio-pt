-- Eseguire come singola migrazione transazionale. Nessuna modifica alle pratiche.
set local lock_timeout = '4s';
set local search_path = pg_catalog, public;
lock table public.calendar_expected_renewals, public.calendar_expected_renewal_clients,
  public.calendar_expected_renewal_appointments, i011.r27_watch in share row exclusive mode;
lock table i011.pre77, i011.revoca_eventi in access exclusive mode;
do $check$
declare r record;
begin
  for r in select * from (values
    ('calendar_pt_checks.choice_activation_guard(uuid)', 'a61419398be452ca6159a69095536fb642ad7178a02c380a1af5afbcbe0c0a49', true),
    ('calendar_pt_checks.choice_confirm(text, jsonb)', 'cf6ed0918357d02884521f3276861e2e6a855bc89ba4945010ac510a12fea02b', true),
    ('calendar_pt_checks.confirmed_choice(uuid, integer, jsonb, jsonb, jsonb)', '826aeb053b3353b0fe094417a6f4e10642b4bdd5d1696db7df8dbab09277df1e', true),
    ('calendar_pt_checks.recheck_edit(uuid, text, jsonb, boolean)', '0a8d963b59567016f1bcfe59b581462fa0b10a8346be0d50382521bf434bf399', true),
    ('calendar_pt_checks.same_patterns(jsonb, jsonb, jsonb)', 'ae8cb514c44d59364a7e6e3fcaafaef768149d8f735adb6ea5a9801a2c769015', true),
    ('calendar_pt_checks.validate_choice(jsonb, jsonb, jsonb)', 'a8c10498c7349a7c60403bd5043088c15680978fec9c2951a06eaea6de886122', true),
    ('i011.storico77(uuid, uuid, text)', 'bd2a333685e930608d36445b2d8f94a722deb10f0b0de5dca0a63df070179361', false),
    ('public.calendar_controllo77(uuid, text, integer)', '4c5a01736cf81d59fffc0db233ff5b62090f2544c7e2db7d0b4f0c159f12fc95', true),
    ('public.calendar_expected_client_guard()', '6dd1963c01e5ebd61eb2fb62f85a3fcbf0664bcdc52641bf4496e9f009800d01', true),
    ('public.calendar_expected_renewal(text, text, jsonb)', 'c9572749969872bb8092a974973630e4d1cfd6dcffbcb9fdccf74be29351a174', true),
    ('public.calendar_pt_pending_activate(text, text, jsonb)', '142d6275b0856e9760006a32b58b3f7b871aa50c29430668ea5b7ac53d20ea8c', true),
    ('public.calendar_pt_review_confirm(text, jsonb)', '0d72ed4df84602df38744fe7850801e29a292852b3426773419a506e4b8f9660', true),
    ('public.calendar_pt_schedule_confirm(text, jsonb)', 'ac04234ebec56bdb16847a79451cb734625a4577996ee58208bfeaae2e6ce0f4', true),
    ('public.calendar_ritiro_convalidato(uuid, uuid, text, text, integer)', 'e009dbfeb50cca6344060ebeffd9c6e657dd994194e9a86eb9a6d815b3d458a9', true),
    ('public.calendar_ritiro_in_transito(uuid, text, jsonb, jsonb)', '6a863f8a2a811d4f747f33178426bc0f83673b79ead96e93200e5e122ae2ad47', true),
    ('public.neacea_revoca(text, uuid, integer, text, jsonb)', 'b84bf734ca6fa9f75d47f420dc3d0dc7eff2afde9adb967a3d7f964e8d0ba8c1', true),
    ('rinnovi_v2.completa(text, uuid, integer, integer, jsonb, boolean)', '9f5130304ae94bbc35abe5098a1191c9e7112cbc928228d2e4bf3ec67ebe1122', false)
  ) as expected(fn, digest, backend) loop
    if encode(sha256(convert_to(pg_get_functiondef(r.fn::regprocedure),'UTF8')),'hex') is distinct from r.digest
      or pg_get_userbyid((select proowner from pg_proc where oid=r.fn::regprocedure)) <> current_user
      or has_function_privilege('anon',r.fn,'execute')
      or has_function_privilege('authenticated',r.fn,'execute')
      or has_function_privilege('service_role',r.fn,'execute') is distinct from r.backend
    then raise exception 'Definizione o permessi inattesi per %',r.fn; end if;
  end loop;
end $check$;

do $restore$
declare r record; src text; acl text;
begin
  if (select count(*) from i011.pre77) <> 6 then raise exception 'Archivio 80I incompleto'; end if;
  for r in select * from (values
    ('public.calendar_expected_client_guard()', '05af47ec15ad3ff4d6d45a8be141cc2033760a14cc7e82343fb257fd36168b9f'),
    ('public.calendar_expected_renewal(text, text, jsonb)', 'd8095a3331363f70c166200901dff936667108177f59eac6a4329fe1bc73bdd5'),
    ('public.calendar_pt_pending_activate(text, text, jsonb)', '35b8c2c56fe0d030a8cee9c5e89b469477633c88d83ab1229db4fe4ebc300309'),
    ('public.calendar_pt_review_confirm(text, jsonb)', '4cba82b7271eb9d86476b1fb66cb2c5b4bfa7863876449b5ce5f0a079407a833'),
    ('public.calendar_pt_schedule_confirm(text, jsonb)', 'e67dd4f046bdf9c2ffdc01b20e7535898fa0f853ee688fae5a6f59e3cda460b5'),
    ('rinnovi_v2.completa(text, uuid, integer, integer, jsonb, boolean)', 'dee42ed3ef594986a5568af4d87dc732b1f89cd4193cb25477ab126f2fa526c7')
  ) as expected(fn, digest) loop
    select precedente, permessi into strict src,acl from i011.pre77 where identita=r.fn;
    if encode(sha256(convert_to(src,'UTF8')),'hex') is distinct from r.digest then
      raise exception 'Definizione 80I alterata per %',r.fn;
    end if;
    execute src;
    if pg_get_functiondef(r.fn::regprocedure) is distinct from src
      or (select coalesce(proacl::text,'') from pg_proc where oid=r.fn::regprocedure) is distinct from acl
    then raise exception 'Ripristino 80I incompleto per %',r.fn; end if;
  end loop;
end $restore$;

drop function
  calendar_pt_checks.choice_activation_guard(uuid),
  calendar_pt_checks.choice_confirm(text, jsonb),
  calendar_pt_checks.confirmed_choice(uuid, integer, jsonb, jsonb, jsonb),
  calendar_pt_checks.recheck_edit(uuid, text, jsonb, boolean),
  calendar_pt_checks.same_patterns(jsonb, jsonb, jsonb),
  calendar_pt_checks.validate_choice(jsonb, jsonb, jsonb),
  i011.storico77(uuid, uuid, text),
  public.calendar_controllo77(uuid, text, integer),
  public.calendar_ritiro_convalidato(uuid, uuid, text, text, integer),
  public.calendar_ritiro_in_transito(uuid, text, jsonb, jsonb),
  public.neacea_revoca(text, uuid, integer, text, jsonb)
restrict;

-- Solo il proprietario può consultare le decisioni e le definizioni precedenti.
create schema i011_archivio_80i;
revoke all on schema i011_archivio_80i from public, anon, authenticated, service_role;
alter table i011.pre77 set schema i011_archivio_80i;
alter table i011.revoca_eventi set schema i011_archivio_80i;
notify pgrst, 'reload schema';

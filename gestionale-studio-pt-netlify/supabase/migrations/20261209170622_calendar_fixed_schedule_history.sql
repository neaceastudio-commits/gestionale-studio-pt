create function calendar_private.fixed_schedule_history(
  p_actor_id text, p_actor_role text, p_first_day date, p_last_day date
)
returns table(change_id bigint, entity_id text, action text, before_data jsonb)
language sql stable security definer set search_path = ''
as $$
  select a.id, a.entity_id, a.action, jsonb_build_object(
    'date', a.before_data->>'date',
    'start_time', a.before_data->>'start_time',
    'status', a.before_data->>'status',
    'operator_id', a.before_data->>'operator_id',
    'service_id', a.before_data->>'service_id',
    'client_ids', a.before_data->'client_ids'
  )
  from public.calendar_audit_log a
  where current_setting('role', true) = 'service_role'
    and p_last_day - p_first_day between 0 and 6
    and exists (
      select 1
      from public.operator_effective_roles o
      cross join lateral jsonb_array_elements_text(
        coalesce(to_jsonb(o)->'system_roles', '[]') || coalesce(to_jsonb(o)->'legacy_roles', '[]')
      ) as r(role_name)
      where o.operator_id = p_actor_id and o.active
        and ((p_actor_role = 'owner' and lower(r.role_name) in (
          'owner', 'admin', 'administrator', 'amministratore', 'titolare', 'super_admin', 'direzione'
        )) or (p_actor_role = 'pt' and lower(r.role_name) in ('pt', 'personal_trainer', 'personal trainer')))
    )
    and a.entity_type = 'appointments'
    and a.action in ('appointment_moved', 'appointment_cancelled', 'appointment_deleted')
    and a.before_data->>'service_id' in ('pt11', 'pt12')
    and a.before_data->>'date' between to_char(p_first_day, 'YYYY-MM-DD') and to_char(p_last_day, 'YYYY-MM-DD')
    and (p_actor_role = 'owner' or a.before_data->>'operator_id' = p_actor_id)
  order by a.id desc;
$$;

revoke all on function calendar_private.fixed_schedule_history(text, text, date, date)
  from public, anon, authenticated;
grant execute on function calendar_private.fixed_schedule_history(text, text, date, date)
  to service_role;

-- The Data API sees only this invoker wrapper. Direct access to the register
-- remains subject to its existing grants and the private implementation filters the result.
create function public.calendar_fixed_schedule_history(
  p_actor_id text, p_actor_role text, p_first_day date, p_last_day date
)
returns table(change_id bigint, entity_id text, action text, before_data jsonb)
language sql stable security invoker set search_path = ''
as $$
  select * from calendar_private.fixed_schedule_history(p_actor_id, p_actor_role, p_first_day, p_last_day);
$$;

revoke all on function public.calendar_fixed_schedule_history(text, text, date, date)
  from public, anon, authenticated;
grant execute on function public.calendar_fixed_schedule_history(text, text, date, date)
  to service_role;

-- Grant selected clients access to selected projects in one workspace transaction.
create function public.assign_workspace_clients(p_workspace uuid, p_client_ids uuid[], p_project_ids uuid[]) returns void
language plpgsql security invoker set search_path = public as $$
declare v_project uuid;
begin
  if not app.can(p_workspace, 'project.access_all') then
    raise exception 'You cannot manage clients in this workspace' using errcode = '42501';
  end if;
  if coalesce(cardinality(p_client_ids), 0) = 0 or coalesce(cardinality(p_project_ids), 0) = 0 then
    raise exception 'Choose at least one client and one project' using errcode = '23514';
  end if;
  if exists (
    select 1 from unnest(p_project_ids) as selected(id)
    where not exists (select 1 from projects p where p.id = selected.id and p.workspace_id = p_workspace)
  ) then
    raise exception 'Choose projects from this workspace' using errcode = '23514';
  end if;

  for v_project in select distinct id from unnest(p_project_ids) as selected(id) order by id loop
    perform public.update_project_clients(v_project, p_client_ids, '{}');
  end loop;
end $$;

revoke all on function public.assign_workspace_clients(uuid, uuid[], uuid[]) from public, anon;
grant execute on function public.assign_workspace_clients(uuid, uuid[], uuid[]) to authenticated;

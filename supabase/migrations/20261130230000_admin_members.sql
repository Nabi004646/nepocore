alter table public.nepocore_profiles drop constraint nepocore_profiles_status_check;
alter table public.nepocore_profiles add constraint nepocore_profiles_status_check
  check (status in ('active', 'suspended', 'archived'));

create function public.nepocore_admin_edit_profile(
  p_actor uuid, p_user uuid, p_name text, p_country text, p_status text
) returns void language plpgsql set search_path='' as $$
begin
  if not exists (
    select 1 from public.nepocore_user_roles r
    join public.nepocore_profiles u using(user_id)
    where r.user_id=p_actor and r.role='admin' and u.status='active'
  ) then raise exception 'Admin required'; end if;

  update public.nepocore_profiles u
    set display_name=p_name, country=p_country, status=p_status
    where u.user_id=p_user
      and (u.status=p_status or not exists (
        select 1 from public.nepocore_user_roles where user_id=p_user
      ));
  if not found then raise exception 'Account unavailable or protected'; end if;

  insert into public.nepocore_admin_audit_logs(actor,action,target,metadata)
    values(p_actor,'edit_member_profile',p_user::text,jsonb_build_object('status',p_status));
end $$;
revoke execute on function public.nepocore_admin_edit_profile(uuid,uuid,text,text,text) from public,anon,authenticated;
grant execute on function public.nepocore_admin_edit_profile(uuid,uuid,text,text,text) to service_role;

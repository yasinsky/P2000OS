-- Project URLs are deployment-specific and must not be hardcoded in a
-- reusable migration. This service-role-only helper validates and stores the
-- URL in Vault under the name consumed by dispatch_ei_processing_job().

create function public.configure_ei_processor_project_url(new_project_url text)
returns void
language plpgsql
security definer
set search_path = public, vault
as $$
begin
  if new_project_url is null
    or new_project_url !~ '^https://[a-z0-9.-]+(?::[0-9]+)?$'
    or length(new_project_url) > 300 then
    raise exception using errcode = '22023', message = 'EI_PROCESSOR_PROJECT_URL_INVALID';
  end if;

  if not exists (select 1 from vault.secrets where name = 'project_url') then
    perform vault.create_secret(
      rtrim(new_project_url, '/'),
      'project_url',
      'Supabase project base URL used by server-side pg_net dispatch.'
    );
  end if;
end;
$$;

revoke all on function public.configure_ei_processor_project_url(text) from public, anon, authenticated;
grant execute on function public.configure_ei_processor_project_url(text) to service_role;

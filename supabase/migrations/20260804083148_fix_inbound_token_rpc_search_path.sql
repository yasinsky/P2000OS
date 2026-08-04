-- Supabase installs pgcrypto into the "extensions" schema, but the previous
-- function pinned search_path to "public" only, so gen_random_bytes/digest
-- could not be resolved. Recreate with schema-qualified calls so it works
-- regardless of search_path.

create or replace function public.create_ei_inbound_token()
returns table (id uuid, token text, token_hint text)
language plpgsql
security definer set search_path = public, extensions
as $$
declare
  new_token text := encode(extensions.gen_random_bytes(24), 'hex');
  new_hint text := right(new_token, 4);
  new_id uuid;
begin
  update ei_inbound_tokens
    set status = 'rotated', rotated_at = now()
    where user_id = auth.uid() and status = 'active';

  insert into ei_inbound_tokens (user_id, token_hash, token_hint, status)
    values (auth.uid(), encode(extensions.digest(new_token, 'sha256'), 'hex'), new_hint, 'active')
    returning ei_inbound_tokens.id into new_id;

  return query select new_id, new_token, new_hint;
end;
$$;

-- One-time Cloudflare Access -> Supabase owner enrollment.
--
-- Prepared for the verified Access identity and reviewed auth.users.id below.
-- This file has not been run. The retained all-zero sentinel makes an unset
-- target fail before any write; enrollment never infers ownership from email.

begin;

lock table private.cloudflare_access_supabase_identities
  in share row exclusive mode;

do $enrollment$
declare
  target_issuer constant text :=
    'https://crimson-voice-3d63.cloudflareaccess.com';
  target_subject constant text :=
    'c809381e-ee09-5b3b-b69d-596d81b322c1';
  target_supabase_user_id constant uuid :=
    'fe381983-9aaf-409e-ac46-a8cdfe9772d8';
  unset_supabase_user_id constant uuid :=
    '00000000-0000-0000-0000-000000000000';
  existing_owner_id uuid;
  existing_issuer text;
  existing_subject text;
begin
  if target_supabase_user_id = unset_supabase_user_id then
    raise exception using
      errcode = '22023',
      message = 'Replace target_supabase_user_id with the reviewed existing auth.users UUID';
  end if;

  perform 1
  from auth.users
  where id = target_supabase_user_id;

  if not found then
    raise exception using
      errcode = '23503',
      message = format(
        'Supabase Auth user %s does not exist',
        target_supabase_user_id
      );
  end if;

  select mapping.supabase_user_id
  into existing_owner_id
  from private.cloudflare_access_supabase_identities as mapping
  where mapping.access_issuer = target_issuer
    and mapping.access_subject = target_subject;

  if found then
    if existing_owner_id = target_supabase_user_id then
      raise notice 'The exact Access identity is already enrolled to the reviewed owner';
      return;
    end if;

    raise exception using
      errcode = '23505',
      message = format(
        'The Access identity is already enrolled to a different owner (%s)',
        existing_owner_id
      );
  end if;

  select mapping.access_issuer, mapping.access_subject
  into existing_issuer, existing_subject
  from private.cloudflare_access_supabase_identities as mapping
  where mapping.supabase_user_id = target_supabase_user_id;

  if found then
    raise exception using
      errcode = '23505',
      message = format(
        'The Supabase owner is already enrolled to a different Access identity (%s, %s)',
        existing_issuer,
        existing_subject
      );
  end if;

  insert into private.cloudflare_access_supabase_identities (
    access_issuer,
    access_subject,
    supabase_user_id
  )
  values (
    target_issuer,
    target_subject,
    target_supabase_user_id
  );
end
$enrollment$;

commit;

-- Repeatable verification query. One returned row is the expected result.
-- The Supabase email is displayed for human review only; it is not used to
-- select, create, merge, or authorize the mapping.
select
  true as enrollment_verified,
  mapping.access_issuer as issuer,
  mapping.access_subject as subject,
  mapping.supabase_user_id,
  owner.email as supabase_email,
  mapping.created_at
from private.cloudflare_access_supabase_identities as mapping
inner join auth.users as owner
  on owner.id = mapping.supabase_user_id
where mapping.access_issuer =
    'https://crimson-voice-3d63.cloudflareaccess.com'
  and mapping.access_subject =
    'c809381e-ee09-5b3b-b69d-596d81b322c1';

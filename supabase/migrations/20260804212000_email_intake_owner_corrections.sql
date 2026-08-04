-- Apply one user correction atomically while preserving the immutable source,
-- parser candidates, and correction history. Ownership is always derived from
-- auth.uid(); callers cannot correct another tenant's email.
create or replace function public.apply_ei_email_correction(
  target_email_id uuid,
  target_field_name text,
  target_value text,
  target_normalized_value text default null,
  target_reason text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  owner_id uuid;
  old_value text;
  parser_field text;
begin
  if target_field_name not in ('subject', 'original_sender_email', 'sent_at') then
    raise exception using errcode = '22023', message = 'EI_CORRECTION_FIELD_INVALID';
  end if;

  select user_id,
    case target_field_name
      when 'subject' then subject_raw
      when 'original_sender_email' then original_sender_email_raw
      else sent_at::text
    end
    into owner_id, old_value
    from public.ei_emails
    where id = target_email_id
      and user_id = auth.uid()
    for update;

  if owner_id is null then
    return null;
  end if;

  parser_field := case target_field_name
    when 'subject' then 'original_subject'
    when 'original_sender_email' then 'original_sender'
    else 'original_sent_at'
  end;

  update public.ei_field_candidates
    set is_selected = false
    where email_id = target_email_id
      and field_name in (target_field_name, parser_field);

  insert into public.ei_corrections (
    email_id, user_id, field_name, old_value_json, new_value_json, reason
  ) values (
    target_email_id, owner_id, target_field_name,
    coalesce(to_jsonb(old_value), 'null'::jsonb), to_jsonb(target_value), nullif(btrim(target_reason), '')
  );

  insert into public.ei_field_candidates (
    email_id, field_name, candidate_value_json, confidence, source, is_selected
  ) values (
    target_email_id, target_field_name, to_jsonb(target_value), 1, 'manual', true
  );

  if target_field_name = 'subject' then
    update public.ei_emails
      set subject_raw = target_value,
          subject_normalized = coalesce(target_normalized_value, lower(btrim(target_value))),
          updated_at = now()
      where id = target_email_id;
  elsif target_field_name = 'original_sender_email' then
    update public.ei_emails
      set original_sender_email_raw = target_value,
          original_sender_email_normalized = coalesce(target_normalized_value, lower(btrim(target_value))),
          updated_at = now()
      where id = target_email_id;
  else
    update public.ei_emails
      set sent_at = target_value::timestamptz,
          updated_at = now()
      where id = target_email_id;
  end if;

  return target_email_id;
end;
$$;

revoke all on function public.apply_ei_email_correction(uuid, text, text, text, text)
  from public, anon;
grant execute on function public.apply_ei_email_correction(uuid, text, text, text, text)
  to authenticated;

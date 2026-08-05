-- Close the tenant-consistency and privilege gaps in the initial review-
-- intelligence migration. A row may only point at an email owned by the same
-- user, even when a caller talks to PostgREST directly instead of using the
-- application routes.

alter table public.ei_email_chat_messages
  add column suggested_quoted_text text,
  add constraint ei_email_chat_suggestion_pair_check check (
    (suggested_comment_text is null and suggested_quoted_text is null)
    or (suggested_comment_text is not null and suggested_quoted_text is not null)
  );

create function public.enforce_ei_review_intelligence_tenant()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  email_owner uuid;
begin
  select user_id into email_owner
    from public.ei_emails
    where id = new.email_id;

  if email_owner is null or email_owner <> new.user_id then
    raise exception using
      errcode = '23514',
      message = 'EI_REVIEW_INTELLIGENCE_TENANT_MISMATCH';
  end if;

  return new;
end;
$$;

create trigger enforce_ei_body_comment_tenant_before_write
  before insert or update of email_id, user_id
  on public.ei_email_body_comments
  for each row execute function public.enforce_ei_review_intelligence_tenant();

create trigger enforce_ei_email_analysis_tenant_before_write
  before insert or update of email_id, user_id
  on public.ei_email_analyses
  for each row execute function public.enforce_ei_review_intelligence_tenant();

create trigger enforce_ei_email_chat_tenant_before_write
  before insert or update of email_id, user_id
  on public.ei_email_chat_messages
  for each row execute function public.enforce_ei_review_intelligence_tenant();

create trigger enforce_ei_annotation_supplement_tenant_before_write
  before insert or update of email_id, user_id
  on public.ei_annotations
  for each row
  when (new.source = 'user_supplement')
  execute function public.enforce_ei_review_intelligence_tenant();

revoke all on function public.enforce_ei_review_intelligence_tenant()
  from public, anon, authenticated;

drop policy "email_body_comments_select_own" on public.ei_email_body_comments;
drop policy "email_body_comments_insert_own" on public.ei_email_body_comments;
drop policy "email_body_comments_update_own" on public.ei_email_body_comments;

create policy "email_body_comments_select_own" on public.ei_email_body_comments
  for select using (
    auth.uid() = user_id
    and exists (
      select 1 from public.ei_emails
      where ei_emails.id = ei_email_body_comments.email_id
        and ei_emails.user_id = auth.uid()
    )
  );
create policy "email_body_comments_insert_own" on public.ei_email_body_comments
  for insert with check (
    auth.uid() = user_id
    and exists (
      select 1 from public.ei_emails
      where ei_emails.id = ei_email_body_comments.email_id
        and ei_emails.user_id = auth.uid()
    )
  );
create policy "email_body_comments_update_own" on public.ei_email_body_comments
  for update using (
    auth.uid() = user_id
    and exists (
      select 1 from public.ei_emails
      where ei_emails.id = ei_email_body_comments.email_id
        and ei_emails.user_id = auth.uid()
    )
  ) with check (auth.uid() = user_id);

drop policy "email_analyses_select_own" on public.ei_email_analyses;
drop policy "email_analyses_insert_own" on public.ei_email_analyses;

create policy "email_analyses_select_own" on public.ei_email_analyses
  for select using (
    auth.uid() = user_id
    and exists (
      select 1 from public.ei_emails
      where ei_emails.id = ei_email_analyses.email_id
        and ei_emails.user_id = auth.uid()
    )
  );
create policy "email_analyses_insert_own" on public.ei_email_analyses
  for insert with check (
    auth.uid() = user_id
    and exists (
      select 1 from public.ei_emails
      where ei_emails.id = ei_email_analyses.email_id
        and ei_emails.user_id = auth.uid()
    )
  );

drop policy "email_chat_messages_select_own" on public.ei_email_chat_messages;
drop policy "email_chat_messages_insert_own" on public.ei_email_chat_messages;

create policy "email_chat_messages_select_own" on public.ei_email_chat_messages
  for select using (
    auth.uid() = user_id
    and exists (
      select 1 from public.ei_emails
      where ei_emails.id = ei_email_chat_messages.email_id
        and ei_emails.user_id = auth.uid()
    )
  );
create policy "email_chat_messages_insert_own" on public.ei_email_chat_messages
  for insert with check (
    auth.uid() = user_id
    and exists (
      select 1 from public.ei_emails
      where ei_emails.id = ei_email_chat_messages.email_id
        and ei_emails.user_id = auth.uid()
    )
  );

drop policy "annotations_insert_own_supplement" on public.ei_annotations;
create policy "annotations_insert_own_supplement" on public.ei_annotations
  for insert with check (
    auth.uid() = user_id
    and source = 'user_supplement'
    and exists (
      select 1 from public.ei_emails
      where ei_emails.id = ei_annotations.email_id
        and ei_emails.user_id = auth.uid()
    )
  );

-- Supabase projects normally provide these grants through default privileges,
-- but make this migration self-contained and auditable.
revoke all on table public.ei_email_body_comments from public, anon;
revoke all on table public.ei_email_analyses from public, anon;
revoke all on table public.ei_email_chat_messages from public, anon;
grant select, insert, update on table public.ei_email_body_comments to authenticated;
grant select, insert on table public.ei_email_analyses to authenticated;
grant select, insert on table public.ei_email_chat_messages to authenticated;
grant all on table public.ei_email_body_comments to service_role;
grant all on table public.ei_email_analyses to service_role;
grant all on table public.ei_email_chat_messages to service_role;

-- Note supplements use the same tenant relationship and need an explicit
-- authenticated insert grant in projects without permissive defaults.
grant insert on table public.ei_annotations to authenticated;

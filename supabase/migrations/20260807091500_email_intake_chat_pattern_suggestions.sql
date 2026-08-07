-- Email Intake: let the "Ask about this email" chat suggest a remembered
-- sender pattern (e.g. "this sender is not really from CtrlPrint"), following
-- the existing suggested-comment human-in-the-loop pattern - the chat only
-- ever suggests; saving it as a real ei_sender_patterns row stays an explicit
-- user click through the sender-patterns route.

alter table public.ei_email_chat_messages
  add column suggested_pattern_type text check (
    suggested_pattern_type is null
    or suggested_pattern_type in ('not_company', 'company_override', 'instruction')
  ),
  add column suggested_pattern_instruction text check (
    suggested_pattern_instruction is null or length(suggested_pattern_instruction) between 1 and 2000
  ),
  add constraint ei_email_chat_pattern_suggestion_pair_check check (
    (suggested_pattern_type is null and suggested_pattern_instruction is null)
    or (suggested_pattern_type is not null and suggested_pattern_instruction is not null)
  );

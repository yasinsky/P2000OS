-- Competitive-intelligence projection for versioned email analyses. The raw
-- MIME remains in private Storage; these append-only rows are derived evidence
-- that can be rebuilt from ei_email_analyses.output.

create extension if not exists vector with schema extensions;

create table public.ei_ci_evidence_objects (
  id uuid primary key default gen_random_uuid(),
  analysis_id uuid not null references public.ei_email_analyses (id) on delete cascade,
  email_id uuid not null references public.ei_emails (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  evidence_type text not null,
  normalized_title text not null,
  description text not null,
  supporting_quote text not null,
  confidence real not null check (confidence between 0 and 1),
  semantic_tags text[] not null default '{}',
  source_paragraph text not null,
  extracted_entities text[] not null default '{}',
  claim_nature text not null check (claim_nature in ('explicit', 'inferred')),
  created_at timestamptz not null default now(),
  unique (analysis_id, evidence_type, normalized_title, supporting_quote)
);

create table public.ei_ci_graph_nodes (
  id uuid primary key default gen_random_uuid(),
  analysis_id uuid not null references public.ei_email_analyses (id) on delete cascade,
  email_id uuid not null references public.ei_emails (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  node_key text not null,
  node_type text not null check (node_type in ('company', 'campaign', 'product', 'partner', 'theme', 'persona', 'industry', 'pain_point', 'feature', 'market_belief')),
  label text not null,
  confidence real not null check (confidence between 0 and 1),
  created_at timestamptz not null default now(),
  unique (analysis_id, node_key)
);

create table public.ei_ci_graph_edges (
  id uuid primary key default gen_random_uuid(),
  analysis_id uuid not null references public.ei_email_analyses (id) on delete cascade,
  email_id uuid not null references public.ei_emails (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  source_node_id uuid not null references public.ei_ci_graph_nodes (id) on delete cascade,
  target_node_id uuid not null references public.ei_ci_graph_nodes (id) on delete cascade,
  relationship text not null,
  confidence real not null check (confidence between 0 and 1),
  evidence_quote text,
  created_at timestamptz not null default now(),
  unique (analysis_id, source_node_id, target_node_id, relationship)
);

create table public.ei_ci_semantic_segments (
  id uuid primary key default gen_random_uuid(),
  analysis_id uuid not null references public.ei_email_analyses (id) on delete cascade,
  email_id uuid not null references public.ei_emails (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  section text not null check (section in ('entire_email', 'executive_summary', 'positioning', 'pain_points', 'themes', 'campaign', 'products', 'partnerships', 'market_beliefs', 'feature_signals')),
  content text not null,
  content_hash text not null check (content_hash ~ '^[0-9a-f]{64}$'),
  embedding extensions.vector(1536),
  embedding_status text not null check (embedding_status in ('completed', 'unresolved')),
  embedding_model text,
  unresolved_reason text,
  created_at timestamptz not null default now(),
  unique (analysis_id, section, content_hash),
  check ((embedding_status = 'completed' and embedding is not null and embedding_model is not null and unresolved_reason is null)
    or (embedding_status = 'unresolved' and embedding is null and unresolved_reason is not null))
);

create index ei_ci_evidence_email_type_idx on public.ei_ci_evidence_objects (email_id, evidence_type, created_at desc);
create index ei_ci_evidence_tags_idx on public.ei_ci_evidence_objects using gin (semantic_tags);
create index ei_ci_graph_nodes_label_idx on public.ei_ci_graph_nodes (user_id, node_type, lower(label));
create index ei_ci_graph_edges_source_idx on public.ei_ci_graph_edges (source_node_id, relationship);
create index ei_ci_semantic_email_section_idx on public.ei_ci_semantic_segments (email_id, section, created_at desc);
create index ei_ci_semantic_content_fts_idx on public.ei_ci_semantic_segments using gin (to_tsvector('english', content));

create function public.enforce_ei_ci_artifact_tenant()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  analysis_owner uuid;
  analysis_email uuid;
begin
  select user_id, email_id into analysis_owner, analysis_email
    from public.ei_email_analyses where id = new.analysis_id;
  if analysis_owner is null or analysis_owner <> new.user_id or analysis_email <> new.email_id then
    raise exception using errcode = '42501', message = 'EI_CI_ARTIFACT_TENANT_MISMATCH';
  end if;
  return new;
end;
$$;

create trigger enforce_ei_ci_evidence_tenant before insert on public.ei_ci_evidence_objects
  for each row execute function public.enforce_ei_ci_artifact_tenant();
create trigger enforce_ei_ci_node_tenant before insert on public.ei_ci_graph_nodes
  for each row execute function public.enforce_ei_ci_artifact_tenant();
create trigger enforce_ei_ci_edge_tenant before insert on public.ei_ci_graph_edges
  for each row execute function public.enforce_ei_ci_artifact_tenant();
create trigger enforce_ei_ci_segment_tenant before insert on public.ei_ci_semantic_segments
  for each row execute function public.enforce_ei_ci_artifact_tenant();

alter table public.ei_ci_evidence_objects enable row level security;
alter table public.ei_ci_graph_nodes enable row level security;
alter table public.ei_ci_graph_edges enable row level security;
alter table public.ei_ci_semantic_segments enable row level security;

create policy "ei_ci_evidence_select_own" on public.ei_ci_evidence_objects for select using (auth.uid() = user_id);
create policy "ei_ci_evidence_insert_own" on public.ei_ci_evidence_objects for insert with check (auth.uid() = user_id);
create policy "ei_ci_nodes_select_own" on public.ei_ci_graph_nodes for select using (auth.uid() = user_id);
create policy "ei_ci_nodes_insert_own" on public.ei_ci_graph_nodes for insert with check (auth.uid() = user_id);
create policy "ei_ci_edges_select_own" on public.ei_ci_graph_edges for select using (auth.uid() = user_id);
create policy "ei_ci_edges_insert_own" on public.ei_ci_graph_edges for insert with check (auth.uid() = user_id);
create policy "ei_ci_segments_select_own" on public.ei_ci_semantic_segments for select using (auth.uid() = user_id);
create policy "ei_ci_segments_insert_own" on public.ei_ci_semantic_segments for insert with check (auth.uid() = user_id);

revoke all on public.ei_ci_evidence_objects, public.ei_ci_graph_nodes, public.ei_ci_graph_edges, public.ei_ci_semantic_segments from public, anon;
grant select, insert on public.ei_ci_evidence_objects, public.ei_ci_graph_nodes, public.ei_ci_graph_edges, public.ei_ci_semantic_segments to authenticated;
grant all on public.ei_ci_evidence_objects, public.ei_ci_graph_nodes, public.ei_ci_graph_edges, public.ei_ci_semantic_segments to service_role;
revoke all on function public.enforce_ei_ci_artifact_tenant() from public, anon, authenticated;

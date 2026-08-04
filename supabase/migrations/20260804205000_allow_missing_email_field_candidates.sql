-- Parser candidates are retained for every supported field so review surfaces
-- can distinguish an absent value from a field the parser did not evaluate.
-- PostgreSQL JSON null cannot be represented through PostgREST without being
-- coerced to SQL NULL, so optional parser values must allow SQL NULL.
alter table public.ei_field_candidates
  alter column candidate_value_json drop not null;

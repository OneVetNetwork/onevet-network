begin;

alter table public.needs_assessments
  add column submission_key uuid,
  add column preferred_state_code text check (preferred_state_code ~ '^[A-Z]{2}$'),
  add column preferred_city text check (preferred_city is null or (preferred_state_code is not null and char_length(preferred_city) between 1 and 80)),
  add column local_only boolean not null default false,
  add column nonprofit_only boolean not null default false,
  add constraint needs_assessments_submission_key unique (user_id, submission_key);

create table public.assessment_drafts (
  user_id uuid primary key references public.user_profiles(id) on delete cascade,
  draft_key uuid not null,
  revision bigint not null default 1 check (revision > 0),
  category_ids bigint[] not null check (cardinality(category_ids) <= 100),
  preferred_state_code text check (preferred_state_code ~ '^[A-Z]{2}$'),
  preferred_city text check (preferred_city is null or (preferred_state_code is not null and char_length(preferred_city) between 1 and 80)),
  local_only boolean not null,
  nonprofit_only boolean not null,
  step smallint not null check (step between 1 and 3)
);

alter table public.assessment_drafts enable row level security;
revoke all on public.assessment_drafts, public.needs_assessments, public.assessment_needs from public, anon, authenticated;
grant select on public.assessment_drafts, public.needs_assessments, public.assessment_needs to authenticated;

create policy "Users can read their own assessment draft" on public.assessment_drafts
  for select to authenticated
  using (user_id = (select auth.uid()) and (select onevet_private.has_active_verified_session()));

create policy "Users can read their own assessments" on public.needs_assessments
  for select to authenticated
  using (user_id = (select auth.uid()) and (select onevet_private.has_active_verified_session()));

create policy "Users can read needs for their own assessments" on public.assessment_needs
  for select to authenticated using (exists (
    select 1 from public.needs_assessments as assessment
    where assessment.id = assessment_needs.assessment_id and assessment.user_id = (select auth.uid())
  ));

-- A missing answers object submits the saved draft. Both actions lock by verified user.
create function onevet_private.write_assessment(p_draft_key uuid, p_answers jsonb, p_expected_revision bigint)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  draft public.assessment_drafts;
  receipt public.needs_assessments;
begin
  if actor is null then
    raise insufficient_privilege using message = 'A current sign-in session is required.';
  end if;
  if p_draft_key is null then
    raise invalid_parameter_value using message = 'An assessment draft ID is required.';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(actor::text, 0));
  if not onevet_private.has_active_verified_session() then
    raise insufficient_privilege using message = 'A current sign-in session is required.';
  end if;

  select * into receipt from public.needs_assessments where user_id = actor and submission_key = p_draft_key;
  if found then
    if p_answers is not null then
      raise unique_violation using message = 'This assessment has already been submitted.';
    end if;
    return jsonb_build_object('id', receipt.id, 'created_at', receipt.created_at);
  end if;

  if p_answers is not null then
    if jsonb_typeof(p_answers) <> 'object' or jsonb_typeof(p_answers->'category_ids') is distinct from 'array' then
      raise invalid_parameter_value using message = 'Choose categories from the current needs list.';
    end if;
    if jsonb_array_length(p_answers->'category_ids') > 100 then
      raise invalid_parameter_value using message = 'Select at most 100 categories.';
    end if;
    draft.preferred_state_code := p_answers->>'preferred_state_code';
    draft.preferred_city := p_answers->>'preferred_city';
    if draft.preferred_city is not null and not exists (
      select 1 from public.program_service_areas as area
      join public.programs as program on program.id = area.program_id and program.status = 'published'
      where area.area_type = 'local' and area.state_code = draft.preferred_state_code
        and lower(btrim(area.city)) = lower(draft.preferred_city)
    ) then
      raise invalid_parameter_value using message = 'Choose a city listed for the selected state.';
    end if;

    select coalesce(array_agg(distinct item::bigint), '{}'::bigint[]) into draft.category_ids
    from jsonb_array_elements_text(p_answers->'category_ids') as answers(item);
    if exists (
      select 1 from unnest(draft.category_ids) as selected(id)
      where not exists (select 1 from public.service_categories where id = selected.id)
    ) then
      raise invalid_parameter_value using message = 'Choose categories from the current needs list.';
    end if;

    insert into public.assessment_drafts as current_draft
      (user_id, draft_key, category_ids, preferred_state_code, preferred_city, local_only, nonprofit_only, step)
    values (actor, p_draft_key, draft.category_ids, draft.preferred_state_code, draft.preferred_city,
      (p_answers->>'local_only')::boolean, (p_answers->>'nonprofit_only')::boolean, (p_answers->>'step')::smallint)
    on conflict (user_id) do update set
      category_ids = excluded.category_ids, preferred_state_code = excluded.preferred_state_code,
      preferred_city = excluded.preferred_city, local_only = excluded.local_only,
      nonprofit_only = excluded.nonprofit_only, step = excluded.step, revision = current_draft.revision + 1
    where current_draft.draft_key = excluded.draft_key
    returning revision into draft.revision;
    if not found then
      raise unique_violation using message = 'This account has another assessment draft.';
    end if;
    return jsonb_build_object('draft_key', p_draft_key, 'revision', draft.revision);
  end if;

  select * into draft from public.assessment_drafts
  where user_id = actor and draft_key = p_draft_key for update;
  if not found then
    raise no_data_found using message = 'The assessment draft is unavailable.';
  end if;
  if draft.revision is distinct from p_expected_revision then
    raise unique_violation using message = 'The assessment draft has changed since review.';
  end if;
  if draft.step <> 3 or cardinality(draft.category_ids) = 0 or (draft.local_only and draft.preferred_state_code is null) then
    raise invalid_parameter_value using message = 'Review your needs and enter a state for local programs before submitting.';
  end if;

  insert into public.needs_assessments (user_id, submission_key, preferred_state_code, preferred_city, local_only, nonprofit_only)
  values (actor, p_draft_key, draft.preferred_state_code, draft.preferred_city, draft.local_only, draft.nonprofit_only)
  returning * into receipt;
  insert into public.assessment_needs (assessment_id, category_id)
    select receipt.id, unnest(draft.category_ids);
  delete from public.assessment_drafts where user_id = actor;
  return jsonb_build_object('id', receipt.id, 'created_at', receipt.created_at);
end;
$$;

create function public.write_assessment(p_draft_key uuid, p_answers jsonb default null, p_expected_revision bigint default null)
returns jsonb
language sql
security invoker
set search_path = ''
as $$
  select onevet_private.write_assessment(p_draft_key, p_answers, p_expected_revision);
$$;

revoke all on function public.write_assessment(uuid, jsonb, bigint), onevet_private.write_assessment(uuid, jsonb, bigint) from public, anon, authenticated, service_role;
grant execute on function public.write_assessment(uuid, jsonb, bigint), onevet_private.write_assessment(uuid, jsonb, bigint) to authenticated;

commit;

begin;

alter table public.needs_assessments add column recommendations_generated_at timestamptz;

update public.needs_assessments as assessment
set recommendations_generated_at = previous.generated_at
from (
  select assessment_id, max(created_at) as generated_at
  from public.recommendations group by assessment_id
) as previous
where assessment.id = previous.assessment_id;

grant select on public.assessment_shares, public.recommendations, public.saved_programs, public.referrals to authenticated;
revoke all on sequence public.recommendations_id_seq from public, anon, authenticated;

create policy "Recipients can read their active assessment shares" on public.assessment_shares
  for select to authenticated
  using (recipient_user_id = (select auth.uid()) and revoked_at is null and shared_at <= now()
    and (select onevet_private.has_active_verified_session()));

create policy "Recipients can read assessments shared with them" on public.needs_assessments
  for select to authenticated using (exists (
    select 1 from public.assessment_shares as share
    where share.assessment_id = needs_assessments.id and share.recipient_user_id = (select auth.uid())
      and share.revoked_at is null and share.shared_at <= now()
  ));

alter policy "Users can read needs for their own assessments" on public.assessment_needs
  using (exists (select 1 from public.needs_assessments as assessment where assessment.id = assessment_needs.assessment_id));
alter policy "Users can read needs for their own assessments" on public.assessment_needs
  rename to "Users can read needs for assessments they may view";

create policy "Users can read visible assessment recommendations" on public.recommendations
  for select to authenticated using (
    exists (select 1 from public.needs_assessments as assessment where assessment.id = recommendations.assessment_id)
    and exists (select 1 from public.programs as program where program.id = recommendations.program_id and program.status = 'published')
  );

create policy "Users can read their saved programs" on public.saved_programs
  for select to authenticated
  using (user_id = (select auth.uid()) and (select onevet_private.has_active_verified_session()));

create policy "Users can read their referrals" on public.referrals
  for select to authenticated
  using (user_id = (select auth.uid()) and (select onevet_private.has_active_verified_session()));

-- The backend validates the owner's session and computes the rows before calling this function.
create function public.replace_recommendations(p_assessment_id bigint, p_owner_id uuid, p_results jsonb)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  perform 1 from public.needs_assessments
  where id = p_assessment_id and user_id = p_owner_id for update;
  if not found then
    raise no_data_found using message = 'Assessment is unavailable to this owner.';
  end if;

  if jsonb_typeof(p_results) is distinct from 'array' then
    raise invalid_parameter_value using message = 'Recommendation rows are required.';
  end if;
  if exists (
    select 1 from jsonb_to_recordset(p_results) as item(program_id bigint, reason_for_match text, match_score integer)
    left join public.programs as program on program.id = item.program_id and program.status = 'published'
    where program.id is null or item.match_score is null or item.match_score not between 0 and 100
      or nullif(btrim(item.reason_for_match), '') is null
  ) then
    raise invalid_parameter_value using message = 'Recommendation rows contain an unavailable program or invalid result.';
  end if;

  delete from public.recommendations where assessment_id = p_assessment_id;
  insert into public.recommendations (assessment_id, program_id, reason_for_match, match_score)
    select p_assessment_id, item.program_id, item.reason_for_match, item.match_score
    from jsonb_to_recordset(p_results) as item(program_id bigint, reason_for_match text, match_score smallint);
  update public.needs_assessments set recommendations_generated_at = clock_timestamp() where id = p_assessment_id;
end;
$$;

revoke all on function public.replace_recommendations(bigint, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.replace_recommendations(bigint, uuid, jsonb) to service_role;

commit;

begin;

grant insert (user_id, program_id) on public.saved_programs to authenticated;
grant delete on public.saved_programs to authenticated;

create policy "Users can save published programs" on public.saved_programs
  for insert to authenticated with check (
    user_id = (select auth.uid()) and (select onevet_private.has_active_verified_session())
    and exists (select 1 from public.programs where programs.id = saved_programs.program_id and programs.status = 'published')
  );

create policy "Users can remove their saved programs" on public.saved_programs
  for delete to authenticated using (
    user_id = (select auth.uid()) and (select onevet_private.has_active_verified_session())
  );

alter table public.referrals add column assessment_id bigint references public.needs_assessments(id) on delete set null;
create index idx_referrals_assessment on public.referrals (assessment_id);
grant update (status) on public.referrals to authenticated;

create policy "Users can update their own referral status" on public.referrals
  for update to authenticated
  using (user_id = (select auth.uid()) and (select onevet_private.has_active_verified_session()))
  with check (user_id = (select auth.uid()) and (select onevet_private.has_active_verified_session()));

create function onevet_private.set_referral_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status is distinct from old.status then
    new.updated_at := now();
  end if;
  return new;
end;
$$;
revoke all on function onevet_private.set_referral_updated_at() from public, anon, authenticated, service_role;

create trigger onevet_referral_status_updated_at
  before update of status on public.referrals
  for each row execute function onevet_private.set_referral_updated_at();

create function onevet_private.add_support_plan_program(p_assessment_id bigint, p_program_id bigint)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  referral_id bigint;
begin
  if actor is null or not onevet_private.has_active_verified_session() then
    raise insufficient_privilege using message = 'A current sign-in session is required.';
  end if;
  if not exists (
    select 1 from public.recommendations as match
    join public.needs_assessments as assessment on assessment.id = match.assessment_id
    join public.programs as program on program.id = match.program_id and program.status = 'published'
    where assessment.id = p_assessment_id and assessment.user_id = actor and match.program_id = p_program_id
  ) then
    raise no_data_found using message = 'Choose a published program from your own recommendations.';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('onevet-plan:' || actor::text || ':' || p_program_id::text, 0));
  select id into referral_id from public.referrals
    where user_id = actor and program_id = p_program_id order by created_at desc, id desc limit 1;
  if found then
    return jsonb_build_object('id', referral_id, 'created', false);
  end if;

  insert into public.referrals (user_id, program_id, assessment_id)
    values (actor, p_program_id, p_assessment_id) returning id into referral_id;
  return jsonb_build_object('id', referral_id, 'created', true);
end;
$$;

create function public.add_support_plan_program(p_assessment_id bigint, p_program_id bigint)
returns jsonb
language sql
security invoker
set search_path = ''
as $$
  select onevet_private.add_support_plan_program(p_assessment_id, p_program_id);
$$;

revoke all on function public.add_support_plan_program(bigint,bigint), onevet_private.add_support_plan_program(bigint,bigint) from public, anon, authenticated, service_role;
grant execute on function public.add_support_plan_program(bigint,bigint), onevet_private.add_support_plan_program(bigint,bigint) to authenticated;

-- The owner can identify a share using the address they entered when granting access.
alter table public.assessment_shares add column recipient_email_at_share text;

drop policy "Recipients can read assessments shared with them" on public.needs_assessments;
alter policy "Users can read needs for assessments they may view" on public.assessment_needs
  using (exists (select 1 from public.needs_assessments as assessment where assessment.id = assessment_needs.assessment_id));

alter policy "Recipients can read their active assessment shares" on public.assessment_shares using (
  recipient_user_id = (select auth.uid()) and revoked_at is null and shared_at <= now()
  and (select onevet_private.has_active_verified_session())
  and exists (select 1 from public.user_profiles as recipient where recipient.id = (select auth.uid())
    and recipient.account_role in ('case_manager', 'caregiver'))
);

alter policy "Users can read visible assessment recommendations" on public.recommendations using (
  exists (select 1 from public.programs as program where program.id = recommendations.program_id and program.status = 'published')
  and (
    exists (select 1 from public.needs_assessments as assessment where assessment.id = recommendations.assessment_id)
    or exists (select 1 from public.assessment_shares as share where share.assessment_id = recommendations.assessment_id
      and share.recipient_user_id = (select auth.uid()))
  )
);

create function onevet_private.manage_recommendation_shares(p_assessment_id bigint, p_email text, p_revoke_recipient uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  recipient_id uuid;
  generated_at timestamptz;
begin
  if actor is null or not onevet_private.has_active_verified_session() then
    raise insufficient_privilege using message = 'A current sign-in session is required.';
  end if;
  if p_email is not null and p_revoke_recipient is not null then
    raise invalid_parameter_value using message = 'Choose one share action.';
  end if;
  select recommendations_generated_at into generated_at from public.needs_assessments
    where id = p_assessment_id and user_id = actor;
  if not found then
    raise no_data_found using message = 'The assessment is unavailable.';
  end if;

  if p_email is not null then
    if generated_at is null then
      raise invalid_parameter_value using message = 'Generate recommendations before sharing.';
    end if;
    begin
      select profile.id into strict recipient_id
      from public.user_profiles as profile join auth.users as account on account.id = profile.id
      where lower(account.email) = lower(btrim(p_email)) and account.email_confirmed_at is not null
        and profile.account_role in ('case_manager', 'caregiver') and profile.id <> actor;
    exception when no_data_found or too_many_rows then
      raise invalid_parameter_value using message = 'Enter the verified email of a registered case manager or caregiver.';
    end;

    insert into public.assessment_shares as share (assessment_id, recipient_user_id, recipient_email_at_share)
      values (p_assessment_id, recipient_id, lower(btrim(p_email)))
    on conflict (assessment_id, recipient_user_id) do update set
      revoked_at = null, shared_at = now(), recipient_email_at_share = excluded.recipient_email_at_share
      where share.revoked_at is not null or share.recipient_email_at_share is null;
  elsif p_revoke_recipient is not null then
    update public.assessment_shares set revoked_at = now()
      where assessment_id = p_assessment_id and recipient_user_id = p_revoke_recipient and revoked_at is null;
  end if;

  return coalesce((
    select jsonb_agg(jsonb_build_object('recipient_id', share.recipient_user_id, 'email', share.recipient_email_at_share,
      'shared_at', share.shared_at) order by share.shared_at desc, share.recipient_user_id)
    from public.assessment_shares as share where share.assessment_id = p_assessment_id and share.revoked_at is null
  ), '[]'::jsonb);
end;
$$;

create function public.manage_recommendation_shares(p_assessment_id bigint, p_email text default null, p_revoke_recipient uuid default null)
returns jsonb
language sql
security invoker
set search_path = ''
as $$
  select onevet_private.manage_recommendation_shares(p_assessment_id, p_email, p_revoke_recipient);
$$;

revoke all on function public.manage_recommendation_shares(bigint,text,uuid), onevet_private.manage_recommendation_shares(bigint,text,uuid) from public, anon, authenticated, service_role;
grant execute on function public.manage_recommendation_shares(bigint,text,uuid), onevet_private.manage_recommendation_shares(bigint,text,uuid) to authenticated;

commit;

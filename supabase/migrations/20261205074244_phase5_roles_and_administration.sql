begin;

alter table public.user_profiles add column account_status text not null default 'active'
  check (account_status in ('active', 'suspended'));
alter table public.user_profiles add column organization_id bigint references public.organizations(id) on delete restrict,
  add constraint user_profiles_provider_membership check (organization_id is null or account_role = 'organization');
create index user_profiles_organization_idx on public.user_profiles (organization_id) where organization_id is not null;
revoke update (account_status, organization_id) on public.user_profiles from public, anon, authenticated;

-- Keep the existing session guard as the single check used by all private features.
create or replace function onevet_private.has_active_verified_session()
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from auth.sessions as session
    join auth.users as account on account.id = session.user_id
    join public.user_profiles as profile on profile.id = account.id
    where session.id = (select nullif(auth.jwt()->>'session_id', '')::uuid)
      and session.user_id = (select auth.uid())
      and account.email_confirmed_at is not null and nullif(account.email, '') is not null
      and profile.account_status = 'active'
  );
$$;

create table public.admin_audit_events (
  id bigint generated always as identity primary key,
  action text not null,
  occurred_at timestamptz not null default now()
);
alter table public.admin_audit_events enable row level security;
revoke all on public.admin_audit_events from public, anon, authenticated;

create table public.program_reports (
  id bigint generated always as identity primary key,
  program_id bigint not null references public.programs(id) on delete restrict,
  reporter_id uuid not null references public.user_profiles(id) on delete cascade,
  reason text not null check (reason in ('broken_link', 'outdated_contact', 'unavailable', 'incorrect_eligibility')),
  status text not null default 'pending' check (status in ('pending', 'resolved')),
  created_at timestamptz not null default now(),
  resolved_at timestamptz
);
create unique index program_reports_pending_unique on public.program_reports (reporter_id, program_id, reason)
  where status = 'pending';
create index program_reports_reporter_idx on public.program_reports (reporter_id);
alter table public.program_reports enable row level security;
revoke all on public.program_reports from public, anon, authenticated;

create function onevet_private.submit_program_report(p_program_id bigint, p_reason text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
begin
  if not onevet_private.has_active_verified_session() then raise insufficient_privilege; end if;
  if p_reason is null or p_reason not in ('broken_link', 'outdated_contact', 'unavailable', 'incorrect_eligibility') then
    raise invalid_parameter_value;
  end if;
  perform 1 from public.programs where id = p_program_id and status = 'published' for share;
  if not found then raise no_data_found; end if;
  insert into public.program_reports (program_id, reporter_id, reason)
  values (p_program_id, auth.uid(), p_reason)
  on conflict (reporter_id, program_id, reason) where status = 'pending' do nothing;
  return jsonb_build_object('received', true);
end;
$$;

create function onevet_private.check_admin()
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if not onevet_private.has_active_verified_session() or not exists (
    select 1 from public.user_profiles where id = auth.uid() and account_role = 'admin'
  ) then
    raise insufficient_privilege using message = 'Administrator access is required.';
  end if;
end;
$$;

create function onevet_private.admin_records(p_collection text, p_id bigint)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  result jsonb;
begin
  perform onevet_private.check_admin();
  case p_collection
    when 'organizations' then
      select jsonb_agg(to_jsonb(org) order by lower(org.name), org.id) into result from public.organizations as org;
    when 'categories' then
      select jsonb_agg(to_jsonb(category) order by lower(category.name), category.id) into result
        from public.service_categories as category;
    when 'programs' then
      if p_id is null then
        select jsonb_agg(jsonb_build_object('id', program.id, 'name', program.name, 'status', program.status,
          'organization_name', org.name) order by lower(program.name), program.id)
          into result from public.programs as program join public.organizations as org on org.id = program.organization_id;
      else
        select to_jsonb(program) || jsonb_build_object(
          'category_ids', array(select category_id from public.program_categories where program_id = p_id order by category_id),
          'service_areas', coalesce((select jsonb_agg(to_jsonb(area) - 'id' - 'program_id' order by area.id)
            from public.program_service_areas as area where area.program_id = p_id), '[]'::jsonb),
          'criteria', coalesce((select jsonb_agg(to_jsonb(criterion) - 'id' - 'program_id' order by criterion.id)
            from public.eligibility_criteria as criterion where criterion.program_id = p_id), '[]'::jsonb))
          into result from public.programs as program where program.id = p_id;
        if not found then raise no_data_found; end if;
      end if;
    when 'accounts' then
      select jsonb_agg(jsonb_build_object('id', id, 'email', email, 'account_role', account_role,
        'account_status', account_status, 'organization_id', organization_id) order by lower(email), id)
        into result from public.user_profiles;
    when 'reports' then
      select jsonb_agg(jsonb_build_object('id', report.id, 'program_id', report.program_id, 'program_name', program.name,
        'reason', report.reason, 'status', report.status, 'created_at', report.created_at, 'resolved_at', report.resolved_at)
        order by (report.status = 'pending') desc, report.created_at desc, report.id desc)
        into result from public.program_reports as report join public.programs as program on program.id = report.program_id;
    else raise invalid_parameter_value;
  end case;
  return coalesce(result, '[]'::jsonb);
end;
$$;

create function onevet_private.admin_write(p_action text, p_id bigint, p_data jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  org public.organizations;
  category public.service_categories;
  program public.programs;
  record_id bigint;
  result jsonb;
  new_status text := p_data->>'status';
  membership bigint;
begin
  perform onevet_private.check_admin();
  if p_action in ('save_organization', 'save_program') and exists (
    select 1 from (values (p_data->>'website_url'), (p_data->>'application_url')) as link(url)
    where link.url is not null and link.url !~* '^https?://[^[:space:]]+$'
  ) then raise invalid_parameter_value; end if;
  case p_action
    when 'save_organization' then
      org := jsonb_populate_record(null::public.organizations, p_data);
      if nullif(btrim(org.name), '') is null then raise invalid_parameter_value; end if;
      if p_id is null then
        insert into public.organizations (name, organization_type, description, website_url, contact_email, contact_phone)
          values (org.name, org.organization_type, org.description, org.website_url, org.contact_email, org.contact_phone)
          returning id into record_id;
      else
        update public.organizations set name = org.name, organization_type = org.organization_type,
          description = org.description, website_url = org.website_url, contact_email = org.contact_email,
          contact_phone = org.contact_phone, updated_at = now()
          where id = p_id returning id into record_id;
      end if;
    when 'save_category' then
      category := jsonb_populate_record(null::public.service_categories, p_data);
      if nullif(btrim(category.name), '') is null or category.slug is null or category.slug !~ '^[a-z0-9]+([-_][a-z0-9]+)*$' then
        raise invalid_parameter_value;
      end if;
      if p_id is null then
        insert into public.service_categories (name, slug) values (category.name, category.slug) returning id into record_id;
      else
        update public.service_categories set name = category.name, slug = category.slug
          where id = p_id returning id into record_id;
      end if;
    when 'save_program' then
      program := jsonb_populate_record(null::public.programs, p_data);
      if nullif(btrim(program.name), '') is null or nullif(btrim(program.program_type), '') is null
        or jsonb_typeof(p_data->'category_ids') is distinct from 'array'
        or jsonb_typeof(p_data->'service_areas') is distinct from 'array'
        or jsonb_typeof(p_data->'criteria') is distinct from 'array' then
        raise invalid_parameter_value;
      end if;
      if jsonb_array_length(p_data->'category_ids') > 100 or jsonb_array_length(p_data->'service_areas') > 200
        or jsonb_array_length(p_data->'criteria') > 100 or exists (
          select 1 from jsonb_to_recordset(p_data->'criteria') as criterion(criterion_name text, criterion_description text, source_url text)
          where nullif(btrim(criterion.criterion_name), '') is null or nullif(btrim(criterion.criterion_description), '') is null
            or (criterion.source_url is not null and criterion.source_url !~* '^https?://[^[:space:]]+$')
        ) then raise invalid_parameter_value; end if;
      if p_id is null then
        insert into public.programs (organization_id, name, program_type, description, eligibility_notes, website_url,
          application_url, contact_email, contact_phone, delivery_mode, last_verified_at)
          values (program.organization_id, program.name, program.program_type, program.description, program.eligibility_notes,
          program.website_url, program.application_url, program.contact_email, program.contact_phone, program.delivery_mode,
          program.last_verified_at) returning id into record_id;
      else
        update public.programs set organization_id = program.organization_id, name = program.name,
          program_type = program.program_type, description = program.description, eligibility_notes = program.eligibility_notes,
          website_url = program.website_url, application_url = program.application_url, contact_email = program.contact_email,
          contact_phone = program.contact_phone, delivery_mode = program.delivery_mode, last_verified_at = program.last_verified_at,
          updated_at = now() where id = p_id returning id into record_id;
      end if;
      if record_id is null then raise no_data_found; end if;

      delete from public.program_categories where program_id = record_id;
      insert into public.program_categories (program_id, category_id)
        select distinct record_id, entry.value::bigint from jsonb_array_elements_text(p_data->'category_ids') as entry;
      delete from public.program_service_areas where program_id = record_id;
      insert into public.program_service_areas (program_id, area_type, state_code, city)
        select distinct record_id, area.area_type, area.state_code, area.city
        from jsonb_to_recordset(p_data->'service_areas') as area(area_type text, state_code text, city text);
      delete from public.eligibility_criteria where program_id = record_id;
      insert into public.eligibility_criteria (program_id, criterion_name, criterion_description, source_url)
        select record_id, criterion.criterion_name, criterion.criterion_description, criterion.source_url
        from jsonb_to_recordset(p_data->'criteria') as criterion(criterion_name text, criterion_description text, source_url text);
    when 'program_status' then
      if p_data->>'confirmation' is distinct from new_status or new_status is null
        or new_status not in ('draft', 'published', 'archived') then raise invalid_parameter_value; end if;
      update public.programs set status = new_status, updated_at = now() where id = p_id returning id into record_id;
    when 'resolve_report' then
      update public.program_reports set status = 'resolved', resolved_at = coalesce(resolved_at, now())
        where id = p_id returning id into record_id;
    when 'account' then
      membership := (p_data->>'organization_id')::bigint;
      if p_data->>'confirmation' is distinct from 'change_account'
        or coalesce(p_data->>'role', '') not in ('veteran', 'case_manager', 'caregiver', 'organization')
        or ((p_data->>'role' = 'organization') is distinct from (membership is not null))
        or coalesce(new_status, '') not in ('active', 'suspended') then raise invalid_parameter_value; end if;
      update public.user_profiles set account_role = p_data->>'role', account_status = new_status, organization_id = membership
        where id = (p_data->>'user_id')::uuid and account_role <> 'admin'
        returning jsonb_build_object('updated', true) into result;
      if not found then raise no_data_found; end if;
    else raise invalid_parameter_value;
  end case;
  if record_id is null and result is null then raise no_data_found; end if;
  insert into public.admin_audit_events (action)
    values (case when p_action = 'program_status' then p_action || '_' || new_status else p_action end);
  return coalesce(result, jsonb_build_object('id', record_id));
end;
$$;

-- Referral permissions belong to an individual active recommendation share.
alter table public.assessment_shares add column referral_access text not null default 'none'
  check (referral_access in ('none', 'view', 'update'));

create function onevet_private.clear_revoked_referral_access()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if new.revoked_at is not null or tg_op = 'INSERT' or old.revoked_at is not null then
    new.referral_access := 'none';
    if new.revoked_at is null and not exists (
      select 1 from public.user_profiles where id = new.recipient_user_id
        and account_status = 'active' and account_role in ('case_manager', 'caregiver')
    ) then raise invalid_parameter_value; end if;
  end if;
  return new;
end;
$$;
create trigger onevet_clear_revoked_referral_access before insert or update on public.assessment_shares
  for each row execute function onevet_private.clear_revoked_referral_access();

create function onevet_private.manage_referral_access(p_assessment_id bigint, p_recipient uuid, p_access text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  result jsonb;
begin
  if not onevet_private.has_active_verified_session() then raise insufficient_privilege; end if;
  if not exists (select 1 from public.needs_assessments where id = p_assessment_id and user_id = auth.uid()) then
    raise no_data_found;
  end if;
  if p_access is not null then
    if p_access not in ('none', 'view', 'update') then raise invalid_parameter_value; end if;
    update public.assessment_shares as share set referral_access = p_access
      from public.user_profiles as recipient
      where share.assessment_id = p_assessment_id and share.recipient_user_id = p_recipient
        and share.revoked_at is null and share.shared_at <= now() and recipient.id = share.recipient_user_id
        and (p_access = 'none' or (recipient.account_role = 'case_manager' and recipient.account_status = 'active'));
    if not found then raise no_data_found; end if;
  end if;
  select jsonb_agg(jsonb_build_object('recipient_id', share.recipient_user_id, 'email', share.recipient_email_at_share,
    'shared_at', share.shared_at, 'referral_access', share.referral_access,
    'can_receive_referrals', recipient.account_role = 'case_manager' and recipient.account_status = 'active')
    order by share.shared_at desc, share.recipient_user_id) into result
  from public.assessment_shares as share join public.user_profiles as recipient on recipient.id = share.recipient_user_id
  where share.assessment_id = p_assessment_id and share.revoked_at is null;
  return coalesce(result, '[]'::jsonb);
end;
$$;

create function onevet_private.shared_referral_progress(p_assessment_id bigint, p_referral_id bigint, p_status text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  access_level text;
  owner_id uuid;
  result jsonb;
begin
  if not onevet_private.has_active_verified_session() then raise insufficient_privilege; end if;
  select share.referral_access, assessment.user_id into access_level, owner_id
    from public.assessment_shares as share
    join public.needs_assessments as assessment on assessment.id = share.assessment_id
    join public.user_profiles as owner_profile on owner_profile.id = assessment.user_id
    join public.user_profiles as recipient on recipient.id = share.recipient_user_id
    where share.assessment_id = p_assessment_id and share.recipient_user_id = auth.uid()
      and share.revoked_at is null and share.shared_at <= now() and share.referral_access <> 'none'
      and recipient.account_role = 'case_manager' and recipient.account_status = 'active'
      and owner_profile.account_status = 'active'
    for share of share;
  if not found then raise no_data_found; end if;

  if p_referral_id is not null then
    if access_level <> 'update' then raise insufficient_privilege using message = 'This share allows viewing progress only.'; end if;
    if p_status is null or p_status not in ('planned', 'contacted', 'applied', 'completed', 'cancelled') then
      raise invalid_parameter_value;
    end if;
    update public.referrals set status = p_status
      where id = p_referral_id and assessment_id = p_assessment_id and user_id = owner_id;
    if not found then raise no_data_found; end if;
  end if;

  select jsonb_agg(jsonb_build_object('id', referral.id, 'status', referral.status,
    'updated_at', referral.updated_at, 'program_name', program.name) order by referral.id) into result
  from public.referrals as referral join public.programs as program on program.id = referral.program_id
  where referral.assessment_id = p_assessment_id and referral.user_id = owner_id;
  return jsonb_build_object('access', access_level, 'items', coalesce(result, '[]'::jsonb));
end;
$$;

-- Clear delegated access when an account moves out of its current role or is suspended.
create function onevet_private.clear_changed_role_access()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if (new.account_role, new.account_status) is distinct from (old.account_role, old.account_status) then
    update public.assessment_shares set revoked_at = now()
      where recipient_user_id = new.id and revoked_at is null;
  end if;
  if new.account_status = 'suspended' and old.account_status <> 'suspended' then
    update public.assessment_shares as share set revoked_at = now()
      from public.needs_assessments as assessment
      where share.assessment_id = assessment.id and assessment.user_id = new.id and share.revoked_at is null;
    delete from public.organization_referral_shares as share using public.referrals as referral
      where share.referral_id = referral.id and referral.user_id = new.id;
  end if;
  return new;
end;
$$;
create trigger onevet_clear_changed_role_access after update of account_role, account_status on public.user_profiles
  for each row execute function onevet_private.clear_changed_role_access();

-- Remove saved personal data atomically. Keep a minimal Auth-linked account row for future sign-ins.
create function onevet_private.delete_private_data(p_confirmation text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  profile public.user_profiles;
begin
  if not onevet_private.has_active_verified_session() then raise insufficient_privilege; end if;
  if p_confirmation is distinct from 'DELETE MY DATA' then raise invalid_parameter_value; end if;
  select * into profile from public.user_profiles where id = auth.uid() and account_status = 'active' for update;
  if not found then raise insufficient_privilege; end if;
  delete from public.user_profiles where id = profile.id;
  insert into public.user_profiles (id, email, account_role, account_status, organization_id, created_at)
    values (profile.id, profile.email, profile.account_role, profile.account_status, profile.organization_id, profile.created_at);
  return jsonb_build_object('deleted', true);
end;
$$;

create table public.organization_referral_shares (
  referral_id bigint primary key references public.referrals(id) on delete cascade,
  organization_id bigint not null references public.organizations(id) on delete restrict,
  shared_at timestamptz not null default now()
);
create index organization_referral_shares_membership_idx on public.organization_referral_shares (organization_id);
alter table public.organization_referral_shares enable row level security;
revoke all on public.organization_referral_shares from public, anon, authenticated;
grant select on public.organization_referral_shares to authenticated;
create policy "Veterans can see the organization shares for their own plan"
  on public.organization_referral_shares for select to authenticated using (
    exists (select 1 from public.referrals as referral where referral.id = organization_referral_shares.referral_id
      and referral.user_id = (select auth.uid()))
  );

create function onevet_private.revoke_moved_program_shares()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if old.organization_id is distinct from new.organization_id then
    delete from public.organization_referral_shares as share using public.referrals as referral
      where share.referral_id = referral.id and referral.program_id = new.id;
  end if;
  return new;
end;
$$;
create trigger onevet_revoke_moved_program_shares after update of organization_id on public.programs
  for each row execute function onevet_private.revoke_moved_program_shares();

create function onevet_private.share_referral_with_organization(p_referral_id bigint, p_share boolean, p_organization_id bigint)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  membership bigint;
begin
  if not onevet_private.has_active_verified_session() then raise insufficient_privilege; end if;
  if p_share is null then raise invalid_parameter_value; end if;
  perform 1 from public.user_profiles where id = auth.uid() and account_status = 'active' for share;
  if not found then raise insufficient_privilege; end if;
  perform 1 from public.referrals where id = p_referral_id and user_id = auth.uid() for update;
  if not found then raise no_data_found; end if;
  if p_share then
    select program.organization_id into membership from public.referrals as referral
      join public.programs as program on program.id = referral.program_id
      where referral.id = p_referral_id and referral.user_id = auth.uid() and program.status = 'published'
        and program.organization_id = p_organization_id
      for share of program;
    if not found then raise no_data_found; end if;
    insert into public.organization_referral_shares (referral_id, organization_id) values (p_referral_id, membership)
      on conflict (referral_id) do nothing;
  else
    delete from public.organization_referral_shares where referral_id = p_referral_id;
  end if;
  return jsonb_build_object('shared', p_share);
end;
$$;

-- Providers can change basic information for their own listings. The administrator controls publication and ownership.
create function onevet_private.provider_portal(p_action text, p_program_id bigint, p_data jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  membership bigint;
  program public.programs;
  result jsonb;
begin
  if not onevet_private.has_active_verified_session() then raise insufficient_privilege; end if;
  select organization_id into membership from public.user_profiles
    where id = auth.uid() and account_status = 'active' and account_role = 'organization' for share;
  if membership is null then raise insufficient_privilege; end if;
  case p_action
    when 'programs' then
      select jsonb_build_object('organization', org.name,
        'programs', coalesce((select jsonb_agg(
          jsonb_build_object('id', listed.id, 'name', listed.name, 'description', listed.description, 'status', listed.status,
            'website_url', listed.website_url, 'application_url', listed.application_url,
            'contact_email', listed.contact_email, 'contact_phone', listed.contact_phone, 'delivery_mode', listed.delivery_mode)
          order by lower(listed.name), listed.id)
          from public.programs as listed where listed.organization_id = membership), '[]'::jsonb))
        into result from public.organizations as org where org.id = membership;
    when 'referrals' then
      select coalesce(jsonb_agg(jsonb_build_object('id', share.referral_id, 'program_name', listing.name,
        'status', referral.status, 'shared_at', share.shared_at) order by share.shared_at desc, share.referral_id), '[]'::jsonb)
        into result from public.organization_referral_shares as share
        join public.referrals as referral on referral.id = share.referral_id
        join public.programs as listing on listing.id = referral.program_id and listing.organization_id = membership
        join public.user_profiles as veteran on veteran.id = referral.user_id and veteran.account_status = 'active'
        where share.organization_id = membership;
    when 'save_program' then
      if exists (
        select 1 from (values (p_data->>'website_url'), (p_data->>'application_url')) as link(url)
        where link.url is not null and link.url !~* '^https?://[^[:space:]]+$'
      ) then raise invalid_parameter_value; end if;
      program := jsonb_populate_record(null::public.programs, p_data);
      if nullif(btrim(program.name), '') is null then raise invalid_parameter_value; end if;
      if p_program_id is null then
        insert into public.programs (organization_id, name, description, website_url, application_url, contact_email, contact_phone, delivery_mode)
          values (membership, program.name, program.description, program.website_url, program.application_url,
            program.contact_email, program.contact_phone, program.delivery_mode) returning jsonb_build_object('id', id) into result;
      else
        update public.programs set name = program.name, description = program.description, website_url = program.website_url,
          application_url = program.application_url, contact_email = program.contact_email, contact_phone = program.contact_phone,
          delivery_mode = program.delivery_mode, updated_at = now() where id = p_program_id and organization_id = membership
          returning jsonb_build_object('id', id) into result;
        if not found then raise no_data_found; end if;
      end if;
    else raise invalid_parameter_value;
  end case;
  return result;
end;
$$;

create function public.admin_records(p_collection text, p_id bigint)
returns jsonb language sql security invoker set search_path = ''
as $$ select onevet_private.admin_records(p_collection, p_id); $$;
create function public.admin_write(p_action text, p_id bigint, p_data jsonb)
returns jsonb language sql security invoker set search_path = ''
as $$ select onevet_private.admin_write(p_action, p_id, p_data); $$;
create function public.submit_program_report(p_program_id bigint, p_reason text)
returns jsonb language sql security invoker set search_path = ''
as $$ select onevet_private.submit_program_report(p_program_id, p_reason); $$;
create function public.manage_referral_access(p_assessment_id bigint, p_recipient uuid, p_access text)
returns jsonb language sql security invoker set search_path = ''
as $$ select onevet_private.manage_referral_access(p_assessment_id, p_recipient, p_access); $$;
create function public.shared_referral_progress(p_assessment_id bigint, p_referral_id bigint, p_status text)
returns jsonb language sql security invoker set search_path = ''
as $$ select onevet_private.shared_referral_progress(p_assessment_id, p_referral_id, p_status); $$;
create function public.delete_private_data(p_confirmation text)
returns jsonb language sql security invoker set search_path = ''
as $$ select onevet_private.delete_private_data(p_confirmation); $$;
create function public.provider_portal(p_action text, p_program_id bigint, p_data jsonb)
returns jsonb language sql security invoker set search_path = ''
as $$ select onevet_private.provider_portal(p_action, p_program_id, p_data); $$;
create function public.share_referral_with_organization(p_referral_id bigint, p_share boolean, p_organization_id bigint)
returns jsonb language sql security invoker set search_path = ''
as $$ select onevet_private.share_referral_with_organization(p_referral_id, p_share, p_organization_id); $$;

revoke all on function onevet_private.check_admin(), onevet_private.clear_revoked_referral_access(),
  onevet_private.clear_changed_role_access(), onevet_private.revoke_moved_program_shares() from public, anon, authenticated, service_role;
revoke all on function public.admin_records(text,bigint), onevet_private.admin_records(text,bigint),
  public.admin_write(text,bigint,jsonb), onevet_private.admin_write(text,bigint,jsonb),
  public.submit_program_report(bigint,text), onevet_private.submit_program_report(bigint,text),
  public.manage_referral_access(bigint,uuid,text), onevet_private.manage_referral_access(bigint,uuid,text),
  public.shared_referral_progress(bigint,bigint,text), onevet_private.shared_referral_progress(bigint,bigint,text),
  public.delete_private_data(text), onevet_private.delete_private_data(text),
  public.provider_portal(text,bigint,jsonb), onevet_private.provider_portal(text,bigint,jsonb),
  public.share_referral_with_organization(bigint,boolean,bigint), onevet_private.share_referral_with_organization(bigint,boolean,bigint)
  from public, anon, authenticated, service_role;
grant execute on function public.admin_records(text,bigint), onevet_private.admin_records(text,bigint),
  public.admin_write(text,bigint,jsonb), onevet_private.admin_write(text,bigint,jsonb),
  public.submit_program_report(bigint,text), onevet_private.submit_program_report(bigint,text),
  public.manage_referral_access(bigint,uuid,text), onevet_private.manage_referral_access(bigint,uuid,text),
  public.shared_referral_progress(bigint,bigint,text), onevet_private.shared_referral_progress(bigint,bigint,text),
  public.delete_private_data(text), onevet_private.delete_private_data(text),
  public.provider_portal(text,bigint,jsonb), onevet_private.provider_portal(text,bigint,jsonb),
  public.share_referral_with_organization(bigint,boolean,bigint), onevet_private.share_referral_with_organization(bigint,boolean,bigint)
  to authenticated;

commit;

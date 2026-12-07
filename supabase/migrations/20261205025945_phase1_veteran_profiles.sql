begin;

create schema if not exists onevet_private;
revoke all on schema onevet_private from public, anon, authenticated;
grant usage on schema onevet_private to authenticated;

-- A signed access token can still be valid after its Auth session is removed.
create function onevet_private.has_active_verified_session()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from auth.sessions as session
    join auth.users as account on account.id = session.user_id
    where session.id = (select nullif(auth.jwt()->>'session_id', '')::uuid)
      and session.user_id = (select auth.uid())
      and account.email_confirmed_at is not null
      and nullif(account.email, '') is not null
  );
$$;
revoke all on function onevet_private.has_active_verified_session() from public, anon, authenticated, service_role;
grant execute on function onevet_private.has_active_verified_session() to authenticated;

revoke all on public.user_profiles from public, anon, authenticated;
revoke update (id, email, account_role, created_at, updated_at) on public.user_profiles from public, anon, authenticated;
grant select on public.user_profiles to authenticated;
grant update (first_name, last_name, service_branch, preferred_state_code, local_only, nonprofit_only)
  on public.user_profiles to authenticated;

create policy "Users can read their own profile"
  on public.user_profiles for select to authenticated
  using (id = (select auth.uid()) and (select onevet_private.has_active_verified_session()));

create policy "Users can update their own profile"
  on public.user_profiles for update to authenticated
  using (id = (select auth.uid()) and (select onevet_private.has_active_verified_session()))
  with check (id = (select auth.uid()) and (select onevet_private.has_active_verified_session()));

-- Only the Auth trigger provisions profiles or changes the verified email.
create function onevet_private.sync_verified_profile()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.email_confirmed_at is not null and nullif(new.email, '') is not null then
    insert into public.user_profiles as profile (id, email, account_role)
    values (new.id, new.email, 'veteran')
    on conflict (id) do update set email = excluded.email
    where profile.email is distinct from excluded.email;
  end if;
  return new;
end;
$$;
revoke all on function onevet_private.sync_verified_profile() from public, anon, authenticated, service_role;

create function onevet_private.set_profile_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (new.first_name is distinct from old.first_name and char_length(new.first_name) > 80)
    or (new.last_name is distinct from old.last_name and char_length(new.last_name) > 80) then
    raise exception 'Profile names must be at most 80 characters.' using errcode = '23514';
  end if;
  new.updated_at := now();
  return new;
end;
$$;
revoke all on function onevet_private.set_profile_updated_at() from public, anon, authenticated, service_role;

create trigger onevet_profile_updated_at
  before update on public.user_profiles
  for each row execute function onevet_private.set_profile_updated_at();

create trigger onevet_sync_verified_profile
  after insert or update of email, email_confirmed_at on auth.users
  for each row execute function onevet_private.sync_verified_profile();

-- Existing verified users can sign in without registering again.
insert into public.user_profiles as profile (id, email, account_role)
select id, email, 'veteran' from auth.users
where email_confirmed_at is not null and nullif(email, '') is not null
on conflict (id) do update set email = excluded.email
where profile.email is distinct from excluded.email;

commit;

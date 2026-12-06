-- SiteSheets — accounts & Pro entitlements
-- Runs inside the shared fieldsight-cloud Supabase project, in its own
-- "sitesheets" schema so nothing collides with FieldSight's tables
-- (owner's call, Dec 5, 2026 — free-plan project limit). Run once in
-- that project's SQL editor; also add "sitesheets" to the exposed
-- schemas under Settings → API. Safe to re-run.

create schema if not exists sitesheets;
grant usage on schema sitesheets to anon, authenticated, service_role;

-- One row per signed-up user. The browser can read its own row; the
-- plan columns (pro, stripe_*) can only be written by the service role,
-- which is what the Stripe webhook uses — a user can never flip their
-- own plan from the browser console.
create table if not exists sitesheets.profiles (
  id                    uuid primary key references auth.users (id) on delete cascade,
  email                 text,
  pro                   boolean not null default false,
  is_admin              boolean not null default false,  -- owner/admin: permanent full access, no subscription; set by hand in the dashboard only, the webhook never clears an admin's plan
  pro_status            text,           -- last Stripe subscription status: trialing / active / past_due / canceled
  stripe_customer_id    text,
  stripe_subscription_id text,
  current_period_end    timestamptz,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now()
);

create index if not exists profiles_stripe_customer_idx on sitesheets.profiles (stripe_customer_id);
create index if not exists profiles_stripe_subscription_idx on sitesheets.profiles (stripe_subscription_id);

alter table sitesheets.profiles enable row level security;

-- Users can see and touch up their own row only.
drop policy if exists "profiles: read own" on sitesheets.profiles;
create policy "profiles: read own"
  on sitesheets.profiles for select
  using (auth.uid() = id);

drop policy if exists "profiles: update own" on sitesheets.profiles;
create policy "profiles: update own"
  on sitesheets.profiles for update
  using (auth.uid() = id)
  with check (auth.uid() = id);

-- No insert/delete policies for the browser roles: rows are created by
-- the trigger below, and the service role (webhook) bypasses RLS.

-- Column-level guard: even under the update policy above, the signed-in
-- roles may only change harmless columns — never the plan itself.
grant select on sitesheets.profiles to authenticated;
revoke update on sitesheets.profiles from anon, authenticated;
grant update (email) on sitesheets.profiles to authenticated;
grant select, insert, update, delete on sitesheets.profiles to service_role;

-- Create the profile row automatically when someone signs up.
create or replace function sitesheets.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = sitesheets, public
as $$
begin
  insert into sitesheets.profiles (id, email)
  values (new.id, new.email)
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists sitesheets_on_auth_user_created on auth.users;
create trigger sitesheets_on_auth_user_created
  after insert on auth.users
  for each row execute function sitesheets.handle_new_user();

-- Keep updated_at honest on every write.
create or replace function sitesheets.touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists sitesheets_profiles_touch_updated_at on sitesheets.profiles;
create trigger sitesheets_profiles_touch_updated_at
  before update on sitesheets.profiles
  for each row execute function sitesheets.touch_updated_at();

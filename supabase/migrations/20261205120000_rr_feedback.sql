-- Feedback: bug reports, ideas and questions from anyone with an approved
-- account, with the page and device they were on. Site admins triage them on
-- /admin/feedback and get one digest email a day of what's new.
--
-- Screenshots go in the private storage bucket rr-feedback, under
-- <user id>/..., readable by the sender and site admins.
--
-- The daily digest runs without a signed-in user (Cloud Scheduler calls
-- /api/feedback/digest), so rr_feedback_take_digest checks a shared key
-- instead: only its SHA-256 is stored, in rr_app_secrets, which no client
-- can read.
--
-- Shared database: rr_ prefix, no "if not exists".

create table public.rr_feedback (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  kind text not null check (kind in ('bug', 'idea', 'question')),
  message text not null check (char_length(message) between 1 and 4000),
  page text check (char_length(page) <= 500),
  team_id uuid references public.rr_teams(id) on delete set null,
  game_id uuid references public.rr_games(id) on delete set null,
  -- Device, browser, screen size, app version.
  context jsonb not null default '{}'::jsonb,
  screenshot_path text check (char_length(screenshot_path) <= 300),
  status text not null default 'new' check (status in ('new', 'planned', 'done', 'wont_do')),
  admin_note text check (char_length(admin_note) <= 2000),
  digested_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index rr_feedback_created_idx on public.rr_feedback (created_at desc);
create index rr_feedback_undigested_idx on public.rr_feedback (created_at) where digested_at is null;

create function public.rr_feedback_touch()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger rr_feedback_touch
  before update on public.rr_feedback
  for each row execute function public.rr_feedback_touch();

alter table public.rr_feedback enable row level security;

create policy "rr_feedback: own or site admin read"
  on public.rr_feedback for select to authenticated
  using (user_id = auth.uid() or public.rr_is_site_admin());

create policy "rr_feedback: approved accounts send"
  on public.rr_feedback for insert to authenticated
  with check (user_id = auth.uid() and public.rr_account_active());

create policy "rr_feedback: site admins triage"
  on public.rr_feedback for update to authenticated
  using (public.rr_is_site_admin())
  with check (public.rr_is_site_admin());

create policy "rr_feedback: site admins delete"
  on public.rr_feedback for delete to authenticated
  using (public.rr_is_site_admin());

revoke all on public.rr_feedback from anon;
revoke insert, update, delete on public.rr_feedback from authenticated;
grant select, delete on public.rr_feedback to authenticated;
grant insert (kind, message, page, team_id, game_id, context, screenshot_path) on public.rr_feedback to authenticated;
grant update (status, admin_note) on public.rr_feedback to authenticated;

-- ---------- screenshots ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('rr-feedback', 'rr-feedback', false, 10485760,
        array['image/png', 'image/jpeg', 'image/webp', 'image/heic', 'image/heif', 'image/gif']);

create policy "rr-feedback: upload own"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'rr-feedback'
    and (storage.foldername(name))[1] = auth.uid()::text
    and public.rr_account_active()
  );

create policy "rr-feedback: own or site admin read"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'rr-feedback'
    and ((storage.foldername(name))[1] = auth.uid()::text or public.rr_is_site_admin())
  );

create policy "rr-feedback: site admin delete"
  on storage.objects for delete to authenticated
  using (bucket_id = 'rr-feedback' and public.rr_is_site_admin());

-- ---------- daily digest ----------
create table public.rr_app_secrets (
  name text primary key,
  sha256 text not null
);
alter table public.rr_app_secrets enable row level security;
revoke all on public.rr_app_secrets from public, anon, authenticated;

-- With the digest key: marks feedback not yet in a digest as digested and
-- returns it, with the site admins' emails to send it to. Empty when there's
-- nothing new.
create function public.rr_feedback_take_digest(p_key text)
returns table (
  recipients text[],
  id uuid,
  kind text,
  message text,
  page text,
  sender_name text,
  sender_email text,
  team_name text,
  has_screenshot boolean,
  created_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  expected text;
  admins text[];
begin
  select s.sha256 into expected from public.rr_app_secrets s where s.name = 'feedback_digest';
  if expected is null or p_key is null
     or encode(extensions.digest(p_key, 'sha256'), 'hex') <> expected then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;

  select coalesce(array_agg(u.email::text), array[]::text[]) into admins
  from public.rr_accounts a
  join auth.users u on u.id = a.user_id
  where a.is_site_admin and a.status = 'approved';

  return query
  with taken as (
    update public.rr_feedback f
       set digested_at = now()
     where f.digested_at is null
     returning f.*
  )
  select admins, t.id, t.kind, t.message, t.page,
         acc.full_name, u.email::text, tm.name,
         t.screenshot_path is not null, t.created_at
  from taken t
  left join public.rr_accounts acc on acc.user_id = t.user_id
  left join auth.users u on u.id = t.user_id
  left join public.rr_teams tm on tm.id = t.team_id
  order by t.created_at;
end;
$$;

revoke all on function public.rr_feedback_take_digest(text) from public;
grant execute on function public.rr_feedback_take_digest(text) to anon, authenticated;

-- Site admins: who sent each item (names and emails aren't otherwise
-- readable across accounts).
create function public.rr_admin_feedback_senders()
returns table (user_id uuid, full_name text, email text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.rr_require_site_admin();
  return query
    select distinct f.user_id, a.full_name, u.email::text
    from public.rr_feedback f
    left join public.rr_accounts a on a.user_id = f.user_id
    left join auth.users u on u.id = f.user_id;
end;
$$;
revoke all on function public.rr_admin_feedback_senders() from public, anon;
grant execute on function public.rr_admin_feedback_senders() to authenticated;

-- Service dashboard: a log of what people do in the app (page views, sign-ins,
-- film plays, downloads) and what goes wrong (errors), plus the site-admin
-- report that turns it, and the existing tables, into usage and health numbers.
--
-- People write their own events (RLS: their own user id, a fixed set of
-- kinds, no reading back). The server logs errors with a key (like the
-- feedback digest), since an error may happen with nobody signed in. Only
-- site admins read any of it, through rr_admin_service_stats().
--
-- Shared database: rr_ prefix, no "if not exists".

create table public.rr_events (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  -- Deleting an account deletes its activity.
  user_id uuid default auth.uid() references auth.users (id) on delete cascade,
  kind text not null check (kind in (
    'page_view',     -- a page opened (route has ids replaced by :id)
    'login',         -- signed in (detail.method)
    'film_play',     -- a play or clip picked in film review
    'clip_request',  -- a download cut asked for (detail.reused)
    'film_download', -- a finished cut downloaded
    'client_error',  -- an error in someone's browser
    'server_error'   -- an error on the server (logged with the key)
  )),
  route text check (char_length(route) <= 200),
  team_id uuid,
  game_id uuid,
  -- Per browser tab; a new one after 30 minutes idle.
  session_id text check (char_length(session_id) <= 40),
  device text check (device in ('phone', 'tablet', 'desktop')),
  detail jsonb not null default '{}'::jsonb check (pg_column_size(detail) <= 4000)
);

create index rr_events_at_idx on public.rr_events (at);
create index rr_events_kind_at_idx on public.rr_events (kind, at);
create index rr_events_user_at_idx on public.rr_events (user_id, at);

alter table public.rr_events enable row level security;
revoke all on public.rr_events from public, anon, authenticated;
grant insert (kind, route, team_id, game_id, session_id, device, detail) on public.rr_events to authenticated;

create policy "rr_events: write own activity"
  on public.rr_events for insert to authenticated
  with check (user_id = auth.uid() and kind <> 'server_error');

-- With the service log key: a server-side event (errors, mostly). The user is
-- whoever the server says, when it knows.
create function public.rr_log_server_event(
  p_key text,
  p_kind text,
  p_route text,
  p_detail jsonb,
  p_user uuid default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  expected text;
begin
  select s.sha256 into expected from public.rr_app_secrets s where s.name = 'service_log';
  if expected is null or p_key is null
     or encode(extensions.digest(p_key, 'sha256'), 'hex') <> expected then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  insert into public.rr_events (user_id, kind, route, detail)
  values (
    p_user,
    p_kind,
    left(p_route, 200),
    coalesce(p_detail, '{}'::jsonb)
  );
end;
$$;

revoke all on function public.rr_log_server_event(text, text, text, jsonb, uuid) from public;
grant execute on function public.rr_log_server_event(text, text, text, jsonb, uuid) to anon, authenticated;

-- Site admins: everything the service dashboard shows, for the last p_days
-- days (compared with the p_days before). Days are Pacific time.
create function public.rr_admin_service_stats(p_days integer default 30)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  tz constant text := 'America/Los_Angeles';
  days integer := least(greatest(coalesce(p_days, 30), 7), 365);
  today date := (now() at time zone tz)::date;
  since timestamptz;      -- start of the period
  prev_since timestamptz; -- start of the period before
  -- Enough history for the period before, and for 30-day actives (and the
  -- 30 days before) at the start of the period.
  history_from timestamptz := ((today - greatest(2 * days - 1, days + 28, 59))::timestamp at time zone tz);
  result jsonb;
begin
  perform public.rr_require_site_admin();
  since := ((today - (days - 1))::timestamp at time zone tz);
  prev_since := ((today - (2 * days - 1))::timestamp at time zone tz);

  with
  ev as (
    select e.*, (e.at at time zone tz)::date as day
    from public.rr_events e
    where e.at >= history_from
  ),
  user_days as (
    select distinct day, user_id from ev where user_id is not null
  ),
  series as (
    select d::date as day from generate_series(today - (days - 1), today, interval '1 day') d
  ),
  daily as (
    select
      s.day,
      (select count(*) from user_days u where u.day = s.day) as dau,
      (select count(distinct u.user_id) from user_days u where u.day between s.day - 6 and s.day) as wau,
      (select count(distinct u.user_id) from user_days u where u.day between s.day - 29 and s.day) as mau,
      (select count(*) from ev where ev.day = s.day and ev.kind = 'page_view') as page_views,
      (select count(distinct ev.session_id) from ev where ev.day = s.day and ev.session_id is not null) as sessions,
      (select count(*) from ev where ev.day = s.day and ev.kind = 'login') as logins,
      (select count(*) from ev where ev.day = s.day and ev.kind = 'film_play') as film_plays,
      (select count(*) from ev where ev.day = s.day and ev.kind = 'film_download') as downloads,
      (select count(*) from ev where ev.day = s.day and ev.kind = 'client_error') as client_errors,
      (select count(*) from ev where ev.day = s.day and ev.kind = 'server_error') as server_errors,
      (select count(*) from auth.users au where (au.created_at at time zone tz)::date = s.day) as signups,
      (select count(*) from public.rr_game_audit ga where (ga.at at time zone tz)::date = s.day) as stat_edits
    from series s
  ),
  sessions as (
    select session_id, min(at) as started, max(at) as ended, count(*) filter (where kind = 'page_view') as views
    from ev
    where session_id is not null and at >= since
    group by session_id
  ),
  kinds as (
    select kind,
      count(*) filter (where at >= since) as events,
      count(distinct user_id) filter (where at >= since) as users,
      count(*) filter (where at < since and at >= prev_since) as prev_events,
      count(distinct user_id) filter (where at < since and at >= prev_since) as prev_users
    from ev where at >= prev_since
    group by kind
  ),
  routes as (
    select route,
      count(*) filter (where at >= since) as views,
      count(distinct user_id) filter (where at >= since) as users,
      count(*) filter (where at < since and at >= prev_since) as prev_views,
      count(distinct user_id) filter (where at < since and at >= prev_since) as prev_users,
      -- For counting people per feature (several routes) without double counting.
      coalesce(array_agg(distinct user_id) filter (where at >= since and user_id is not null), '{}') as user_ids,
      coalesce(array_agg(distinct user_id) filter (where at < since and at >= prev_since and user_id is not null), '{}') as prev_user_ids
    from ev where kind = 'page_view' and at >= prev_since and route is not null
    group by route
  ),
  devices as (
    select device,
      count(distinct user_id) as users,
      count(distinct session_id) as sessions
    from ev where at >= since and device is not null
    group by device
  ),
  member_teams as (
    select m.user_id, jsonb_agg(jsonb_build_object('team', t.name, 'role', m.role) order by t.name) as teams
    from public.rr_team_members m join public.rr_teams t on t.id = m.team_id
    group by m.user_id
  ),
  last_seen as (
    select user_id, max(at) as last_active,
      count(distinct (at at time zone tz)::date) filter (where at >= since) as active_days,
      count(*) filter (where at >= since and kind = 'page_view') as page_views,
      count(*) filter (where at >= since and kind = 'film_play') as film_plays,
      count(*) filter (where at >= since and kind = 'film_download') as downloads
    from public.rr_events where user_id is not null
    group by user_id
  ),
  errors as (
    select e.at, e.kind, e.route, e.detail, u.email
    from public.rr_events e left join auth.users u on u.id = e.user_id
    where e.kind in ('client_error', 'server_error') and e.at >= now() - interval '30 days'
  )
  select jsonb_build_object(
    'days', days,
    'generated_at', now(),
    'tracking_since', (select min(at) from public.rr_events),
    'last_event_at', (select max(at) from public.rr_events where kind <> 'server_error'),

    'daily', (select jsonb_agg(to_jsonb(d) order by d.day) from daily d),

    'actives', jsonb_build_object(
      'dau', (select count(distinct user_id) from user_days where day = today),
      'dau_yesterday', (select count(distinct user_id) from user_days where day = today - 1),
      'wau', (select count(distinct user_id) from user_days where day > today - 7),
      'wau_prev', (select count(distinct user_id) from user_days where day between today - 13 and today - 7),
      'mau', (select count(distinct user_id) from user_days where day > today - 30),
      'mau_prev', (select count(distinct user_id) from user_days where day between today - 59 and today - 30),
      'period_users', (select count(distinct user_id) from user_days where day > today - days),
      'prev_period_users', (select count(distinct user_id) from user_days where day between today - (2 * days - 1) and today - days)
    ),

    'accounts', jsonb_build_object(
      'approved', (select count(*) from public.rr_accounts where status = 'approved'),
      'pending', (select count(*) from public.rr_accounts where status = 'pending'),
      'suspended', (select count(*) from public.rr_accounts where status in ('suspended', 'rejected')),
      'new_in_period', (select count(*) from auth.users where created_at >= since),
      'new_prev_period', (select count(*) from auth.users where created_at >= prev_since and created_at < since),
      'signed_in_30d', (select count(*) from auth.users where last_sign_in_at >= now() - interval '30 days'),
      'never_signed_in', (select count(*) from public.rr_accounts a join auth.users u on u.id = a.user_id
                          where a.status = 'approved' and u.last_sign_in_at is null),
      'unconfirmed', (select coalesce(jsonb_agg(jsonb_build_object(
                          'email', u.email, 'created_at', u.created_at, 'sent_at', u.confirmation_sent_at)
                          order by u.created_at desc), '[]'::jsonb)
                       from auth.users u
                       where u.email_confirmed_at is null and u.created_at >= now() - interval '30 days')
    ),

    'sessions', jsonb_build_object(
      'count', (select count(*) from sessions),
      'median_minutes', (select percentile_cont(0.5) within group (order by extract(epoch from ended - started) / 60) from sessions),
      'avg_views', (select avg(views) from sessions)
    ),

    'kinds', (select coalesce(jsonb_object_agg(kind, jsonb_build_object(
                'events', events, 'users', users, 'prev_events', prev_events, 'prev_users', prev_users)), '{}'::jsonb)
              from kinds),
    'routes', (select coalesce(jsonb_agg(to_jsonb(r) order by r.views desc), '[]'::jsonb) from routes r),
    'devices', (select coalesce(jsonb_agg(to_jsonb(d) order by d.users desc), '[]'::jsonb) from devices d),
    'installed_users', (select count(distinct user_id) from ev
                        where at >= since and kind = 'page_view' and (detail ->> 'installed') = 'true'),

    'work', jsonb_build_object(
      'stat_edits', (select count(*) from public.rr_game_audit where at >= since),
      'stat_edits_prev', (select count(*) from public.rr_game_audit where at >= prev_since and at < since),
      'scorers', (select count(distinct actor_id) from public.rr_game_audit where at >= since),
      'games_created', (select count(*) from public.rr_games where created_at >= since),
      'games_created_prev', (select count(*) from public.rr_games where created_at >= prev_since and created_at < since),
      'cameras_added', (select count(*) from public.rr_film_cameras where created_at >= since),
      'cuts_made', (select count(*) from public.rr_film_exports where created_at >= since),
      'feedback', (select count(*) from public.rr_feedback where created_at >= since),
      'feedback_open', (select count(*) from public.rr_feedback where status in ('new', 'planned'))
    ),

    'teams', (select coalesce(jsonb_agg(x order by x.active_users desc, x.name), '[]'::jsonb) from (
      select t.id, t.name,
        (select count(*) from public.rr_team_members m where m.team_id = t.id and m.role <> 'fan') as members,
        (select count(*) from public.rr_team_members m where m.team_id = t.id and m.role = 'fan') as fans,
        (select count(distinct m.user_id) from public.rr_team_members m
           join user_days u on u.user_id = m.user_id and u.day > today - days
           where m.team_id = t.id) as active_users,
        (select count(*) from ev where ev.team_id = t.id and ev.kind = 'page_view' and ev.at >= since) as page_views,
        (select count(*) from ev where ev.team_id = t.id and ev.kind = 'film_play' and ev.at >= since) as film_plays,
        (select max(ev.at) from ev where ev.team_id = t.id) as last_active
      from public.rr_teams t
    ) x),

    'users', (select coalesce(jsonb_agg(x order by x.last_active desc nulls last, x.email), '[]'::jsonb) from (
      select a.user_id, a.full_name as name, u.email, a.status, a.is_site_admin,
        u.last_sign_in_at, l.last_active,
        coalesce(l.active_days, 0) as active_days,
        coalesce(l.page_views, 0) as page_views,
        coalesce(l.film_plays, 0) as film_plays,
        coalesce(l.downloads, 0) as downloads,
        coalesce(mt.teams, '[]'::jsonb) as teams
      from public.rr_accounts a
      join auth.users u on u.id = a.user_id
      left join last_seen l on l.user_id = a.user_id
      left join member_teams mt on mt.user_id = a.user_id
      where a.status in ('approved', 'pending')
    ) x),

    'health', jsonb_build_object(
      'errors_24h', (select count(*) from errors where at >= now() - interval '24 hours'),
      'errors_7d', (select count(*) from errors where at >= now() - interval '7 days'),
      'errors_prev_7d', (select count(*) from errors where at < now() - interval '7 days' and at >= now() - interval '14 days'),
      'top_errors', (select coalesce(jsonb_agg(x order by x.count desc, x.last_seen desc), '[]'::jsonb) from (
          select kind, left(coalesce(detail ->> 'message', '(no message)'), 300) as message,
            count(*) as count, count(distinct email) as users, max(at) as last_seen,
            (array_agg(route order by at desc))[1] as route
          from errors where at >= now() - interval '7 days'
          group by 1, 2 order by 3 desc limit 10) x),
      'recent_errors', (select coalesce(jsonb_agg(x order by x.at desc), '[]'::jsonb) from (
          select at, kind, route, email, left(coalesce(detail ->> 'message', ''), 500) as message,
            left(coalesce(detail ->> 'where', ''), 200) as source
          from errors order by at desc limit 25) x),

      'exports', (select jsonb_build_object(
          'total', count(*),
          'ready', count(*) filter (where status = 'ready'),
          'failed', count(*) filter (where status = 'failed'),
          'running', count(*) filter (where status in ('queued', 'processing')),
          'stuck', count(*) filter (where status in ('queued', 'processing') and updated_at < now() - interval '30 minutes'),
          'p50_seconds', percentile_cont(0.5) within group (order by extract(epoch from updated_at - created_at))
                           filter (where status = 'ready'),
          'p90_seconds', percentile_cont(0.9) within group (order by extract(epoch from updated_at - created_at))
                           filter (where status = 'ready'))
        from public.rr_film_exports where created_at >= since),

      'cameras', (select jsonb_build_object(
          'total', count(*),
          'ready', count(*) filter (where status = 'ready'),
          'failed', count(*) filter (where status = 'failed'),
          'running', count(*) filter (where status in ('queued', 'importing', 'processing')),
          'stuck', count(*) filter (where status in ('queued', 'importing', 'processing') and updated_at < now() - interval '1 hour'))
        from public.rr_film_cameras),
      'failed_cameras', (select coalesce(jsonb_agg(x order by x.updated_at desc), '[]'::jsonb) from (
          select c.name, c.error, c.updated_at, t.name as team, g.opponent_name as opponent, g.game_date
          from public.rr_film_cameras c
          join public.rr_games g on g.id = c.game_id
          join public.rr_teams t on t.id = c.team_id
          where c.status = 'failed' or (c.status in ('queued', 'importing', 'processing') and c.updated_at < now() - interval '1 hour')
          order by c.updated_at desc limit 10) x),

      'inboxes', (select jsonb_build_object(
          'active', count(*),
          'oldest_check', min(last_checked_at),
          'errors', coalesce(jsonb_agg(jsonb_build_object('folder', folder_name, 'error', last_error))
                              filter (where last_error is not null), '[]'::jsonb))
        from public.rr_film_inboxes where active),
      'watches', (select jsonb_build_object(
          'active', count(*),
          'oldest_check', min(last_checked_at),
          'errors', count(*) filter (where last_error is not null))
        from public.rr_film_watches where active and expires_at > now())
    )
  ) into result;

  return result;
end;
$$;

revoke all on function public.rr_admin_service_stats(integer) from public, anon;
grant execute on function public.rr_admin_service_stats(integer) to authenticated;

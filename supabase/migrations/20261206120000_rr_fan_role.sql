-- Fan: a team role for people who follow a team they aren't part of (e.g. JV
-- families following Varsity). Fans see what parents see (games, stats,
-- roster, player pages) and can watch and download film; they can't link to
-- players ("My players" is for the team's own parents and players).
--
-- Team data is gated on membership (rr_is_team_member), so fans get read
-- access without policy changes. Only the role lists below name roles.
--
-- Anyone on a team at a school can follow the school's other teams
-- themselves (rr_follow_team); admins and coaches can also add fans, and
-- site admins can assign the role from /admin.
--
-- Shared database: rr_ prefix, no "if not exists".

alter table public.rr_team_members drop constraint rr_team_members_role_check;
alter table public.rr_team_members add constraint rr_team_members_role_check
  check (role in ('admin', 'coach', 'stat_keeper', 'player', 'parent', 'fan'));

alter table public.rr_team_invites drop constraint rr_team_invites_role_check;
alter table public.rr_team_invites add constraint rr_team_invites_role_check
  check (role in ('admin', 'coach', 'stat_keeper', 'player', 'parent', 'fan'));

-- School and athlete names: fans read them like other members.
drop policy "rr_schools: owner or members read" on public.rr_schools;
create policy "rr_schools: owner or members read"
  on public.rr_schools for select to authenticated
  using (
    (owner_id = auth.uid() and public.rr_account_active())
    or public.rr_school_access(id, array['admin', 'coach', 'stat_keeper', 'player', 'parent', 'fan'])
  );

drop policy "rr_athletes: members read" on public.rr_athletes;
create policy "rr_athletes: members read"
  on public.rr_athletes for select to authenticated
  using (
    public.rr_school_access(school_id, array['admin', 'coach', 'stat_keeper', 'player', 'parent', 'fan'])
  );

create or replace function public.rr_admin_set_team_role(p_user uuid, p_team uuid, p_role text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.rr_require_site_admin();
  if p_role not in ('admin', 'coach', 'stat_keeper', 'player', 'parent', 'fan') then
    raise exception 'Unknown role.' using errcode = '22023';
  end if;
  if not exists (select 1 from public.rr_accounts where user_id = p_user) then
    raise exception 'Account not found.' using errcode = 'P0002';
  end if;
  insert into public.rr_team_members (team_id, user_id, role)
  values (p_team, p_user, p_role)
  on conflict (team_id, user_id) do update set role = excluded.role;
end;
$$;

-- ---------- self-follow ----------

-- Teams the caller can follow: other teams at a school where they're on a
-- team (as anything but a fan).
create function public.rr_followable_teams()
returns table (team_id uuid, team_name text, school_name text)
language sql
stable
security definer
set search_path = ''
as $$
  select distinct t.id, t.name, s.name
  from public.rr_team_members m
  join public.rr_teams mine on mine.id = m.team_id
  join public.rr_teams t on t.school_id = mine.school_id and t.id <> mine.id
  join public.rr_schools s on s.id = t.school_id
  where m.user_id = auth.uid()
    and m.role <> 'fan'
    and mine.school_id is not null
    and public.rr_account_active()
    and not exists (
      select 1 from public.rr_team_members x where x.team_id = t.id and x.user_id = auth.uid()
    )
  order by s.name, t.name;
$$;

-- Become a fan of a team at your school. Does nothing if you're already on it.
create function public.rr_follow_team(p_team uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.rr_account_active() then
    raise exception 'Your account isn''t approved.' using errcode = '42501';
  end if;
  if not exists (
    select 1
    from public.rr_teams t
    join public.rr_teams mine on mine.school_id = t.school_id and mine.id <> t.id
    join public.rr_team_members m on m.team_id = mine.id
    where t.id = p_team
      and t.school_id is not null
      and m.user_id = auth.uid()
      and m.role <> 'fan'
  ) then
    raise exception 'You can only follow teams at your own school.' using errcode = '42501';
  end if;
  insert into public.rr_team_members (team_id, user_id, role)
  values (p_team, auth.uid(), 'fan')
  on conflict (team_id, user_id) do nothing;
end;
$$;

revoke all on function public.rr_followable_teams() from public, anon;
revoke all on function public.rr_follow_team(uuid) from public, anon;
grant execute on function public.rr_followable_teams() to authenticated;
grant execute on function public.rr_follow_team(uuid) to authenticated;

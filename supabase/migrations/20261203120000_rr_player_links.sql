-- "My player": links a team member's account to a roster entry.
--
-- relation 'parent' = the member's child; 'self' = the member is this player.
-- A parent or player asks for the link (status 'pending') and an admin or
-- coach approves it; admins and coaches can also link anyone on the team
-- directly (status 'approved'). Links only personalize the app (a "My player"
-- shortcut); they don't change what anyone can see.
--
-- Links are to one roster entry (one team, one season). The app follows the
-- entry's athlete (rr_players.athlete_id) to the same person on the school's
-- other teams and seasons, so a link carries over once teams share a school.
--
-- Shared database: rr_ prefix, no "if not exists".

create table public.rr_player_links (
  id uuid primary key default gen_random_uuid(),
  player_id uuid not null references public.rr_players(id) on delete cascade,
  -- Copied from the roster entry by trigger so policies don't need a join.
  team_id uuid not null references public.rr_teams(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  relation text not null default 'parent' check (relation in ('parent', 'self')),
  status text not null default 'pending' check (status in ('pending', 'approved')),
  requested_by uuid default auth.uid() references auth.users(id) on delete set null,
  approved_by uuid references auth.users(id) on delete set null,
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  constraint rr_player_links_player_user_key unique (player_id, user_id)
);

create index rr_player_links_user_idx on public.rr_player_links (user_id);
create index rr_player_links_team_idx on public.rr_player_links (team_id);

create function public.rr_player_links_sync()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    select p.team_id into new.team_id from public.rr_players p where p.id = new.player_id;
    if new.team_id is null then
      raise exception 'Player % not found', new.player_id;
    end if;
    if not exists (
      select 1 from public.rr_team_members m where m.team_id = new.team_id and m.user_id = new.user_id
    ) then
      raise exception 'That account isn''t on this team';
    end if;
  else
    -- Only the status changes after creation.
    new.player_id := old.player_id;
    new.team_id := old.team_id;
    new.user_id := old.user_id;
    new.relation := old.relation;
    new.requested_by := old.requested_by;
  end if;
  if new.status = 'approved' and (tg_op = 'INSERT' or old.status <> 'approved') then
    new.approved_by := auth.uid();
    new.approved_at := now();
  elsif new.status = 'pending' then
    new.approved_by := null;
    new.approved_at := null;
  end if;
  return new;
end;
$$;
revoke all on function public.rr_player_links_sync() from public, anon, authenticated;

create trigger rr_player_links_sync
  before insert or update on public.rr_player_links
  for each row execute function public.rr_player_links_sync();

alter table public.rr_player_links enable row level security;

-- You see your own links; admins and coaches see the team's.
create policy "rr_player_links: own or staff read"
  on public.rr_player_links for select to authenticated
  using (
    (user_id = auth.uid() and public.rr_is_team_member(team_id))
    or public.rr_has_team_role(team_id, array['admin', 'coach'])
  );

-- Parents and players ask for their own link; admins and coaches link anyone.
create policy "rr_player_links: request own or staff add"
  on public.rr_player_links for insert to authenticated
  with check (
    (user_id = auth.uid() and status = 'pending'
      and public.rr_has_team_role(team_id, array['parent', 'player']))
    or public.rr_has_team_role(team_id, array['admin', 'coach'])
  );

-- Only admins and coaches approve.
create policy "rr_player_links: staff approve"
  on public.rr_player_links for update to authenticated
  using (public.rr_has_team_role(team_id, array['admin', 'coach']))
  with check (public.rr_has_team_role(team_id, array['admin', 'coach']));

-- You can drop your own link; admins and coaches can drop any.
create policy "rr_player_links: own or staff delete"
  on public.rr_player_links for delete to authenticated
  using (
    user_id = auth.uid()
    or public.rr_has_team_role(team_id, array['admin', 'coach'])
  );

revoke insert, update, delete on public.rr_player_links from anon, authenticated;
grant insert (player_id, user_id, relation, status) on public.rr_player_links to authenticated;
grant update (status) on public.rr_player_links to authenticated;
grant delete on public.rr_player_links to authenticated;

-- Leaving the team (or being removed) drops that account's links.
create function public.rr_player_links_member_gone()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.rr_player_links l where l.team_id = old.team_id and l.user_id = old.user_id;
  return old;
end;
$$;
revoke all on function public.rr_player_links_member_gone() from public, anon, authenticated;

create trigger rr_player_links_member_gone
  after delete on public.rr_team_members
  for each row execute function public.rr_player_links_member_gone();

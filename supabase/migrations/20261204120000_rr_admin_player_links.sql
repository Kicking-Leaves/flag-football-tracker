-- Site admin: link accounts to players from the Site admin page, so a parent
-- can be tied to their child while their account is being approved.
--
-- Site admins aren't necessarily on every team, so the rr_player_links
-- policies (team admins and coaches) don't let them in. These functions check
-- rr_require_site_admin() instead. Links made here are approved right away.
--
-- Shared database: rr_ prefix, no "if not exists".

-- Each team's current roster: active players in the active season (or the
-- newest season when none is marked active).
create function public.rr_admin_team_rosters()
returns table (team_id uuid, player_id uuid, name text, number text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.rr_require_site_admin();
  return query
    select p.team_id, p.id, p.name, p.number
    from public.rr_players p
    join lateral (
      select s.id from public.rr_seasons s
      where s.team_id = p.team_id
      order by s.is_active desc, s.created_at desc
      limit 1
    ) cur on cur.id = p.season_id
    where p.active
    order by p.team_id, nullif(regexp_replace(p.number, '\D', '', 'g'), '')::int nulls last, p.name;
end;
$$;

-- Every player link, for the accounts list.
create function public.rr_admin_player_links()
returns table (id uuid, user_id uuid, team_id uuid, player_id uuid, relation text, status text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.rr_require_site_admin();
  return query
    select l.id, l.user_id, l.team_id, l.player_id, l.relation, l.status
    from public.rr_player_links l
    order by l.created_at;
end;
$$;

-- Link (or approve an existing request). The account must be on the
-- player's team; rr_player_links_sync checks that.
create function public.rr_admin_link_player(p_user uuid, p_player uuid, p_relation text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.rr_require_site_admin();
  if p_relation not in ('parent', 'self') then
    raise exception 'Unknown relation.' using errcode = '22023';
  end if;
  insert into public.rr_player_links (player_id, user_id, relation, status)
  values (p_player, p_user, p_relation, 'approved')
  on conflict (player_id, user_id) do update set status = 'approved';
end;
$$;

create function public.rr_admin_unlink_player(p_link uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.rr_require_site_admin();
  delete from public.rr_player_links where id = p_link;
end;
$$;

revoke all on function public.rr_admin_team_rosters() from public, anon;
revoke all on function public.rr_admin_player_links() from public, anon;
revoke all on function public.rr_admin_link_player(uuid, uuid, text) from public, anon;
revoke all on function public.rr_admin_unlink_player(uuid) from public, anon;
grant execute on function public.rr_admin_team_rosters() to authenticated;
grant execute on function public.rr_admin_player_links() to authenticated;
grant execute on function public.rr_admin_link_player(uuid, uuid, text) to authenticated;
grant execute on function public.rr_admin_unlink_player(uuid) to authenticated;

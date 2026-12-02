-- Keep player names and numbers inside games in step with the roster.
--
-- A game's game_data keeps a copy of each player's name and number (roster
-- and playerStats, keyed by roster id). Plays reference players by id, so
-- they never go stale, but the copies did when a coach renamed or renumbered
-- someone: old labels on the game's stats, film and exports, and the player
-- page's career totals (matched by name and number) lost those games.
--
-- 1. Every save of a game refreshes the copies from rr_players. This also
--    covers a scorer whose open game screen still has the old name: their
--    next save can't put it back.
-- 2. Renaming or renumbering a roster entry re-saves that team's games that
--    include the player, without bumping updated_at (the stream scoreboard
--    uses it to pick a recently finished game).

create function public.rr_games_player_names()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  gd jsonb := new.game_data;
  r record;
begin
  if gd is null or jsonb_typeof(gd) <> 'object' then
    return new;
  end if;

  if jsonb_typeof(gd -> 'playerStats') = 'object' then
    for r in
      select p.id::text as pid, p.name, p.number
      from public.rr_players p
      where p.team_id = new.team_id and (gd -> 'playerStats') ? p.id::text
    loop
      gd := jsonb_set(gd, array['playerStats', r.pid, 'name'], to_jsonb(r.name));
      gd := jsonb_set(gd, array['playerStats', r.pid, 'number'], to_jsonb(r.number));
    end loop;
  end if;

  if jsonb_typeof(gd -> 'roster') = 'array' then
    gd := jsonb_set(gd, '{roster}', (
      select coalesce(jsonb_agg(
               case when p.id is null then x.e
                    else x.e || jsonb_build_object('name', p.name, 'number', p.number) end
               order by x.ord), '[]'::jsonb)
      from jsonb_array_elements(gd -> 'roster') with ordinality as x(e, ord)
      left join public.rr_players p on p.id::text = x.e ->> 'id' and p.team_id = new.team_id
    ));
  end if;

  new.game_data := gd;
  -- A rename re-saves games behind the scenes; keep their updated_at.
  if tg_op = 'UPDATE' and current_setting('rr.syncing_player_names', true) = 'on' then
    new.updated_at := old.updated_at;
  end if;
  return new;
end;
$$;
revoke all on function public.rr_games_player_names() from public, anon, authenticated;

-- Runs after games_updated_at (triggers fire in name order), so the
-- updated_at it keeps isn't overwritten.
create trigger rr_games_player_names
  before insert or update of game_data on public.rr_games
  for each row execute function public.rr_games_player_names();

create function public.rr_players_sync_game_names()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform set_config('rr.syncing_player_names', 'on', true);
  update public.rr_games g
     set game_data = g.game_data
   where g.team_id = new.team_id
     and (g.game_data -> 'playerStats') ? new.id::text;
  perform set_config('rr.syncing_player_names', 'off', true);
  return null;
end;
$$;
revoke all on function public.rr_players_sync_game_names() from public, anon, authenticated;

create trigger rr_players_sync_game_names
  after update of name, number on public.rr_players
  for each row
  when (old.name is distinct from new.name or old.number is distinct from new.number)
  execute function public.rr_players_sync_game_names();

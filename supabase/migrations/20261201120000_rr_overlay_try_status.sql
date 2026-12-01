-- Scoreboard: "TOUCHDOWN" until the try is logged, then the try's result
-- ("2-PT TRY: GOOD") for 5 seconds before the next possession's down.
--
-- Adds five columns to rr_get_overlay_scoreboard; the return type changes,
-- so the function is dropped and recreated with the same grants.

drop function public.rr_get_overlay_scoreboard(uuid);

create function public.rr_get_overlay_scoreboard(p_token uuid)
returns table (
  team_name                text,
  opponent_name            text,
  team_score               int,
  opponent_score           int,
  possession               text,
  half                     text,
  overtime_round           int,
  down                     int,
  yards_to_go              int,
  line_of_scrimmage        int,
  first_down_target        int,
  completed                boolean,
  awaiting_ot_conversion   boolean,
  has_game                 boolean,
  awaiting_try             boolean,
  last_try_attempt         int,
  last_try_success         boolean,
  last_try_overtime        boolean,
  last_try_remaining_ms    int
)
language plpgsql
security definer
stable
set search_path = ''
as $$
declare
  v_team_id uuid;
  v_team_name text;
  v_game public.rr_games%rowtype;
  v_last jsonb;
  v_awaiting_try boolean := false;
  v_try boolean := false;
  v_try_at timestamptz;
begin
  -- A game's own link.
  select g.* into v_game from public.rr_games g where g.overlay_token = p_token;
  if found then
    v_team_id := v_game.team_id;
  else
    -- A team link: follow the game being scored.
    select t.id into v_team_id from public.rr_teams t where t.overlay_token = p_token;
    if v_team_id is null then
      return;
    end if;
    select g.* into v_game
      from public.rr_games g
     where g.team_id = v_team_id
       and (g.status = 'in_progress'
            or (g.status = 'completed' and g.updated_at > now() - interval '6 hours'))
     order by (g.status = 'in_progress') desc, g.updated_at desc
     limit 1;
  end if;

  select t.name into v_team_name from public.rr_teams t where t.id = v_team_id;

  if v_game.id is null then
    return query select v_team_name, null::text, 0, 0, null::text, null::text, 0, 1, 0, 0, 0, false, false, false,
      false, null::int, null::boolean, null::boolean, 0;
    return;
  end if;

  -- The latest entry other than a manual score change (lastScoringCheckEntry
  -- in src/lib/game-engine.ts). A touchdown there is waiting for its try
  -- (awaitingPointAfter); a try there shows its result for 5 seconds.
  select x.e into v_last
    from jsonb_array_elements(coalesce(v_game.game_data -> 'plays', '[]'::jsonb)) with ordinality as x(e, i)
   where x.e ->> 'playType' is distinct from 'score_adjustment'
   order by x.i desc
   limit 1;

  if v_last is not null then
    v_awaiting_try :=
      not coalesce((v_game.game_data ->> 'completed')::boolean, false)
      and not coalesce((v_game.game_data ->> 'isOvertime')::boolean, false)
      and v_last ->> 'playType' not in ('half_end', 'overtime_start', 'score_adjustment')
      and (coalesce((v_last ->> 'touchdown')::boolean, false)
           or coalesce((v_last ->> 'interceptionReturnTD')::boolean, false))
      and not coalesce((v_last ->> 'isPointAfter')::boolean, false)
      and not coalesce((v_last ->> 'isOvertimeConversion')::boolean, false);
    v_try := v_last ->> 'playType' = 'point_after';
    if v_try then
      -- The scorer's clock; fall back to the last save.
      begin
        v_try_at := (v_last ->> 'recordedAt')::timestamptz;
      exception when others then
        v_try_at := null;
      end;
      v_try_at := coalesce(v_try_at, v_game.updated_at);
    end if;
  end if;

  return query select
    v_team_name,
    v_game.opponent_name,
    coalesce((v_game.game_data -> 'score' ->> 'team')::int, 0),
    coalesce((v_game.game_data -> 'score' ->> 'opponent')::int, 0),
    v_game.game_data ->> 'possession',
    v_game.game_data ->> 'half',
    coalesce((v_game.game_data ->> 'overtimeRound')::int, 0),
    coalesce((v_game.game_data ->> 'down')::int, 1),
    coalesce((v_game.game_data ->> 'yardsToGo')::int, 0),
    coalesce((v_game.game_data ->> 'lineOfScrimmage')::int, 0),
    coalesce((v_game.game_data ->> 'firstDownTarget')::int, 0),
    coalesce((v_game.game_data ->> 'completed')::boolean, false),
    coalesce((v_game.game_data ->> 'awaitingOvertimeConversion')::boolean, false),
    true,
    v_awaiting_try,
    case when v_try then coalesce((v_last ->> 'attempt')::int, 1) end,
    case when v_try then coalesce((v_last ->> 'success')::boolean, false) end,
    case when v_try then coalesce((v_last ->> 'isOvertimeConversion')::boolean, false) end,
    case when v_try
      then greatest(0, least(5000, 5000 - (extract(epoch from (now() - v_try_at)) * 1000)::int))
      else 0 end;
end;
$$;

revoke all on function public.rr_get_overlay_scoreboard(uuid) from public;
grant execute on function public.rr_get_overlay_scoreboard(uuid) to anon, authenticated;

-- Jamboree: a preseason exhibition, treated like a scrimmage (stats don't
-- count toward the season or the record). The app decides what counts; the
-- database only limits the allowed values.

alter table public.rr_games
  drop constraint rr_games_game_type_check,
  add constraint rr_games_game_type_check
    check (game_type in ('scrimmage', 'jamboree', 'regular', 'postseason'));

-- docker compose exec -T db-fixture psql -U northslate -d northslate_fixture < tests/schema.sql
\set ON_ERROR_STOP on
BEGIN;
DO $$
DECLARE
  home_team uuid := gen_random_uuid();
  away_team uuid := gen_random_uuid();
  other_team uuid := gen_random_uuid();
  player uuid := gen_random_uuid();
  game uuid := gen_random_uuid();
  batch uuid := gen_random_uuid();
BEGIN
  IF current_database() <> 'northslate_fixture' THEN
    RAISE EXCEPTION 'Expected the fixture database';
  END IF;
  INSERT INTO teams (id, league, name, abbr) VALUES
    (home_team, 'nfl', 'Home', 'MIN'), (away_team, 'nfl', 'Away', 'DAL'),
    (other_team, 'nfl', 'Other', 'OTH');
  BEGIN
    INSERT INTO featured_teams (league, team_id, slug, label, sort_order)
    VALUES ('nhl', home_team, home_team::text, 'Home', 0);
    RAISE EXCEPTION 'Accepted cross-league membership';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
  INSERT INTO players (id, league, name) VALUES (player, 'nfl', 'Receiver');
  INSERT INTO imports (id, league, provider, dataset, mode, requested_from, requested_to, status)
  VALUES (batch, 'nfl', 'synthetic', 'test', 'fixture', current_date, current_date, 'complete');
  BEGIN
    UPDATE imports SET mode = 'public' WHERE id = batch;
    RAISE EXCEPTION 'Accepted live import in fixture database';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  INSERT INTO games (id, league, season, phase, home_id, away_id, league_date, venue, status, schedule_revision)
  VALUES (game, 'nfl', 2026, 'regular', home_team, away_team, current_date, 'home', 'final', 1);
  INSERT INTO game_versions (league, batch_id, observed_at, game_id, revision, league_date,
    venue, status, schedule_revision, final_at, home_score, away_score)
  VALUES ('nfl', batch, now(), game, 1, current_date, 'home', 'final', 1, now(), 17, 17);
  UPDATE games SET result_revision = 1 WHERE id = game;
  BEGIN
    UPDATE games SET result_revision = 2 WHERE id = game;
    RAISE EXCEPTION 'Accepted missing result revision';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
  BEGIN
    UPDATE game_versions SET away_score = NULL WHERE game_id = game;
    RAISE EXCEPTION 'Accepted incomplete final';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  INSERT INTO player_games (league, batch_id, observed_at, game_id, player_id, team_id,
    opponent_id, revision, targets, receiving_yards)
  VALUES ('nfl', batch, now(), game, player, away_team, home_team, 1, 3, -2);
  BEGIN
    UPDATE player_games SET opponent_id = other_team WHERE game_id = game;
    RAISE EXCEPTION 'Accepted unrelated opponent';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO player_games (league, batch_id, observed_at, game_id, player_id, team_id, opponent_id, revision)
    VALUES ('nfl', batch, now(), game, player, away_team, home_team, 2);
    RAISE EXCEPTION 'Accepted two current lines';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  INSERT INTO forecasts (league, game_id, schedule_revision, model, cutoff, home_rating,
    away_rating, bonus, home, away, tie, input_hash, locked_at)
  VALUES ('nfl', game, 1, 'test', now(), 1500, 1500, 45, 0.55, 0.445, 0.005, 'first', now()),
         ('nfl', game, 1, 'test', now(), 1500, 1500, 45, 0.55, 0.445, 0.005, 'second', NULL);
  BEGIN
    UPDATE forecasts SET home = 0.6 WHERE game_id = game;
    RAISE EXCEPTION 'Accepted invalid probability total';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    UPDATE forecasts SET locked_at = now() WHERE game_id = game AND locked_at IS NULL;
    RAISE EXCEPTION 'Accepted two valid locks';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO published_previews VALUES (game, 99);
    RAISE EXCEPTION 'Published missing revision';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
END $$;
ROLLBACK;

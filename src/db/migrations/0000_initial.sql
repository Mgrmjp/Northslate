CREATE TYPE "public"."game_status" AS ENUM('scheduled', 'tbd', 'postponed', 'in_progress', 'final', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."league" AS ENUM('nhl', 'nba', 'nfl');--> statement-breakpoint
CREATE TYPE "public"."venue" AS ENUM('home', 'neutral', 'unknown');--> statement-breakpoint
CREATE TABLE "coverage" (
	"batch_id" uuid NOT NULL,
	"complete_from" date NOT NULL,
	"complete_to" date NOT NULL,
	"verified_at" timestamp with time zone NOT NULL,
	CONSTRAINT "coverage_batch_id_complete_from_pk" PRIMARY KEY("batch_id","complete_from"),
	CONSTRAINT "complete_range" CHECK ("coverage"."complete_from" <= "coverage"."complete_to")
);
--> statement-breakpoint
CREATE TABLE "evaluations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"league" "league" NOT NULL,
	"model" text NOT NULL,
	"from_date" date NOT NULL,
	"to_date" date NOT NULL,
	"reconstructed" boolean NOT NULL,
	"eligible" integer NOT NULL,
	"predicted" integer NOT NULL,
	"scores" jsonb NOT NULL,
	"baselines" jsonb NOT NULL,
	"bins" jsonb NOT NULL,
	"run_at" timestamp with time zone NOT NULL,
	CONSTRAINT "evaluation_range" CHECK (from_date <= to_date and predicted between 0 and eligible)
);
--> statement-breakpoint
CREATE TABLE "evidence" (
	"game_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"fact_key" text NOT NULL,
	"rule_version" text NOT NULL,
	"game_revisions" jsonb NOT NULL,
	"line_revisions" jsonb NOT NULL,
	"values" jsonb NOT NULL,
	"denominators" jsonb NOT NULL,
	"attribution" jsonb NOT NULL,
	CONSTRAINT "evidence_game_id_revision_fact_key_pk" PRIMARY KEY("game_id","revision","fact_key")
);
--> statement-breakpoint
CREATE TABLE "featured_teams" (
	"league" "league" NOT NULL,
	"team_id" uuid NOT NULL,
	"slug" text NOT NULL,
	"label" text NOT NULL,
	"sort_order" integer NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	CONSTRAINT "featured_teams_league_team_id_pk" PRIMARY KEY("league","team_id"),
	CONSTRAINT "featured_teams_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "forecasts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"league" "league" NOT NULL,
	"game_id" uuid NOT NULL,
	"schedule_revision" integer NOT NULL,
	"model" text NOT NULL,
	"cutoff" timestamp with time zone NOT NULL,
	"home_rating" double precision NOT NULL,
	"away_rating" double precision NOT NULL,
	"bonus" double precision NOT NULL,
	"home" double precision NOT NULL,
	"away" double precision NOT NULL,
	"tie" double precision NOT NULL,
	"input_hash" text NOT NULL,
	"locked_at" timestamp with time zone,
	"invalidation_reason" text,
	CONSTRAINT "forecasts_game_id_id_unique" UNIQUE("game_id","id"),
	CONSTRAINT "valid_probabilities" CHECK (home between 0 and 1 and away between 0 and 1 and tie between 0 and 1
    and abs(home + away + tie - 1) <= 1e-9 and (league = 'nfl' or tie = 0))
);
--> statement-breakpoint
CREATE TABLE "game_versions" (
	"league" "league" NOT NULL,
	"batch_id" uuid NOT NULL,
	"observed_at" timestamp with time zone NOT NULL,
	"game_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"league_date" date NOT NULL,
	"starts_at" timestamp with time zone,
	"venue" "venue" NOT NULL,
	"status" "game_status" NOT NULL,
	"schedule_revision" integer NOT NULL,
	"final_at" timestamp with time zone,
	"home_score" integer,
	"away_score" integer,
	"finish_type" text,
	CONSTRAINT "game_versions_game_id_revision_pk" PRIMARY KEY("game_id","revision"),
	CONSTRAINT "nonnegative_scores" CHECK (home_score >= 0 and away_score >= 0),
	CONSTRAINT "complete_final" CHECK (status <> 'final' or (final_at is not null and
    home_score is not null and away_score is not null and (league = 'nfl' or home_score <> away_score)))
);
--> statement-breakpoint
CREATE TABLE "games" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"league" "league" NOT NULL,
	"season" integer NOT NULL,
	"phase" text NOT NULL,
	"home_id" uuid NOT NULL,
	"away_id" uuid NOT NULL,
	"league_date" date NOT NULL,
	"starts_at" timestamp with time zone,
	"venue" "venue" NOT NULL,
	"status" "game_status" NOT NULL,
	"schedule_revision" integer NOT NULL,
	"result_revision" integer,
	"team_low" uuid GENERATED ALWAYS AS (least(home_id, away_id)) STORED,
	"team_high" uuid GENERATED ALWAYS AS (greatest(home_id, away_id)) STORED,
	CONSTRAINT "games_league_id_unique" UNIQUE("league","id"),
	CONSTRAINT "games_league_id_team_low_team_high_unique" UNIQUE("league","id","team_low","team_high"),
	CONSTRAINT "distinct_teams" CHECK ("games"."home_id" <> "games"."away_id")
);
--> statement-breakpoint
CREATE TABLE "imports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"league" "league" NOT NULL,
	"provider" text NOT NULL,
	"dataset" text NOT NULL,
	"mode" text NOT NULL,
	"requested_from" date NOT NULL,
	"requested_to" date NOT NULL,
	"cursor" text,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"checksum" text,
	"row_count" integer,
	"status" text NOT NULL,
	"errors" jsonb,
	"remaining_quota" integer,
	CONSTRAINT "imports_league_id_unique" UNIQUE("league","id"),
	CONSTRAINT "requested_range" CHECK ("imports"."requested_from" <= "imports"."requested_to"),
	CONSTRAINT "import_mode" CHECK ("imports"."mode" in ('fixture', 'private', 'public'))
);
--> statement-breakpoint
CREATE TABLE "player_games" (
	"league" "league" NOT NULL,
	"batch_id" uuid NOT NULL,
	"observed_at" timestamp with time zone NOT NULL,
	"game_id" uuid NOT NULL,
	"player_id" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	"opponent_id" uuid NOT NULL,
	"team_low" uuid GENERATED ALWAYS AS (least(team_id, opponent_id)) STORED,
	"team_high" uuid GENERATED ALWAYS AS (greatest(team_id, opponent_id)) STORED,
	"revision" integer NOT NULL,
	"current" boolean DEFAULT true NOT NULL,
	"position" text,
	"played" boolean,
	"seconds" integer,
	"whole_minutes" boolean,
	"goals" integer,
	"assists" integer,
	"points" integer,
	"rebounds" integer,
	"attempts" integer,
	"passing_yards" integer,
	"passing_touchdowns" integer,
	"carries" integer,
	"rushing_yards" integer,
	"targets" integer,
	"receiving_yards" integer,
	CONSTRAINT "player_games_game_id_player_id_revision_pk" PRIMARY KEY("game_id","player_id","revision"),
	CONSTRAINT "nonnegative_counts" CHECK (least(seconds, goals, assists, points, rebounds, attempts,
    passing_touchdowns, carries, targets) >= 0)
);
--> statement-breakpoint
CREATE TABLE "players" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"league" "league" NOT NULL,
	"name" text NOT NULL,
	"valid_from" date,
	"valid_to" date,
	"position" text,
	CONSTRAINT "players_league_id_unique" UNIQUE("league","id")
);
--> statement-breakpoint
CREATE TABLE "previews" (
	"game_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"forecast_id" uuid,
	"cutoff" timestamp with time zone NOT NULL,
	"published_at" timestamp with time zone NOT NULL,
	"summary" jsonb NOT NULL,
	"detail" jsonb NOT NULL,
	"source_dates" jsonb NOT NULL,
	"flags" text[] NOT NULL,
	"content_hash" text NOT NULL,
	CONSTRAINT "previews_game_id_revision_pk" PRIMARY KEY("game_id","revision")
);
--> statement-breakpoint
CREATE TABLE "published_previews" (
	"game_id" uuid PRIMARY KEY NOT NULL,
	"revision" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ratings" (
	"league" "league" NOT NULL,
	"model" text NOT NULL,
	"team_id" uuid NOT NULL,
	"game_id" uuid NOT NULL,
	"result_revision" integer NOT NULL,
	"before" double precision NOT NULL,
	"after" double precision NOT NULL,
	"calculated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "ratings_game_id_team_id_model_result_revision_pk" PRIMARY KEY("game_id","team_id","model","result_revision")
);
--> statement-breakpoint
CREATE TABLE "roster_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"league" "league" NOT NULL,
	"batch_id" uuid NOT NULL,
	"observed_at" timestamp with time zone NOT NULL,
	"player_id" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	"role" text,
	"status" text NOT NULL,
	"effective_from" timestamp with time zone NOT NULL,
	"effective_to" timestamp with time zone,
	"source" text NOT NULL,
	CONSTRAINT "roster_interval" CHECK ("roster_versions"."effective_from" < "roster_versions"."effective_to")
);
--> statement-breakpoint
CREATE TABLE "source_ids" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"provider" text NOT NULL,
	"league" "league" NOT NULL,
	"kind" text NOT NULL,
	"external_id" text NOT NULL,
	"team_id" uuid,
	"player_id" uuid,
	"game_id" uuid,
	"valid_from" timestamp with time zone NOT NULL,
	"valid_to" timestamp with time zone,
	CONSTRAINT "source_target" CHECK (num_nonnulls(team_id, player_id, game_id) = 1 and
    ((kind = 'team' and team_id is not null) or (kind = 'player' and player_id is not null)
    or (kind = 'game' and game_id is not null))),
	CONSTRAINT "source_interval" CHECK ("source_ids"."valid_from" < "source_ids"."valid_to")
);
--> statement-breakpoint
CREATE TABLE "teams" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"league" "league" NOT NULL,
	"name" text NOT NULL,
	"valid_from" date,
	"valid_to" date,
	"abbr" text NOT NULL,
	CONSTRAINT "teams_league_id_unique" UNIQUE("league","id")
);
--> statement-breakpoint
ALTER TABLE "coverage" ADD CONSTRAINT "coverage_batch_id_imports_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."imports"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "evidence" ADD CONSTRAINT "evidence_game_id_revision_previews_game_id_revision_fk" FOREIGN KEY ("game_id","revision") REFERENCES "public"."previews"("game_id","revision") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "featured_teams" ADD CONSTRAINT "featured_teams_league_team_id_teams_league_id_fk" FOREIGN KEY ("league","team_id") REFERENCES "public"."teams"("league","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "forecasts" ADD CONSTRAINT "forecasts_league_game_id_games_league_id_fk" FOREIGN KEY ("league","game_id") REFERENCES "public"."games"("league","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_versions" ADD CONSTRAINT "game_versions_league_game_id_games_league_id_fk" FOREIGN KEY ("league","game_id") REFERENCES "public"."games"("league","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_versions" ADD CONSTRAINT "game_versions_league_batch_id_imports_league_id_fk" FOREIGN KEY ("league","batch_id") REFERENCES "public"."imports"("league","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "games" ADD CONSTRAINT "games_league_home_id_teams_league_id_fk" FOREIGN KEY ("league","home_id") REFERENCES "public"."teams"("league","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "games" ADD CONSTRAINT "games_league_away_id_teams_league_id_fk" FOREIGN KEY ("league","away_id") REFERENCES "public"."teams"("league","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "player_games" ADD CONSTRAINT "player_game_participants" FOREIGN KEY ("league","game_id","team_low","team_high") REFERENCES "public"."games"("league","id","team_low","team_high") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "player_games" ADD CONSTRAINT "player_games_league_player_id_players_league_id_fk" FOREIGN KEY ("league","player_id") REFERENCES "public"."players"("league","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "player_games" ADD CONSTRAINT "player_games_league_batch_id_imports_league_id_fk" FOREIGN KEY ("league","batch_id") REFERENCES "public"."imports"("league","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "previews" ADD CONSTRAINT "previews_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "previews" ADD CONSTRAINT "previews_game_id_forecast_id_forecasts_game_id_id_fk" FOREIGN KEY ("game_id","forecast_id") REFERENCES "public"."forecasts"("game_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "published_previews" ADD CONSTRAINT "published_revision" FOREIGN KEY ("game_id","revision") REFERENCES "public"."previews"("game_id","revision") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ratings" ADD CONSTRAINT "ratings_league_team_id_teams_league_id_fk" FOREIGN KEY ("league","team_id") REFERENCES "public"."teams"("league","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ratings" ADD CONSTRAINT "ratings_league_game_id_games_league_id_fk" FOREIGN KEY ("league","game_id") REFERENCES "public"."games"("league","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ratings" ADD CONSTRAINT "rating_result" FOREIGN KEY ("game_id","result_revision") REFERENCES "public"."game_versions"("game_id","revision") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "roster_versions" ADD CONSTRAINT "roster_versions_league_player_id_players_league_id_fk" FOREIGN KEY ("league","player_id") REFERENCES "public"."players"("league","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "roster_versions" ADD CONSTRAINT "roster_versions_league_team_id_teams_league_id_fk" FOREIGN KEY ("league","team_id") REFERENCES "public"."teams"("league","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "roster_versions" ADD CONSTRAINT "roster_versions_league_batch_id_imports_league_id_fk" FOREIGN KEY ("league","batch_id") REFERENCES "public"."imports"("league","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "source_ids" ADD CONSTRAINT "source_ids_league_team_id_teams_league_id_fk" FOREIGN KEY ("league","team_id") REFERENCES "public"."teams"("league","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "source_ids" ADD CONSTRAINT "source_ids_league_player_id_players_league_id_fk" FOREIGN KEY ("league","player_id") REFERENCES "public"."players"("league","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "source_ids" ADD CONSTRAINT "source_ids_league_game_id_games_league_id_fk" FOREIGN KEY ("league","game_id") REFERENCES "public"."games"("league","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "valid_locked_forecast" ON "forecasts" USING btree ("game_id") WHERE "forecasts"."locked_at" is not null and "forecasts"."invalidation_reason" is null;--> statement-breakpoint
CREATE INDEX "forecasts_game_id_cutoff_index" ON "forecasts" USING btree ("game_id","cutoff");--> statement-breakpoint
CREATE INDEX "games_league_status_starts_at_index" ON "games" USING btree ("league","status","starts_at");--> statement-breakpoint
CREATE INDEX "games_home_id_starts_at_index" ON "games" USING btree ("home_id","starts_at");--> statement-breakpoint
CREATE INDEX "games_away_id_starts_at_index" ON "games" USING btree ("away_id","starts_at");--> statement-breakpoint
CREATE UNIQUE INDEX "current_player_game" ON "player_games" USING btree ("game_id","player_id") WHERE "player_games"."current";--> statement-breakpoint
CREATE INDEX "player_games_player_id_opponent_id_game_id_index" ON "player_games" USING btree ("player_id","opponent_id","game_id");--> statement-breakpoint
CREATE INDEX "roster_versions_team_id_effective_from_index" ON "roster_versions" USING btree ("team_id","effective_from");--> statement-breakpoint
CREATE UNIQUE INDEX "active_source_id" ON "source_ids" USING btree ("provider","league","kind","external_id") WHERE "source_ids"."valid_to" is null;
import { sql } from 'drizzle-orm';
import {
  boolean, check, date, doublePrecision, foreignKey, index, integer, jsonb,
  pgEnum, pgTable, primaryKey, text, timestamp, unique, uniqueIndex, uuid, type PgTableExtraConfigValue,
} from 'drizzle-orm/pg-core';

export const league = pgEnum('league', ['nhl', 'nba', 'nfl', 'pwhl']);
export const gameStatus = pgEnum('game_status', [
  'scheduled', 'tbd', 'postponed', 'in_progress', 'final', 'cancelled',
]);
export const venue = pgEnum('venue', ['home', 'neutral', 'unknown']);

const instant = (name: string) => timestamp(name, { withTimezone: true });
const id = () => uuid('id').defaultRandom().primaryKey();
const identity = () => ({
  id: id(),
  league: league().notNull(),
  name: text().notNull(),
  validFrom: date('valid_from'),
  validTo: date('valid_to'),
});

export const teams = pgTable('teams', {
  ...identity(),
  abbr: text().notNull(),
}, t => [unique().on(t.league, t.id)]);

export const players = pgTable('players', {
  ...identity(),
  position: text(),
}, t => [unique().on(t.league, t.id)]);

export const featuredTeams = pgTable('featured_teams', {
  league: league().notNull(),
  teamId: uuid('team_id').notNull(),
  slug: text().notNull().unique(),
  label: text().notNull(),
  sortOrder: integer('sort_order').notNull(),
  enabled: boolean().notNull().default(false),
}, t => [
  primaryKey({ columns: [t.league, t.teamId] }),
  foreignKey({ columns: [t.league, t.teamId], foreignColumns: [teams.league, teams.id] }),
]);

export const imports = pgTable('imports', {
  id: id(),
  league: league().notNull(),
  provider: text().notNull(),
  dataset: text().notNull(),
  mode: text({ enum: ['fixture', 'private', 'public'] }).notNull(),
  requestedFrom: date('requested_from').notNull(),
  requestedTo: date('requested_to').notNull(),
  cursor: text(),
  startedAt: instant('started_at').notNull().defaultNow(),
  finishedAt: instant('finished_at'),
  checksum: text(),
  manifest: jsonb(),
  rowCount: integer('row_count'),
  status: text().notNull(),
  errors: jsonb(),
  remainingQuota: integer('remaining_quota'),
}, t => [
  unique().on(t.league, t.id),
  check('requested_range', sql`${t.requestedFrom} <= ${t.requestedTo}`),
  check('import_mode', sql`${t.mode} in ('fixture', 'private', 'public')`),
  check('import_database', sql`(${t.mode} = 'fixture') = (current_database() = 'northslate_fixture')`),
]);

export const coverage = pgTable('coverage', {
  batchId: uuid('batch_id').notNull().references(() => imports.id),
  completeFrom: date('complete_from').notNull(),
  completeTo: date('complete_to').notNull(),
  verifiedAt: instant('verified_at').notNull(),
}, t => [
  primaryKey({ columns: [t.batchId, t.completeFrom] }),
  check('complete_range', sql`${t.completeFrom} <= ${t.completeTo}`),
]);

const schedule = () => ({
  leagueDate: date('league_date').notNull(),
  startsAt: instant('starts_at'),
  venue: venue().notNull(),
  status: gameStatus('status').notNull(),
  scheduleRevision: integer('schedule_revision').notNull(),
});

export const games = pgTable('games', {
  id: id(),
  league: league().notNull(),
  season: integer().notNull(),
  phase: text().notNull(),
  homeId: uuid('home_id').notNull(),
  awayId: uuid('away_id').notNull(),
  ...schedule(),
  resultRevision: integer('result_revision'),
  // Canonical pairs let one foreign key validate both orientations of a player line.
  teamLow: uuid('team_low').generatedAlwaysAs(sql`least(home_id, away_id)`),
  teamHigh: uuid('team_high').generatedAlwaysAs(sql`greatest(home_id, away_id)`),
}, (t): PgTableExtraConfigValue[] => [
  unique().on(t.league, t.id),
  unique().on(t.league, t.id, t.teamLow, t.teamHigh),
  foreignKey({
    name: 'current_game_result', columns: [t.id, t.resultRevision],
    foreignColumns: [gameVersions.gameId, gameVersions.revision],
  }),
  foreignKey({ columns: [t.league, t.homeId], foreignColumns: [teams.league, teams.id] }),
  foreignKey({ columns: [t.league, t.awayId], foreignColumns: [teams.league, teams.id] }),
  check('distinct_teams', sql`${t.homeId} <> ${t.awayId}`),
  index().on(t.league, t.status, t.startsAt),
  index().on(t.homeId, t.startsAt),
  index().on(t.awayId, t.startsAt),
]);

export const sourceIds = pgTable('source_ids', {
  id: id(),
  provider: text().notNull(),
  league: league().notNull(),
  kind: text().notNull(),
  externalId: text('external_id').notNull(),
  teamId: uuid('team_id'),
  playerId: uuid('player_id'),
  gameId: uuid('game_id'),
  validFrom: instant('valid_from').notNull(),
  validTo: instant('valid_to'),
}, t => [
  foreignKey({ columns: [t.league, t.teamId], foreignColumns: [teams.league, teams.id] }),
  foreignKey({ columns: [t.league, t.playerId], foreignColumns: [players.league, players.id] }),
  foreignKey({ columns: [t.league, t.gameId], foreignColumns: [games.league, games.id] }),
  check('source_target', sql`num_nonnulls(team_id, player_id, game_id) = 1 and
    ((kind = 'team' and team_id is not null) or (kind = 'player' and player_id is not null)
    or (kind = 'game' and game_id is not null))`),
  check('source_interval', sql`${t.validFrom} < ${t.validTo}`),
  uniqueIndex('active_source_id').on(t.provider, t.league, t.kind, t.externalId)
    .where(sql`${t.validTo} is null`),
]);

const observation = () => ({
  league: league().notNull(),
  batchId: uuid('batch_id').notNull(),
  observedAt: instant('observed_at').notNull(),
});

export const gameVersions = pgTable('game_versions', {
  ...observation(),
  gameId: uuid('game_id').notNull(),
  revision: integer().notNull(),
  ...schedule(),
  finalAt: instant('final_at'),
  homeScore: integer('home_score'),
  awayScore: integer('away_score'),
  finishType: text('finish_type'),
}, t => [
  primaryKey({ columns: [t.gameId, t.revision] }),
  foreignKey({ columns: [t.league, t.gameId], foreignColumns: [games.league, games.id] }),
  foreignKey({ columns: [t.league, t.batchId], foreignColumns: [imports.league, imports.id] }),
  check('nonnegative_scores', sql`home_score >= 0 and away_score >= 0`),
  check('complete_final', sql`status <> 'final' or (final_at is not null and
    home_score is not null and away_score is not null and (league = 'nfl' or home_score <> away_score))`),
]);

export const rosterVersions = pgTable('roster_versions', {
  id: id(),
  ...observation(),
  playerId: uuid('player_id').notNull(),
  teamId: uuid('team_id').notNull(),
  role: text(),
  status: text().notNull(),
  effectiveFrom: instant('effective_from').notNull(),
  effectiveTo: instant('effective_to'),
  source: text().notNull(),
}, t => [
  foreignKey({ columns: [t.league, t.playerId], foreignColumns: [players.league, players.id] }),
  foreignKey({ columns: [t.league, t.teamId], foreignColumns: [teams.league, teams.id] }),
  foreignKey({ columns: [t.league, t.batchId], foreignColumns: [imports.league, imports.id] }),
  check('roster_interval', sql`${t.effectiveFrom} < ${t.effectiveTo}`),
  index().on(t.teamId, t.effectiveFrom),
]);

export const playerGames = pgTable('player_games', {
  ...observation(),
  gameId: uuid('game_id').notNull(),
  playerId: uuid('player_id').notNull(),
  teamId: uuid('team_id').notNull(),
  opponentId: uuid('opponent_id').notNull(),
  teamLow: uuid('team_low').generatedAlwaysAs(sql`least(team_id, opponent_id)`),
  teamHigh: uuid('team_high').generatedAlwaysAs(sql`greatest(team_id, opponent_id)`),
  revision: integer().notNull(),
  current: boolean().notNull().default(true),
  position: text(),
  played: boolean(),
  seconds: integer(),
  wholeMinutes: boolean('whole_minutes'),
  goals: integer(),
  assists: integer(),
  points: integer(),
  rebounds: integer(),
  attempts: integer(),
  passingYards: integer('passing_yards'),
  passingTouchdowns: integer('passing_touchdowns'),
  carries: integer(),
  rushingYards: integer('rushing_yards'),
  targets: integer(),
  receivingYards: integer('receiving_yards'),
}, t => [
  primaryKey({ columns: [t.gameId, t.playerId, t.revision] }),
  foreignKey({
    name: 'player_game_participants',
    columns: [t.league, t.gameId, t.teamLow, t.teamHigh],
    foreignColumns: [games.league, games.id, games.teamLow, games.teamHigh],
  }),
  foreignKey({ columns: [t.league, t.playerId], foreignColumns: [players.league, players.id] }),
  foreignKey({ columns: [t.league, t.batchId], foreignColumns: [imports.league, imports.id] }),
  check('nonnegative_counts', sql`least(seconds, goals, assists, points, rebounds, attempts,
    passing_touchdowns, carries, targets) >= 0`),
  uniqueIndex('current_player_game').on(t.gameId, t.playerId).where(sql`${t.current}`),
  index().on(t.playerId, t.opponentId, t.gameId),
]);

export const ratings = pgTable('ratings', {
  league: league().notNull(),
  model: text().notNull(),
  teamId: uuid('team_id').notNull(),
  gameId: uuid('game_id').notNull(),
  resultRevision: integer('result_revision').notNull(),
  before: doublePrecision().notNull(),
  after: doublePrecision().notNull(),
  calculatedAt: instant('calculated_at').notNull(),
}, t => [
  primaryKey({ columns: [t.gameId, t.teamId, t.model, t.resultRevision] }),
  foreignKey({ columns: [t.league, t.teamId], foreignColumns: [teams.league, teams.id] }),
  foreignKey({ columns: [t.league, t.gameId], foreignColumns: [games.league, games.id] }),
  foreignKey({
    name: 'rating_result', columns: [t.gameId, t.resultRevision],
    foreignColumns: [gameVersions.gameId, gameVersions.revision],
  }),
]);

export const forecasts = pgTable('forecasts', {
  id: id(),
  league: league().notNull(),
  gameId: uuid('game_id').notNull(),
  scheduleRevision: integer('schedule_revision').notNull(),
  model: text().notNull(),
  cutoff: instant('cutoff').notNull(),
  homeRating: doublePrecision('home_rating').notNull(),
  awayRating: doublePrecision('away_rating').notNull(),
  bonus: doublePrecision().notNull(),
  home: doublePrecision().notNull(),
  away: doublePrecision().notNull(),
  tie: doublePrecision().notNull(),
  inputHash: text('input_hash').notNull(),
  lockedAt: instant('locked_at'),
  invalidationReason: text('invalidation_reason'),
}, t => [
  unique().on(t.gameId, t.id),
  foreignKey({ columns: [t.league, t.gameId], foreignColumns: [games.league, games.id] }),
  check('valid_probabilities', sql`home between 0 and 1 and away between 0 and 1 and tie between 0 and 1
    and abs(home + away + tie - 1) <= 1e-9 and (league = 'nfl' or tie = 0)`),
  uniqueIndex('valid_locked_forecast').on(t.gameId)
    .where(sql`${t.lockedAt} is not null and ${t.invalidationReason} is null`),
  index().on(t.gameId, t.cutoff),
]);

export const previews = pgTable('previews', {
  gameId: uuid('game_id').notNull().references(() => games.id),
  revision: integer().notNull(),
  forecastId: uuid('forecast_id'),
  cutoff: instant('cutoff').notNull(),
  publishedAt: instant('published_at').notNull(),
  summary: jsonb().notNull(),
  detail: jsonb().notNull(),
  sourceDates: jsonb('source_dates').notNull(),
  flags: text().array().notNull(),
  contentHash: text('content_hash').notNull(),
}, t => [
  primaryKey({ columns: [t.gameId, t.revision] }),
  foreignKey({ columns: [t.gameId, t.forecastId], foreignColumns: [forecasts.gameId, forecasts.id] }),
]);

export const publishedPreviews = pgTable('published_previews', {
  gameId: uuid('game_id').primaryKey(),
  revision: integer().notNull(),
}, t => [
  foreignKey({
    name: 'published_revision', columns: [t.gameId, t.revision],
    foreignColumns: [previews.gameId, previews.revision],
  }),
]);

export const evidence = pgTable('evidence', {
  gameId: uuid('game_id').notNull(),
  revision: integer().notNull(),
  factKey: text('fact_key').notNull(),
  ruleVersion: text('rule_version').notNull(),
  gameRevisions: jsonb('game_revisions').notNull(),
  lineRevisions: jsonb('line_revisions').notNull(),
  values: jsonb().notNull(),
  denominators: jsonb().notNull(),
  attribution: jsonb().notNull(),
}, t => [
  primaryKey({ columns: [t.gameId, t.revision, t.factKey] }),
  foreignKey({ columns: [t.gameId, t.revision], foreignColumns: [previews.gameId, previews.revision] }),
]);

export const evaluations = pgTable('evaluations', {
  id: id(),
  league: league().notNull(),
  model: text().notNull(),
  fromDate: date('from_date').notNull(),
  toDate: date('to_date').notNull(),
  reconstructed: boolean().notNull(),
  eligible: integer().notNull(),
  predicted: integer().notNull(),
  scores: jsonb().notNull(),
  baselines: jsonb().notNull(),
  bins: jsonb().notNull(),
  runAt: instant('run_at').notNull(),
}, t => [
  check('evaluation_range', sql`from_date <= to_date and predicted between 0 and eligible`),
]);

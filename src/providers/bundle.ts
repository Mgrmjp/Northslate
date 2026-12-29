import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'csv-parse/sync';
import { z } from 'zod';
import { WorkerError } from '../worker-error';
import { featuredExternalId } from './featured';
import { leagues, requirePermission, type Mode } from './permissions';
import { launchTeams } from '../domain/games';

const text = z.string().min(1).refine(v => v === v.trim() && !v.includes('\0'));
const instant = z.iso.datetime({ offset: true }).pipe(z.coerce.date());
const count = z.string().regex(/^\d+$/).pipe(z.coerce.number<string>().int().max(2147483647));
const revision = count.refine(n => n > 0);
const digest = z.strictObject({ sha256: z.string().regex(/^[a-f0-9]{64}$/) });
export const manifestSchema = z.strictObject({
  league: z.enum(leagues), source: text, mode: z.enum(['fixture', 'private']),
  observedAt: instant, from: z.iso.date(), to: z.iso.date(), complete: z.literal(true),
  completeSeason: z.boolean().optional(),
  regularSeasonEnded: z.boolean().optional(),
  initialRatings: z.record(text, z.number().positive()),
  files: z.strictObject({
    'teams.csv': digest, 'players.csv': digest, 'games.csv': digest,
    'roster.csv': digest, 'player_games.csv': digest,
  }),
}).refine(m => m.from <= m.to, { path: ['to'] });

const team = z.strictObject({ id: text, name: text, abbr: text });
const player = z.strictObject({ id: text, name: text, position: text });
const game = z.strictObject({
  id: text, home_id: text, away_id: text, season: revision, phase: z.literal('regular'),
  league_date: z.iso.date(), starts_at: instant.nullable(), venue: z.enum(['home', 'neutral', 'unknown']),
  status: z.enum(['scheduled', 'final', 'tbd', 'postponed', 'cancelled', 'in_progress']), schedule_revision: revision, revision,
  final_at: instant.nullable(), finish_type: text.nullable(), observed_at: instant,
  home_score: count.nullable(), away_score: count.nullable(),
});
const roster = z.strictObject({
  player_id: text, team_id: text, role: text, status: text, effective_from: instant,
  effective_to: instant.nullable(), observed_at: instant, source: text,
});
const line = z.strictObject({
  game_id: text, player_id: text, team_id: text, opponent_id: text, position: text,
  played: z.enum(['true', 'false'])
    .transform(v => v === 'true').nullable(), seconds: count.nullable(), revision, observed_at: instant,
});
const yards = z.string().regex(/^-?\d+$/).transform(Number).pipe(z.int32()).nullable();
const lineSchemas = {
  nhl: line.extend({ goals: count.nullable(), assists: count.nullable() }),
  pwhl: line.extend({ goals: count.nullable(), assists: count.nullable() }),
  nba: line.extend({ points: count.nullable(), rebounds: count.nullable(), assists: count.nullable() }),
  nfl: line.extend({
    attempts: count.nullable(), passing_yards: yards, passing_touchdowns: count.nullable(),
    carries: count.nullable(), rushing_yards: yards, targets: count.nullable(), receiving_yards: yards,
  }),
};

function read(dir: string, file: string) {
  try {
    return readFileSync(join(dir, file));
  } catch {
    throw new WorkerError(`${file}: cannot read file`);
  }
}

function sha256(data: Buffer | string) {
  return createHash('sha256').update(data).digest('hex');
}

function decode(data: Buffer, file: string) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(data);
  } catch {
    throw new WorkerError(`${file}: invalid UTF-8`);
  }
}

function invalid(file: string, row: number, column: string, reason: string): never {
  throw new WorkerError(`${file}:${row}:${column}: ${reason}`);
}

function parseManifest(dir: string) {
  const json = decode(read(dir, 'manifest.json'), 'manifest.json');
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    throw new WorkerError('manifest.json: invalid JSON');
  }
  const result = manifestSchema.safeParse(value);
  if (!result.success) invalid('manifest.json', 1, result.error.issues[0]!.path.join('.') || 'root', 'invalid manifest');
  return result.data;
}

export function readBundle(dir: string, mode: Mode) {
  if (process.env.NODE_ENV === 'production' || mode === 'public') {
    throw new WorkerError('Only offline fixture and private imports are enabled');
  }
  const manifest = parseManifest(dir);
  if (manifest.mode !== mode) invalid('manifest.json', 1, 'mode', 'does not match import mode');
  requirePermission(mode, manifest.league, manifest.source, 'automation');
  requirePermission(mode, manifest.league, manifest.source, 'retention');

  function rows<T extends z.ZodObject>(file: keyof typeof manifest.files, schema: T): z.output<T>[] {
    const data = read(dir, file);
    if (sha256(data) !== manifest.files[file].sha256) throw new WorkerError(`${file}: checksum mismatch`);
    const csv = decode(data, file);
    let records: string[][];
    try {
      records = parse(csv);
    } catch (error) {
      const { lines, index } = error as { lines?: number; index?: number };
      invalid(file, lines ?? 1, String((index ?? 0) + 1), 'malformed CSV');
    }
    const header = records.shift() ?? [];
    const fields = Object.keys(schema.shape);
    if (header.length !== fields.length || !fields.every(f => header.includes(f))) {
      invalid(file, 1, fields.find(f => !header.includes(f)) ?? 'header', 'unexpected or missing columns');
    }
    const optional = mode === 'private' && (file === 'players.csv' || file === 'player_games.csv');
    if (!records.length && file !== 'roster.csv' && !optional) invalid(file, 2, 'row', 'empty dataset');
    return records.map((values, i) => {
      const result = schema.safeParse(Object.fromEntries(header.map((key, j) => [key, values[j] || null])));
      if (!result.success) invalid(file, i + 2, result.error.issues[0]!.path.join('.'), 'invalid value');
      return result.data;
    });
  }

  const teams = rows('teams.csv', team);
  const players = rows('players.csv', player);
  const games = rows('games.csv', game);
  const rosters = rows('roster.csv', roster);
  const lines = rows('player_games.csv', lineSchemas[manifest.league]);
  function byId<T extends { id: string }>(file: string, entries: T[]) {
    const ids = new Map<string, T>();
    entries.forEach((entry, i) => {
      if (ids.has(entry.id)) invalid(file, i + 2, 'id', 'duplicate ID');
      ids.set(entry.id, entry);
    });
    return ids;
  }
  const teamIds = byId('teams.csv', teams);
  const playerIds = byId('players.csv', players);
  const gameIds = byId('games.csv', games);
  const featuredTeams = launchTeams.filter(t => t.league === manifest.league);
  const featured = featuredTeams.map(t => featuredExternalId(manifest.source, manifest.league, t.slug));
  if (featured.some((id): id is undefined => !id) || featured.some(id => !teamIds.has(id!))) {
    invalid('teams.csv', 1, 'id', 'missing featured team');
  }
  for (const id of Object.keys(manifest.initialRatings)) {
    if (!teamIds.has(id)) invalid('manifest.json', 1, 'initialRatings', 'unknown team');
  }
  games.forEach((g, i) => {
    const fail = (field: string) => invalid('games.csv', i + 2, field, 'inconsistent game');
    if (!teamIds.has(g.home_id)) fail('home_id');
    if (!teamIds.has(g.away_id) || g.home_id === g.away_id) fail('away_id');
    if (g.league_date < manifest.from || g.league_date > manifest.to) fail('league_date');
    if (g.observed_at > manifest.observedAt) fail('observed_at');
    if (g.status === 'scheduled' && !g.starts_at) fail('starts_at');
    if (g.status === 'tbd' && g.starts_at !== null) fail('starts_at');
    if (g.status === 'final') {
      if (!g.starts_at || !g.final_at || g.final_at <= g.starts_at || g.final_at > g.observed_at) fail('final_at');
      if (g.home_score === null) fail('home_score');
      if (g.away_score === null || (manifest.league !== 'nfl' && g.home_score === g.away_score)) fail('away_score');
    } else if (g.final_at || g.finish_type || g.home_score !== null || g.away_score !== null) fail('status');
  });
  const rosterIds = new Set<string>();
  rosters.forEach((r, i) => {
    const fail = (field: string) => invalid('roster.csv', i + 2, field, 'inconsistent roster');
    if (!playerIds.has(r.player_id) || rosterIds.has(r.player_id)) fail('player_id');
    if (!teamIds.has(r.team_id)) fail('team_id');
    if (r.source !== manifest.source) fail('source');
    if (r.effective_to && r.effective_to <= r.effective_from) fail('effective_to');
    if (r.observed_at > manifest.observedAt) fail('observed_at');
    rosterIds.add(r.player_id);
  });
  const seen = new Set<string>();
  const covered = new Set<string>();
  lines.forEach((l, i) => {
    const file = 'player_games.csv';
    const g = gameIds.get(l.game_id);
    if (!g?.final_at) invalid(file, i + 2, 'game_id', 'unknown or unfinished game');
    if (!playerIds.has(l.player_id)) invalid(file, i + 2, 'player_id', 'unknown player');
    if (l.team_id !== g.home_id && l.team_id !== g.away_id) invalid(file, i + 2, 'team_id', 'wrong team');
    if (l.opponent_id !== (l.team_id === g.home_id ? g.away_id : g.home_id)) {
      invalid(file, i + 2, 'opponent_id', 'wrong opponent');
    }
    if (l.observed_at < g.final_at || l.observed_at > manifest.observedAt) {
      invalid(file, i + 2, 'observed_at', 'outside observation window');
    }
    const key = `${l.game_id}\0${l.player_id}`;
    if (seen.has(key)) invalid(file, i + 2, 'player_id', 'duplicate game and player');
    seen.add(key);
    covered.add(`${l.game_id}\0${l.team_id}`);
  });
  const tracked = new Set(rosters.map(r => r.team_id));
  for (const g of games) {
    if (g.status === 'scheduled' && featured.some(id => [g.home_id, g.away_id].includes(id!))) {
      tracked.add(g.home_id);
      tracked.add(g.away_id);
    }
  }
  if (mode === 'fixture' || lines.length) games.forEach((g, i) => {
    if (g.status !== 'final') return;
    for (const id of [g.home_id, g.away_id]) {
      if (tracked.has(id) && !covered.has(`${g.id}\0${id}`)) {
        invalid('games.csv', i + 2, 'id', 'missing team box score in player_games.csv');
      }
    }
  });
  const checksum = sha256(JSON.stringify(manifest));
  return { manifest, checksum, teams, players, games, rosters, lines };
}

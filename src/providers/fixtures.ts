import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { WorkerError } from '../worker-error';
import { requirePermission } from './permissions';
import type { League } from '../domain/games';

const clock = '2026-12-26T14:00:00Z';
export const fixtureTeamIds = { wild: '001', timberwolves: '101', vikings: '201', frost: '301' } as const;
const teams = [
  { id: fixtureTeamIds.wild, name: 'Minnesota Wild', abbr: 'MIN' },
  { id: '002', name: 'Dallas Stars', abbr: 'DAL' },
  { id: '003', name: 'Colorado Avalanche', abbr: 'COL' },
  { id: '004', name: 'Winnipeg Jets', abbr: 'WPG' },
  { id: '005', name: 'Chicago Blackhawks', abbr: 'CHI' },
  { id: '006', name: 'St. Louis Blues', abbr: 'STL' },
];
const players = [
  { id: '010', name: 'Alex North', position: 'C' },
  { id: '011', name: 'Jamie West', position: 'LW' },
];

function history() {
  const games = [];
  const lines = [];
  const meetings = new Map([[4, 2], [19, 1], [31, 2], [43, 0], [57, 3]]);
  let other = 0;
  for (let i = 0; i < 65; i++) {
    const date = i < 35
      ? Temporal.PlainDate.from('2026-01-02').add({ days: i * 3 })
      : Temporal.PlainDate.from('2026-10-10').add({ days: Math.floor((i - 35) * 2.6) });
    const start = date.toZonedDateTime({ timeZone: 'America/Chicago', plainTime: '19:00' });
    const finalAt = start.add({ hours: 3 }).toInstant().toString();
    const common = {
      season: i < 35 ? 2025 : 2026, phase: 'regular', league_date: date.toString(),
      starts_at: start.toInstant().toString(), venue: 'home', status: 'final', schedule_revision: 1,
      revision: 1, final_at: finalAt, finish_type: 'regulation', observed_at: finalAt,
    };
    const points = meetings.get(i);
    const opponent = points === undefined ? teams[2 + i % 4]!.id : '002';
    const home = i % 2 === 0;
    const won = i % 5 < 3;
    const margin = i === 31 ? 2 : 1;
    const id = `min-${i + 1}`;
    games.push({
      id, home_id: home ? '001' : opponent, away_id: home ? opponent : '001', ...common,
      home_score: home === won ? 3 + margin : 3, away_score: home === won ? 3 : 3 + margin,
    });
    const total = points ?? (++other % 10 === 0 ? 0 : 1);
    const line = { played: true, seconds: 1080, revision: 1, observed_at: finalAt };
    lines.push({
      game_id: id, player_id: '010', team_id: '001', opponent_id: opponent, position: 'C',
      goals: Math.min(total, 1), assists: Math.max(0, total - 1), ...line,
    });
    if (points !== undefined) {
      lines.push({
        game_id: id, player_id: '011', team_id: '002', opponent_id: '001', position: 'LW',
        goals: 0, assists: 0, ...line,
      });
    } else if (i >= 35) {
      const rival = teams[2 + (i + 1) % 4]!.id;
      games.push({
        id: `dal-${i + 1}`, home_id: home ? rival : '002', away_id: home ? '002' : rival, ...common,
        home_score: i % 3 === 0 ? 2 : 3, away_score: i % 3 === 0 ? 3 : 2,
      });
      lines.push({
        game_id: `dal-${i + 1}`, player_id: '011', team_id: '002', opponent_id: rival, position: 'LW',
        goals: 1, assists: 0, ...line,
      });
    }
  }
  return { games, lines };
}

function csv(rows: Record<string, string | number | boolean | null>[]) {
  const fields = Object.keys(rows[0]!);
  const body = rows.map(row => fields.map(field => {
    const value = String(row[field] ?? '');
    return /[",\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
  }).join(','));
  return [fields.join(','), ...body, ''].join('\n');
}

export function nhlBundle() {
  const { games, lines } = history();
  const target = {
    id: 'demo-1', home_id: '001', away_id: '002', season: 2026, phase: 'regular',
    league_date: '2026-12-26', starts_at: '2026-12-27T01:00:00Z', venue: 'home',
    status: 'scheduled', schedule_revision: 1, revision: 1, final_at: null,
    finish_type: null, observed_at: clock, home_score: null, away_score: null,
  };
  const roster = players.map((player, i) => ({
    player_id: player.id, team_id: teams[i]!.id, role: 'skater', status: 'active',
    effective_from: clock, effective_to: null, observed_at: clock, source: 'synthetic',
  }));
  const files = {
    'teams.csv': csv(teams),
    'players.csv': csv(players),
    'games.csv': csv([...games, target]),
    'roster.csv': csv(roster),
    'player_games.csv': csv(lines),
  };
  const manifest = {
    league: 'nhl', source: 'synthetic', mode: 'fixture', observedAt: clock,
    from: '2026-01-02', to: target.league_date, complete: true,
    // Starting values calibrated so replay reaches the worked example before demo-1.
    initialRatings: { '001': 1474.707213289425, '002': 1498.31334259596 },
    files: Object.fromEntries(Object.entries(files).map(([name, data]) =>
      [name, { sha256: createHash('sha256').update(data).digest('hex') }])),
  };
  return { ...files, 'manifest.json': JSON.stringify(manifest, null, 2) + '\n' };
}

function otherBundle(league: 'nba' | 'nfl' | 'pwhl') {
  const nfl = league === 'nfl';
  const hockey = league === 'pwhl';
  const clubs = (nfl ? [
    ['Minnesota Vikings', 'MIN'], ['Green Bay Packers', 'GB'], ['Chicago Bears', 'CHI'], ['Detroit Lions', 'DET'],
  ] : hockey ? [
    ['Minnesota Frost', 'MIN'], ['Boston Fleet', 'BOS'], ['Toronto Sceptres', 'TOR'], ['Montréal Victoire', 'MTL'],
  ] : [
    ['Minnesota Timberwolves', 'MIN'], ['Denver Nuggets', 'DEN'], ['Phoenix Suns', 'PHX'], ['Miami Heat', 'MIA'],
  ]).map(([name, abbr], i) => ({ id: String((nfl ? 201 : hockey ? 301 : 101) + i), name: name!, abbr: abbr! }));
  const athletes = (nfl ? ['Riley Lake', 'Drew Field'] : hockey ? ['Taylor Ice', 'Morgan North'] : ['Jordan Pines', 'Cameron Hill'])
    .map((name, i) => ({ id: `p${i}`, name, position: nfl ? 'WR' : hockey ? 'C' : 'PG' }));
  const games = [];
  const lines = [];
  const count = nfl ? 16 : hockey ? 20 : 35;
  const start = Temporal.PlainDate.from(nfl ? '2026-12-20' : '2026-12-23');
  for (let i = 0; i < count; i++) {
    const date = start.subtract({ days: i * (nfl ? 7 : hockey ? 3 : 2) });
    const season = nfl && i >= 14 ? 2025 : 2026;
    const day = season === 2025 ? date.subtract({ weeks: 36 }) : date;
    const time = day.toZonedDateTime({ timeZone: 'America/Chicago', plainTime: nfl ? '12:00' : '19:00' });
    const final = time.add({ hours: 3 }).toInstant().toString();
    const meeting = i % (nfl ? 4 : hockey ? 5 : 7) === 0;
    for (const side of [0, 1]) {
      const team = clubs[side]!.id;
      const rival = clubs[meeting ? 1 - side : 2 + side]!.id;
      const id = `round-${i}-${meeting ? 0 : side}`;
      const home = i % 2 === 0;
      const won = i % 3 !== 2;
      const low = nfl ? 20 : hockey ? 2 : 100;
      const high = low + (nfl && i === 6 ? 0 : nfl ? 7 : hockey ? 2 : 4);
      if (!meeting || !side) games.push({
        id, home_id: home ? team : rival, away_id: home ? rival : team, season, phase: 'regular',
        league_date: day.toString(), starts_at: time.toInstant().toString(), venue: 'home',
        status: 'final', schedule_revision: 1, revision: 1, final_at: final, finish_type: 'regulation',
        observed_at: final, home_score: home === won ? high : low, away_score: home === won ? low : high,
      });
      lines.push({
        game_id: id, player_id: athletes[side]!.id, team_id: team, opponent_id: rival,
        position: athletes[side]!.position, played: true, seconds: nfl ? null : hockey ? 1080 : 1800,
        revision: 1, observed_at: final,
        ...(nfl ? { attempts: null, passing_yards: null, passing_touchdowns: null, carries: null,
          rushing_yards: null, targets: 6, receiving_yards: meeting ? 95 - side * 5 : i === 1 ? 0 : 55 }
          : hockey ? { goals: meeting ? 1 : 0, assists: meeting ? 1 - side : 1 }
          : { points: meeting ? 32 - side : 19, rebounds: 5, assists: 10 }),
      });
    }
  }
  const target = {
    id: `${league}-next`, home_id: clubs[0]!.id, away_id: clubs[1]!.id, season: 2026, phase: 'regular',
    league_date: nfl ? '2027-01-03' : hockey ? '2026-12-28' : '2026-12-27',
    starts_at: nfl ? '2027-01-03T18:00:00Z' : hockey ? '2026-12-28T23:00:00Z' : '2026-12-27T23:30:00Z',
    venue: nfl ? 'neutral' : 'home',
    status: 'scheduled', schedule_revision: 1, revision: 1, final_at: null,
    finish_type: null, observed_at: clock, home_score: null, away_score: null,
  };
  const upcoming = [target, { ...target, id: 'unrelated', home_id: clubs[2]!.id, away_id: clubs[3]!.id }];
  const files = {
    'teams.csv': csv(clubs), 'players.csv': csv(athletes), 'games.csv': csv([...games, ...upcoming]),
    'roster.csv': csv(athletes.map((p, i) => ({
      player_id: p.id, team_id: clubs[i]!.id, role: nfl ? 'WR' : hockey ? 'skater' : 'basketball', status: 'active',
      effective_from: clock, effective_to: null, observed_at: clock, source: 'synthetic',
    }))),
    'player_games.csv': csv(lines),
  };
  const manifest = {
    league, source: 'synthetic', mode: 'fixture', observedAt: clock,
    from: games.at(-1)!.league_date, to: target.league_date, complete: true, initialRatings: {},
    files: Object.fromEntries(Object.entries(files).map(([name, data]) =>
      [name, { sha256: createHash('sha256').update(data).digest('hex') }])),
  };
  return { ...files, 'manifest.json': JSON.stringify(manifest, null, 2) + '\n' };
}

export function writeFixtures(output: string, dryRun: boolean, league: League = 'nhl') {
  if (process.env.NODE_ENV === 'production') throw new WorkerError('Fixtures disabled in production');
  requirePermission('fixture', league, 'synthetic', 'automation');
  const files = Object.entries(league === 'nhl' ? nhlBundle() : otherBundle(league));
  for (const [name, data] of files) {
    const path = join(output, name);
    if (existsSync(path) && readFileSync(path, 'utf8') !== data) {
      throw new WorkerError('Output contains different data. Choose another fixture directory.');
    }
  }
  if (!dryRun) {
    mkdirSync(output, { recursive: true });
    for (const [name, data] of files) {
      const path = join(output, name);
      if (!existsSync(path)) writeFileSync(path, data, { flag: 'wx' });
    }
  }
  return { league, mode: 'fixture', output, dryRun, files: files.length };
}

import { expect, it } from 'vitest';
import { inspectNFL, normalizeNfl } from '../src/providers/nflverse';
import { requirePermission } from '../src/providers/permissions';

const csv = {
  games: `season,game_type,week,game_id,gameday,gametime,location,home_team,away_team,home_score,away_score
2026,REG,1,a,2026-09-10,20:00,Neutral,MIN,GB,17,17
2026,REG,2,b,2026-09-17,20:00,Home,GB,MIN,7,0
2026,REG,3,c,2026-09-24,20:00,Home,GB,MIN,,
2026,POST,4,d,2026-10-01,18:00,Home,GB,MIN,,`,
  stats: `season,season_type,week,game_id,player_id,team,opponent_team,position,targets,receiving_yards,attempts,passing_yards,carries,rushing_yards
2026,REG,1,a,001,MIN,GB,WR,3,0,,,,
2026,REG,1,a,002,GB,MIN,TE,3,,,,,
2026,REG,2,b,001,GB,MIN,WR,2,0,,,,`,
  rosters: `season,game_type,week,team,gsis_id,status
2026,REG,1,MIN,001,ACT
2026,REG,1,GB,002,ACT
2026,REG,2,GB,001,ACT`,
};

it('permits the private NFL adapter and public display with credit', () => {
  expect(requirePermission('private', 'nfl', 'nflverse', 'probe').capabilities)
    .toEqual(['probe', 'automation', 'retention', 'modelling', 'display']);
  expect(requirePermission('public', 'nfl', 'nflverse', 'display').credit).toContain('CC BY 4.0');
  for (const use of ['probe', 'automation', 'retention', 'modelling'] as const) {
    expect(() => requirePermission('public', 'nfl', 'nflverse', use)).toThrow('denied');
  }
});

it('normalizes NFL schedules, eligible player lines and the latest active roster', () => {
  const observedAt = new Date('2026-12-28T18:00:00Z');
  const game = (overrides: Record<string, string>) => ({
    season: '2026', game_type: 'REG', week: '1', game_id: 'g1', gameday: '2026-12-21',
    gametime: '20:00', location: 'Home', home_team: 'MIN', away_team: 'GB',
    home_score: '24', away_score: '20', overtime: '0', ...overrides,
  });
  const row = {
    season: '2026', season_type: 'REG', week: '1', game_id: 'g1', player_id: 'p1',
    player_display_name: 'Test QB', player_name: 'Test QB', position: 'QB', team: 'MIN',
    opponent_team: 'GB', attempts: '40', passing_yards: '300', passing_tds: '2',
    carries: '3', rushing_yards: '-3', targets: '0', receiving_yards: '0',
  };
  const roster = {
    season: '2026', game_type: 'REG', week: '1', team: 'MIN', status: 'ACT',
    gsis_id: 'p1', full_name: 'Test QB', position: 'QB',
  };
  const result = normalizeNfl({
    games: [
      game({}),
      game({ game_id: 'g2', week: '2', gameday: '2026-12-28', gametime: '13:00',
        away_team: 'CHI', home_score: '', away_score: '', overtime: '' }),
      game({ game_id: 'p1', game_type: 'POST' }),
    ],
    stats: [row],
    rosters: [roster],
  }, [2026], observedAt);
  expect(result.teams).toEqual(expect.arrayContaining([
    { id: 'MIN', name: 'Minnesota Vikings', abbr: 'MIN' },
    { id: 'GB', name: 'Green Bay Packers', abbr: 'GB' },
  ]));
  expect(result.games.map(g => g.id).sort()).toEqual(['g1', 'g2']);
  expect(result.games.find(g => g.id === 'g1')).toMatchObject({
    status: 'final', starts_at: '2026-12-22T01:00:00.000Z', final_at: '2026-12-22T04:00:00.000Z',
    finish_type: 'regulation', home_score: 24, away_score: 20, venue: 'home',
  });
  expect(result.games.find(g => g.id === 'g2')).toMatchObject({
    status: 'scheduled', starts_at: '2026-12-28T18:00:00.000Z', home_score: null, away_score: null,
  });
  expect(result.lines?.[0]).toMatchObject({
    game_id: 'g1', player_id: 'p1', position: 'QB', attempts: 40, passing_yards: 300,
    passing_touchdowns: 2, carries: 3, rushing_yards: -3, targets: 0, receiving_yards: 0,
  });
  expect(result.rosters?.[0]).toMatchObject({
    player_id: 'p1', team_id: 'MIN', role: 'QB', status: 'active', source: 'nflverse',
    observed_at: observedAt.toISOString(),
  });
  expect(() => normalizeNfl({
    games: [game({ away_score: '' }), game({ game_id: 'g2', week: '2', gameday: '2026-12-28', gametime: '13:00' })],
    stats: [row], rosters: [roster],
  }, [2026], observedAt)).toThrow('incomplete score');
  expect(() => normalizeNfl({
    games: [game({ home_team: 'XXX' })], stats: [row], rosters: [roster],
  }, [2026], observedAt)).toThrow('unknown team');
});

it('checks both teams and distinguishes explicit zero yards from unknowns and low targets', () => {
  expect(inspectNFL(csv, 0)).toEqual({
    season: 2026, games: 3, scored: 2, neutral: 1, ties: 1, bothSides: 1, playerLines: 3,
    rosterRows: 3, rosterMatches: 3, multipleClubs: 1, zeroYards: 1, nextVikingsStart: '2026-09-25T00:00:00.000Z',
  });
});

it('rejects broken joins and changed schemas and excludes ambiguous roster entries', () => {
  expect(() => inspectNFL({ ...csv, stats: csv.stats.replace('MIN,GB,WR', 'MIN,CHI,WR') }, 0)).toThrow('inconsistent');
  expect(() => inspectNFL({ ...csv, stats: csv.stats.replace('player_id', 'name') }, 0)).toThrow('changed columns');
  expect(() => inspectNFL({ ...csv, games: csv.games.replace('7,0', '7,') }, 0)).toThrow('incomplete score');
  const result = inspectNFL({ ...csv, rosters: csv.rosters + '\n2026,REG,1,MIN,001,ACT' }, 0);
  expect(result).toMatchObject({ rosterMatches: 2, bothSides: 0, zeroYards: 0, multipleClubs: 0 });
});

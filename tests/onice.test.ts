import { expect, it } from 'vitest';
import { normalizeNhl, type ListRow, type ScheduleRow } from '../src/providers/onice';
import { computeMoneyPuckSeed } from '../src/providers/moneypuck';

const observedAt = new Date('2026-12-28T18:00:00Z');

function schedule(overrides: Partial<ScheduleRow> = {}): ScheduleRow {
  return {
    game_id: 1, season: 20262027, game_type: 2, game_date: '2026-12-28',
    start_time_utc: '2026-12-28T19:00:00+00:00', state: 'FUT',
    away_team_id: 54, away: 'VGK', away_name: 'Vegas Golden Knights', away_score: null,
    home_team_id: 30, home: 'MIN', home_name: 'Minnesota Wild', home_score: null,
    venue: null, ...overrides,
  };
}

function listed(overrides: Partial<ListRow> = {}): ListRow {
  return {
    game_id: 1, season: 20262027, game_type: 2, game_date: '2026-12-28', state: 'OFF',
    away_team_id: 54, away: 'VGK', away_score: 2, home_team_id: 30, home: 'MIN',
    home_score: 3, decided_in: 'OT', ...overrides,
  };
}

it('normalizes future fixtures and reconstructed finals with explicit finish flags', () => {
  const finalSchedule = schedule({ game_id: 2, game_date: '2026-12-27', start_time_utc: '2026-12-27T23:00:00+00:00',
    state: 'OFF', home_score: 3, away_score: 2, venue: 'Grand Casino Arena' });
  const result = normalizeNhl([
    listed({ game_id: 2, game_date: '2026-12-27' }),
  ], [schedule(), finalSchedule], [2026], observedAt);
  expect(result.teams).toEqual([
    { id: '30', name: 'Minnesota Wild', abbr: 'MIN' },
    { id: '54', name: 'Vegas Golden Knights', abbr: 'VGK' },
  ]);
  expect(result.games.find(g => g.id === '1')).toMatchObject({
    id: '1', home_id: '30', away_id: '54', season: 2026, phase: 'regular', league_date: '2026-12-28',
    starts_at: '2026-12-28T19:00:00.000Z', status: 'scheduled', home_score: null, away_score: null,
    observed_at: observedAt.toISOString(), venue: 'home',
  });
  expect(result.games.find(g => g.id === '2')).toMatchObject({
    id: '2', status: 'final', finish_type: 'overtime', home_score: 3, away_score: 2,
    final_at: '2026-12-28T02:00:00.000Z', observed_at: '2026-12-28T02:00:00.000Z',
  });
  expect(result.summary).toMatchObject({ seasons: [{ season: 2026, games: 2, finals: 1, scheduled: 1 }] });
});

it('rejects ambiguous, incomplete or changed NHL schedule data', () => {
  expect(() => normalizeNhl([], [schedule({ state: 'OFF' })], [2026], observedAt)).toThrow('incomplete final');
  expect(() => normalizeNhl([], [schedule({ state: 'OFF', home_score: 2, away_score: 2 })], [2026], observedAt)).toThrow('tied final');
  expect(() => normalizeNhl([], [schedule({ state: 'LIVE' })], [2026], observedAt)).toThrow('unknown state');
  expect(() => normalizeNhl([], [schedule(), schedule()], [2026], observedAt)).toThrow('duplicate');
  expect(() => normalizeNhl([listed()], [schedule({ game_id: 9 })], [2026], observedAt)).toThrow('missing game');
  expect(() => normalizeNhl([listed({ decided_in: 'UNKNOWN' })],
    [schedule({ state: 'OFF', home_score: 3, away_score: 2 })], [2026], observedAt)).toThrow('unknown decision');
  expect(() => normalizeNhl([listed({ home_score: 1 })],
    [schedule({ state: 'OFF', home_score: 3, away_score: 2 })], [2026], observedAt)).toThrow('conflicting score');
  expect(() => normalizeNhl([], [schedule({ away_team_id: 30 })], [2026], observedAt)).toThrow('same team');
});

it('computes MoneyPuck historical seed ratings with franchise aliases and xG blend', () => {
  const csv = [
    'team,season,gameId,opposingTeam,home_or_away,gameDate,situation,xGoalsPercentage,iceTime,goalsFor,goalsAgainst,playoffGame',
    'MIN,2024,2024020001,T.B,HOME,20241010,all,0.62,3600,4,1,0',
    'ARI,2023,2023020002,MIN,HOME,20231101,all,0.40,3600,1,3,0',
    'MIN,2024,2024030001,T.B,HOME,20250420,all,0.80,3600,5,0,1',
  ].join('\n');
  const { seed, games } = computeMoneyPuckSeed(csv, [
    { id: '30', abbr: 'MIN' }, { id: '14', abbr: 'TBL' }, { id: '68', abbr: 'UTA' },
  ], 2025, 2023);
  expect(games).toBe(2);
  expect(seed['30']).toBeGreaterThan(1500);
  expect(seed['14']).toBeLessThan(1500);
  expect(seed['68']).toBeLessThan(1500);
});

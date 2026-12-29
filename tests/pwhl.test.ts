import { expect, it } from 'vitest';
import { normalizePwhl, pwhlSeasonYear, type PwhlGame, type PwhlSeason, type PwhlTeam } from '../src/providers/pwhl';
import { requirePermission } from '../src/providers/permissions';

const baseGame = (overrides: Partial<PwhlGame>): PwhlGame => ({
  game_id: '100',
  season_id: '11',
  date_played: '2026-12-20',
  GameDateISO8601: '2026-12-20T19:00:00-05:00',
  home_team: '2',
  visiting_team: '1',
  home_goal_count: '3',
  visiting_goal_count: '2',
  overtime: '0',
  shootout: '0',
  date_tbd: '0',
  time_tbd: '0',
  started: '1',
  final: '1',
  game_status: 'Final',
  home_team_name: 'Minnesota Frost',
  home_team_code: 'MIN',
  visiting_team_name: 'Boston Fleet',
  visiting_team_code: 'BOS',
  ...overrides,
});

it('assigns distinct season years and keeps newest canonical team names', () => {
  expect(pwhlSeasonYear('2024-01-01')).toBe(2023);
  expect(pwhlSeasonYear('2024-11-25')).toBe(2024);
  expect(pwhlSeasonYear('2025-11-21')).toBe(2025);
  expect(pwhlSeasonYear('2026-12-04')).toBe(2026);

  const seasons: PwhlSeason[] = [
    { season_id: '1', season_name: '2024 Regular Season', career: '1', playoff: '0', start_date: '2024-01-01', end_date: '2024-05-27' },
    { season_id: '5', season_name: '2024-25 Regular Season', career: '1', playoff: '0', start_date: '2024-11-25', end_date: '2025-05-05' },
  ];
  const teams = new Map<string, PwhlTeam[]>([
    ['1', [{ id: '2', name: 'PWHL Minnesota', code: 'MIN' }, { id: '1', name: 'PWHL Boston', code: 'BOS' }]],
    ['5', [{ id: '2', name: 'Minnesota Frost', code: 'MIN' }, { id: '1', name: 'Boston Fleet', code: 'BOS' }]],
  ]);
  const schedules = new Map<string, PwhlGame[]>([
    ['1', [baseGame({ game_id: '1', season_id: '1', date_played: '2024-01-10', GameDateISO8601: '2024-01-10T19:00:00-05:00' })]],
    ['5', [baseGame({ game_id: '2', season_id: '5', date_played: '2024-12-01', GameDateISO8601: '2024-12-01T18:00:00-05:00' })]],
  ]);

  const result = normalizePwhl(seasons, teams, schedules, new Date('2026-12-28T18:00:00Z'));
  expect(result.teams).toEqual([
    { id: '1', name: 'Boston Fleet', abbr: 'BOS' },
    { id: '2', name: 'Minnesota Frost', abbr: 'MIN' },
  ]);
  expect(result.games.map(g => [g.id, g.season, g.starts_at])).toEqual([
    ['1', 2023, '2024-01-11T00:00:00.000Z'],
    ['2', 2024, '2024-12-01T23:00:00.000Z'],
  ]);
});

it('handles OT, SO (including shootout="2"), and TBD games using GameDateISO8601 offsets', () => {
  const seasons: PwhlSeason[] = [
    { season_id: '11', season_name: '2026-27 Regular Season', career: '1', playoff: '0', start_date: '2026-12-04', end_date: '2027-04-19' },
  ];
  const teams = new Map<string, PwhlTeam[]>([
    ['11', [{ id: '1', name: 'Boston Fleet', code: 'BOS' }, { id: '2', name: 'Minnesota Frost', code: 'MIN' }]],
  ]);
  const schedules = new Map<string, PwhlGame[]>([
    ['11', [
      baseGame({ game_id: '10', overtime: '0', shootout: '0', game_status: 'Final' }),
      baseGame({ game_id: '11', overtime: '1', shootout: '0', game_status: 'Final OT' }),
      baseGame({ game_id: '12', overtime: '1', shootout: '1', game_status: 'Final SO' }),
      baseGame({ game_id: '13', overtime: '1', shootout: '2', game_status: 'Final SO' }),
      baseGame({
        game_id: '14', date_played: '2027-02-01', GameDateISO8601: '2027-02-01T19:00:00-05:00',
        final: '0', started: '0', time_tbd: '1', game_status: 'TBD', home_goal_count: '0', visiting_goal_count: '0',
      }),
      baseGame({
        game_id: '15', date_played: '2026-12-31', GameDateISO8601: '2026-12-31T20:00:00-05:00',
        final: '0', started: '0', time_tbd: '0', game_status: '8:00 pm EST', home_goal_count: '0', visiting_goal_count: '0',
      }),
    ]],
  ]);

  const result = normalizePwhl(seasons, teams, schedules, new Date('2026-12-28T18:00:00Z'));
  const byId = new Map(result.games.map(g => [g.id, g]));
  expect(byId.get('10')?.finish_type).toBe('regulation');
  expect(byId.get('11')?.finish_type).toBe('overtime');
  expect(byId.get('12')?.finish_type).toBe('shootout');
  expect(byId.get('13')?.finish_type).toBe('shootout');
  expect(byId.get('14')).toMatchObject({ status: 'tbd', starts_at: null, home_score: null, away_score: null });
  expect(byId.get('15')).toMatchObject({ status: 'scheduled', starts_at: '2027-01-01T01:00:00.000Z' });
  expect(result.summary.seasons).toMatchObject([{ season: 2026, nextFrostStart: '2027-01-01T01:00:00.000Z' }]);
});

it('grants private and public display permissions for pwhl', () => {
  expect(requirePermission('private', 'pwhl', 'pwhl', 'probe').credit).toContain('HockeyTech');
  expect(requirePermission('public', 'pwhl', 'pwhl', 'display').credit).toContain('HockeyTech');
  expect(() => requirePermission('public', 'pwhl', 'pwhl', 'modelling')).toThrow('denied');
});

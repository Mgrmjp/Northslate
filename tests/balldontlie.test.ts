import { expect, it, vi } from 'vitest';
import { compareFinals, fetchNbaData, normalizeNba, probeScores, type NbaGame } from '../src/providers/balldontlie';
import { requirePermission } from '../src/providers/permissions';

const row = { game_id: 'a', gameday: '2026-09-10', home_team: 'LA', away_team: 'WAS', home_score: '0', away_score: '7' };
const final = {
  id: 1, season: 2026 as const, postseason: false, status_state: 'final', date: '2026-09-11T00:20:00Z',
  home_team: { abbreviation: 'LAR', full_name: 'Los Angeles Rams' },
  visitor_team: { abbreviation: 'WSH', full_name: 'Washington Commanders' },
  home_team_score: 0, visitor_team_score: 7,
};

it('matches only regular finals by Eastern date, team aliases and exact scores', () => {
  expect(compareFinals([row], [final, { ...final, postseason: true }, { ...final, status_state: 'unknown' }]))
    .toMatchObject({ finals: 1, exact: 1 });
  expect(compareFinals([row], [{ ...final, home_team_score: null }]).issues.score).toBe(1);
  expect(compareFinals([{ ...row, away_score: '6' }], [final]).exact).toBe(0);
  expect(compareFinals([row, row], [final]).issues.identity).toBe(1);
  expect(compareFinals([row], [{ ...final, date: null }]).exact).toBe(0);
  expect(() => compareFinals([row], [final, final])).toThrow('Duplicate');
});

const nbaTeam = (id: number, abbreviation: string, full_name: string) => ({ id, abbreviation, full_name });
function nbaGame(overrides: Partial<NbaGame> = {}): NbaGame {
  return {
    id: 1, date: '2026-12-27', season: 2026, status_state: 'final', postseason: false,
    postponed: false, home_team_score: 110, visitor_team_score: 105,
    datetime: '2026-12-28T00:00:00Z', period: 5, ist_stage: null,
    home_team: nbaTeam(18, 'MIN', 'Minnesota Timberwolves'),
    visitor_team: nbaTeam(8, 'DEN', 'Denver Nuggets'), ...overrides,
  };
}

it('normalizes NBA games, includes counted Cup games and excludes postseason and the Cup final', () => {
  const observedAt = new Date('2026-12-28T18:00:00Z');
  const result = normalizeNba([
    nbaGame(),
    nbaGame({ id: 2, status_state: 'scheduled', datetime: '2026-12-29T03:30:00Z',
      home_team_score: 0, visitor_team_score: 0, period: 0, ist_stage: 'West Group B' }),
    nbaGame({ id: 3, postseason: true }),
    nbaGame({ id: 4, ist_stage: 'Championship', date: '2026-12-20' }),
    nbaGame({ id: 5, season: 2025, date: '2026-01-01', status_state: 'scheduled',
      datetime: null, home_team_score: 0, visitor_team_score: 0, period: 0 }),
  ], [2025, 2026], observedAt);
  expect(result.teams).toHaveLength(2);
  expect(result.games.map(g => g.id).sort()).toEqual(['1', '2', '5']);
  expect(result.games.find(g => g.id === '1')).toMatchObject({
    status: 'final', finish_type: 'overtime', home_score: 110, away_score: 105,
    final_at: '2026-12-28T03:00:00.000Z', observed_at: '2026-12-28T03:00:00.000Z', venue: 'home',
  });
  expect(result.games.find(g => g.id === '2')).toMatchObject({
    status: 'scheduled', home_score: null, away_score: null, starts_at: '2026-12-29T03:30:00.000Z',
    observed_at: observedAt.toISOString(),
  });
  expect(result.games.find(g => g.id === '5')).toMatchObject({ status: 'tbd', starts_at: null });
  expect(() => normalizeNba([nbaGame(), nbaGame()], [2026], observedAt)).toThrow('duplicate');
  expect(() => normalizeNba([nbaGame({ status_state: 'unknown' })], [2026], observedAt)).toThrow('unknown status');
  expect(() => normalizeNba([nbaGame({ home_team_score: 105 })], [2026], observedAt)).toThrow('tied final');
});

it('follows BALLDONTLIE cursors and retries a rate limit', async () => {
  vi.stubEnv('BALLDONTLIE_API_KEY', 'example');
  const urls: string[] = [];
  let calls = 0;
  vi.stubGlobal('fetch', async (url: URL | string, init: RequestInit) => {
    urls.push(String(url));
    expect(init.headers).toEqual({ Authorization: 'example' });
    calls++;
    if (calls === 1) return new Response('{}', { status: 429, headers: { 'Retry-After': '0' } });
    if (calls === 2) return Response.json({ data: [nbaGame()], meta: { next_cursor: 7 } });
    return Response.json({ data: [nbaGame({ id: 2, date: '2026-12-29', status_state: 'scheduled' })], meta: {} });
  });
  try {
    const result = await fetchNbaData(2, new Date('2026-12-28T18:00:00Z'));
    expect(result.summary).toMatchObject({ requests: 2 });
    expect(urls.at(-1)).toContain('cursor=7');
    expect(urls[1]).toContain('seasons%5B%5D=2025');
    expect(urls[1]).toContain('seasons%5B%5D=2026');
    expect(urls[1]).toContain('season_type=regular');
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});

it('restricts access to private probes and keeps credentials off the schedule request', async () => {
  expect(requirePermission('private', 'nfl', 'balldontlie', 'probe').capabilities).toEqual(['probe']);
  expect(() => requirePermission('public', 'nfl', 'balldontlie', 'probe')).toThrow('denied');
  vi.stubEnv('BALLDONTLIE_API_KEY', 'example');
  const urls: string[] = [];
  vi.stubGlobal('fetch', async (url: URL | string, init: RequestInit) => {
    urls.push(String(url));
    if (new URL(url).hostname === 'github.com') {
      expect(init.headers).toBeUndefined();
      return new Response('season,game_type,week,game_id,gameday,gametime,location,home_team,away_team,home_score,away_score\n2026,REG,1,a,2026-09-10,20:20,Home,LA,WAS,0,7');
    }
    expect(init.headers).toEqual({ Authorization: 'example' });
    return Response.json(urls.length === 1 ? { data: [final], meta: { next_cursor: 42 } } : { data: [], meta: {} });
  });
  try {
    expect(await probeScores()).toMatchObject({ requests: 2, exact: 1, status: 'partial' });
    expect(urls[1]).toContain('cursor=42');
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});

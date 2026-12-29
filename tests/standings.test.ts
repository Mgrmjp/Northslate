import { expect, it } from 'vitest';
import { leagueStandings } from '../src/domain/standings';

it('ranks NHL by points, points%, and regulation wins with W-L-OTL record', () => {
  const s = leagueStandings('nhl', [
    { homeId: 'A', awayId: 'B', homeScore: 3, awayScore: 2, finishType: 'overtime' },
    { homeId: 'A', awayId: 'C', homeScore: 4, awayScore: 1, finishType: 'regulation' },
    { homeId: 'B', awayId: 'C', homeScore: 2, awayScore: 1, finishType: 'shootout' },
  ]);
  // A: 2-0-0 (4 pts, 1 RW), B: 1-0-1 (3 pts, 0 RW), C: 0-1-1 (1 pt, SO loss)
  expect(s.get('A')).toEqual({ rank: 1, teams: 3, record: '2-0-0 · 4 pts' });
  expect(s.get('B')).toEqual({ rank: 2, teams: 3, record: '1-0-1 · 3 pts' });
  expect(s.get('C')).toEqual({ rank: 3, teams: 3, record: '0-1-1 · 1 pts' });
});

it('ranks PWHL using 3-2-1-0 points with RW-OTW-OTL-L record', () => {
  const s = leagueStandings('pwhl', [
    { homeId: 'A', awayId: 'B', homeScore: 4, awayScore: 1, finishType: 'regulation' },
    { homeId: 'B', awayId: 'A', homeScore: 3, awayScore: 2, finishType: 'overtime' },
    { homeId: 'B', awayId: 'C', homeScore: 2, awayScore: 1, finishType: 'shootout' },
  ]);
  // A: 1-0-1-0 = 4 pts (RW 1, OTL 1) | B: 0-2-0-1 = 4 pts (OTW 2, L 1) -> A wins tiebreak on points% (4/6 vs 4/9)
  // C: 0-0-1-0 = 1 pt (SO loss)
  expect(s.get('A')).toEqual({ rank: 1, teams: 3, record: '1-0-1-0 · 4 pts' });
  expect(s.get('B')).toEqual({ rank: 2, teams: 3, record: '0-2-0-1 · 4 pts' });
  expect(s.get('C')).toEqual({ rank: 3, teams: 3, record: '0-0-1-0 · 1 pts' });
});

it('ranks NBA by win% then point differential', () => {
  const s = leagueStandings('nba', [
    { homeId: 'A', awayId: 'C', homeScore: 110, awayScore: 100 },
    { homeId: 'B', awayId: 'C', homeScore: 120, awayScore: 100 },
  ]);
  // B and A both 1-0; B leads on +20 vs +10
  expect(s.get('B')).toEqual({ rank: 1, teams: 3, record: '1-0' });
  expect(s.get('A')).toEqual({ rank: 2, teams: 3, record: '1-0' });
  expect(s.get('C')).toEqual({ rank: 3, teams: 3, record: '0-2' });
});

it('counts NFL ties as half a win and includes ties only when present', () => {
  const s = leagueStandings('nfl', [
    { homeId: 'A', awayId: 'B', homeScore: 20, awayScore: 20 },
    { homeId: 'C', awayId: 'B', homeScore: 24, awayScore: 17 },
  ]);
  // C: 1-0 (1.000), A: 0-0-1 (.500), B: 0-1-1 (.250)
  expect(s.get('C')).toEqual({ rank: 1, teams: 3, record: '1-0' });
  expect(s.get('A')).toEqual({ rank: 2, teams: 3, record: '0-0-1' });
  expect(s.get('B')).toEqual({ rank: 3, teams: 3, record: '0-1-1' });
});

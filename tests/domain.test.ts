import { expect, it } from 'vitest';
import { localDateTime, scheduleRange } from '../src/domain/time';
import { freshness, nextGame, nextGameIds } from '../src/domain/schedule';
import { isFeatured, type FeaturedTeam } from '../src/domain/games';
import {
  displayPercentages, forecast, movMultiplier, percentageLabel, probabilities, ratingChange,
  type Game, type Version,
} from '../src/domain/forecast';

const game: Game = {
  id: 'target', league: 'nhl', phase: 'regular', season: 2026,
  homeId: 'wild', awayId: 'stars', venue: 'home', startsAt: 100,
};

it('keeps an upcoming game beyond a bye and distinguishes TBD, empty, complete and stale schedules', () => {
  const future = { date: '2027-01-03', startsAt: '2027-01-03T18:00:00Z' };
  const tbd = { date: '2026-12-30', startsAt: null };
  expect(nextGame([future, tbd], false, false)).toEqual({ game: future, status: 'Next confirmed game' });
  expect(nextGame([tbd], false, false).status).toBe('Next game not yet listed');
  expect(nextGame([], false, true).status).toBe('Regular season complete');
  expect(nextGame([future], true, false).status).toBe('Schedule unavailable');
  const clock = Date.parse('2026-12-26T14:00:00Z');
  expect(freshness(null, clock)).toBe('unavailable');
  expect(freshness('2026-12-25T01:00Z', clock)).toBe('unavailable');
  expect(freshness('2026-12-25T13:00Z', clock)).toBe('delayed');
  expect(freshness('2026-12-26T13:00Z', clock)).toBe('ready');
  const ids = nextGameIds([
    { id: 'tbd', league: 'nhl', homeId: 'wild', awayId: 'stars', startsAt: null },
    { id: 'nhl-1', league: 'nhl', homeId: 'wild', awayId: 'stars', startsAt: 100 },
    { id: 'nhl-2', league: 'nhl', homeId: 'wild', awayId: 'jets', startsAt: 200 },
    { id: 'nba-1', league: 'nba', homeId: 'wolves', awayId: 'suns', startsAt: 150 },
  ], [
    { league: 'nhl', teamId: 'wild', enabled: true },
    { league: 'nba', teamId: 'wolves', enabled: false },
  ]);
  expect([...ids]).toEqual(['nhl-1']);
});

it('uses Helsinki calendar days including both DST changes', () => {
  const winter = localDateTime(Date.parse('2026-12-26T23:30Z'));
  expect(winter.toPlainDateTime().toString()).toBe('2026-12-27T01:30:00');
  for (const [date, hours] of [['2026-03-29', 23], ['2026-10-25', 25]] as const) {
    const { start, end } = scheduleRange(date, date);
    expect(end - start).toBe(hours * 3600000);
    expect(localDateTime(end - 1).toPlainDate().toString()).toBe(date);
    expect(localDateTime(end).hour).toBe(0);
  }
  expect(() => scheduleRange('2026-02-29', '2026-03-01')).toThrow();
  expect(() => scheduleRange('2026-01-01', '2026-01-15')).toThrow();
  expect(() => scheduleRange('2026-01-01', '2026-01-01', 'Bad/Zone')).toThrow();
});

it('requires a configured regular-season participant in the same league', () => {
  const team: FeaturedTeam = { league: 'nhl', teamId: 'wild', enabled: true };
  expect(isFeatured(game, [])).toBe(false);
  expect(isFeatured(game, [{ ...team, league: 'nba' }])).toBe(false);
  expect(isFeatured(game, [{ ...team, enabled: false }])).toBe(false);
  expect(isFeatured({ ...game, phase: 'playoff' }, [team])).toBe(false);
  expect(isFeatured(game, [team])).toBe(true);
  expect(isFeatured(game, [{ ...team, teamId: 'stars' }])).toBe(true);
});

const opener = { ties: 0, finals: 0 };
it('reproduces Minnesota vs Dallas and updates both ratings', () => {
  const p = probabilities('nhl', 'home', 1530, 1490, opener);
  expect(p.home).toBeCloseTo(0.5993968, 7);
  const delta = ratingChange('nhl', p, 1);
  expect(1530 + delta).toBeCloseTo(1536.41);
  expect(1490 - delta).toBeCloseTo(1483.59);
  expect(displayPercentages('nhl', p)).toEqual({ home: 60, away: 40, tie: 0 });
  expect(probabilities('nba', 'home', 1500, 1500, opener).bonus).toBe(55);
  expect(probabilities('nba', 'unknown', 1500, 1500, opener).home).toBe(0.5);
});

it('keeps NFL neutral opener symmetric and allocates fractional units stably', () => {
  const p = probabilities('nfl', 'neutral', 1500, 1500, opener);
  expect(p).toEqual({ home: 0.4975, away: 0.4975, tie: 0.005, bonus: 0 });
  expect(displayPercentages('nfl', p)).toEqual({ home: 49.75, away: 49.75, tie: 0.5 });
  expect(displayPercentages('nba', { home: 0.375, away: 0.625, tie: 0 }).home).toBe(38);
  expect(percentageLabel('nfl', 0, 0.0002)).toBe('<0.1%');
  for (let i = 0; i < 500; i++) {
    const raw = probabilities('nfl', 'home', 1400 + i, 1500, { ties: 2, finals: 500 });
    expect(raw.home + raw.away + raw.tie).toBeCloseTo(1, 12);
    const shown = displayPercentages('nfl', raw);
    expect(shown.home + shown.away + shown.tie).toBeCloseTo(100, 10);
  }
});

const finals = Array.from({ length: 5 }, (_, i) => ({
  ...game, id: String(i), startsAt: i, status: 'final' as const, homeScore: 3, awayScore: 2,
  revision: 1, finalAt: i + 10, observedAt: i + 11,
}));

it('withholds partial histories and replays only corrections known by cutoff', () => {
  expect(forecast(game, finals, 14)).toEqual({ reason: 'insufficient-history' });
  expect(forecast(game, finals, 100)).toEqual({ reason: 'not-pregame' });
  const pending: Version = { ...game, id: 'other', startsAt: 18, status: 'scheduled', revision: 1, observedAt: 1 };
  expect(forecast(game, [...finals, pending], 20)).toEqual({ reason: 'unresolved' });
  const correction = { ...finals[0]!, homeScore: 1, revision: 2, observedAt: 30 };
  const before = forecast(game, finals, 20);
  expect(forecast(game, [correction, ...finals.toReversed()], 20)).toEqual(before);
  const after = forecast(game, [...finals, correction], 30);
  const next = forecast({ ...game, season: 2027 }, finals, 20);
  if ('reason' in before || 'reason' in after || 'reason' in next) throw Error('Expected forecast');
  expect(before.limitedHistory).toBe(true);
  expect(after.home).toBeLessThan(before.home);
  expect(next.homeRating - 1500).toBeCloseTo((before.homeRating - 1500) * 0.7);
});

it('uses only five NFL seasons for ties and preserves rating totals', () => {
  const nfl = { ...game, league: 'nfl' as const };
  const records = finals.map((row, i) => ({
    ...row, league: nfl.league, season: i ? 2022 : 2021, homeScore: 2,
  }));
  const p = forecast(nfl, records, 20);
  if ('reason' in p) throw Error('Expected forecast');
  expect(p.tie).toBe(5 / 204);
  expect(p.homeRating + p.awayRating).toBeCloseTo(3000, 10);
  expect(p.homeRating).toBeLessThan(1500);
});

it('scales updates by margin of victory, dampens NHL OT/SO, and adjusts for rest', () => {
  expect(movMultiplier('nba', 20, 0)).toBeGreaterThan(movMultiplier('nba', 2, 0));
  expect(movMultiplier('nfl', 21, 0)).toBeGreaterThan(movMultiplier('nfl', 3, 0));
  expect(movMultiplier('nhl', 4, 0)).toBeGreaterThan(1);
  const dated = finals.map((g, i) => ({
    ...g, date: `2026-12-${String(10 + i * 2).padStart(2, '0')}`,
    finishType: i === 4 ? 'shootout' : 'regulation',
  }));
  const reg = forecast({ ...game, date: '2026-12-22' }, dated.map(g => ({ ...g, finishType: 'regulation' })), 20);
  const so = forecast({ ...game, date: '2026-12-22' }, dated, 20);
  const b2b = forecast({ ...game, date: '2026-12-19' }, dated, 20);
  if ('reason' in reg || 'reason' in so || 'reason' in b2b) throw Error('Expected forecast');
  expect(so.homeRating).toBeLessThan(reg.homeRating);
  expect(b2b.bonus).toBe(30); // both teams played on 2026-12-18 so B2B cancels
  const homeOnlyB2b = forecast(
    { ...game, awayId: 'other', date: '2026-12-19' },
    [...dated, ...dated.map((g, i) => ({ ...g, id: `o${i}`, homeId: 'other', awayId: 'x', date: `2026-12-${String(1 + i * 2).padStart(2, '0')}` }))],
    20,
  );
  if ('reason' in homeOnlyB2b) throw Error('Expected forecast');
  expect(homeOnlyB2b.bonus).toBe(5);
});

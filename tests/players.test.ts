import { expect, it } from 'vitest';
import { playerToWatch, type Candidate, type ComparisonWindow, type PlayerLine } from '../src/domain/players';

const cutoff = Date.parse('2026-12-26T12:00Z');
const window: ComparisonWindow = {
  league: 'nhl', season: 2026, opponentId: 'stars', cutoff, completeFrom: Date.parse('2024-10-01'),
};
function line(i: number, opponentId: string): PlayerLine {
  return {
    gameId: String(i), season: 2026, teamId: i === 0 ? 'old-club' : 'wild', opponentId,
    finalAt: cutoff - (i + 1) * 86400000, observedAt: cutoff, revision: 1, played: true,
  };
}
const meetings = [2, 1, 2, 0, 3].map((goals, i) => ({ ...line(i, 'stars'), goals, assists: 0 }));
const others = Array.from({ length: 60 }, (_, i) => ({
  ...line(i + 5, 'other'), goals: 0, assists: i < 54 ? 1 : 0,
}));
const north: Candidate = {
  playerId: 'north', role: 'skater', rosterBasis: 'active', lines: [...meetings, ...others],
};

it('reproduces the five meetings, including a zero and a previous club', () => {
  const result = playerToWatch([north], window);
  if (!result.player) throw Error('Expected North to qualify');
  expect(result.player).toMatchObject({
    opponentSum: 8, opponentMean: 1.6, opponentCount: 5, otherMean: 0.9,
    otherSum: 54, otherCount: 60, above: 4,
  });
  expect(result.player.score).toBeCloseTo(0.4321, 4);
  expect(result.player.meetings[0]?.teamId).toBe('old-club');
  expect(playerToWatch([north, { ...north, playerId: 'alex' }], window).player?.playerId).toBe('alex');
});

it('distinguishes missing coverage from insufficient samples and stale meetings', () => {
  expect(playerToWatch([north], { ...window, completeFrom: null }).status).toBe('unavailable');
  const one = { ...meetings[0]!, goals: 4 };
  const lines = [one, ...others, { ...meetings[1]!, played: false },
    { ...meetings[2]!, assists: null }, { ...meetings[3]!, observedAt: cutoff + 1 }];
  expect(playerToWatch([{ ...north, lines }], window).status).toBe('empty');
  expect(playerToWatch([{ ...north, lines: [...meetings, ...others.slice(0, 29)] }], window).status).toBe('empty');
  expect(playerToWatch([north], { ...window, cutoff: Date.parse('2028-07-01') }).status).toBe('empty');
});

it('counts zero yards at three targets, excludes two targets on both sides', () => {
  const lines = Array.from({ length: 17 }, (_, i) => ({
    ...line(i, i < 4 ? 'stars' : 'other'), targets: i === 3 || i === 4 ? 2 : 3,
    receivingYards: i === 0 ? 0 : i < 4 ? 90 : 30,
  }));
  const player = { ...north, role: 'WR' as const, lines };
  const nfl = { ...window, league: 'nfl' as const };
  expect(playerToWatch([player], nfl).player).toMatchObject({
    opponentMean: 60, opponentCount: 3, otherCount: 12, otherMean: 30,
  });
  expect(playerToWatch([{ ...player, lines: lines.slice(1) }], nfl).status).toBe('empty');
});

it('accepts NBA positive minutes and exact lift, excludes unconfirmed zero minutes', () => {
  const lines = north.lines.map(row => ({
    ...row, played: null, seconds: 60, points: row.opponentId === 'stars' ? 12 : 8,
  }));
  const nba = { ...window, league: 'nba' as const };
  const player = { ...north, role: 'basketball' as const, lines };
  expect(playerToWatch([player], nba).player?.lift).toBe(4);
  lines[0]!.seconds = lines[1]!.seconds = 0;
  expect(playerToWatch([player], nba).status).toBe('empty');
});

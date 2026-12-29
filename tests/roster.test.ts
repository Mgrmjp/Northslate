import { expect, it } from 'vitest';
import type { Game, Version } from '../src/domain/forecast';
import { playerToWatch } from '../src/domain/players';
import { resolveCandidates, type Appearance, type RosterEntry } from '../src/domain/roster';

const game: Game = {
  league: 'nhl', season: 2026, id: 'preview', homeId: 'wild', awayId: 'stars',
  phase: 'regular', startsAt: 110, venue: 'home',
};
const history = [70, 80, 90].map(t => ({
  ...game, id: `g${t}`, startsAt: t - 1, finalAt: t, observedAt: t, revision: 1,
  status: 'final', homeScore: 2, awayScore: 1,
} satisfies Version));
const active: RosterEntry = {
  playerId: 'north', teamId: 'wild', role: 'skater', status: 'active',
  observedAt: 95, effectiveFrom: 95, effectiveTo: null,
};
const line: Appearance = {
  gameId: 'g80', playerId: 'north', teamId: 'wild', opponentId: 'stars',
  position: 'C', observedAt: 80, revision: 1, played: true, goals: 0, assists: 0,
};
const moved = { ...active, teamId: 'stars' };
const empty = { home: [], away: [] };
function resolve(roster: RosterEntry[], lines = [line], results: Version[] = history) {
  return resolveCandidates(game, results, roster, lines, 100);
}

it('keeps the previous club in history and respects when a transfer took effect and became known', () => {
  const former = { ...active, effectiveFrom: 60, observedAt: 60 };
  const traded = resolve([moved, former]);
  expect(traded.home).toEqual([]);
  expect(traded.away[0]).toMatchObject({ playerId: 'north', rosterBasis: 'active', lines: [{ teamId: 'wild' }] });
  for (const future of [{ ...moved, observedAt: 101 }, { ...moved, effectiveFrom: 101 }]) {
    expect(resolve([former, future])).toEqual(resolve([former]));
  }
  expect(resolve([active, moved])).toEqual(empty);
  expect(resolve([moved, active])).toEqual(empty);
});

it('excludes unavailable, disputed, expired and superseded roster entries', () => {
  for (const status of ['unavailable', 'unresolved', 'stale']) {
    expect(resolve([{ ...active, status }])).toEqual(empty);
  }
  expect(resolve([{ ...active, effectiveTo: 100 }])).toEqual(empty);
  expect(resolve([active, { ...active, playerId: 'other', observedAt: 100 }])).toEqual(empty);
  expect(resolve([{ ...active, playerId: 'other' }])).toEqual(empty);
  expect(resolve([{ ...active, role: 'G' }])).toEqual(empty);
});

it('requires a confirmed appearance in the team’s last two current-season finals for fallback', () => {
  const season = { ...active, status: 'season' };
  expect(resolve([season]).home[0]?.rosterBasis).toBe('recent');
  expect(resolve([], [{ ...line, played: null, seconds: 1 }]).home[0]?.rosterBasis).toBe('recent');
  expect(resolve([], [{ ...line, played: null, seconds: 0 }])).toEqual(empty);
  expect(resolve([], [{ ...line, played: false }])).toEqual(empty);
  expect(resolve([], [{ ...line, gameId: 'g70' }])).toEqual(empty);
  expect(resolve([], [line], history.map(g => ({ ...g, season: 2025 })))).toEqual(empty);
  expect(resolve([], [line], history.map(g => ({ ...g, observedAt: 101 })))).toEqual(empty);
  expect(resolve([], [line], history.map(g => ({ ...g, phase: 'playoff' })))).toEqual(empty);
  expect(resolve([], [line], history.map(g => ({ ...g, finalAt: 100 })))).toEqual(empty);
});

it('uses only known participation corrections and suppresses ambiguous recent teams', () => {
  const correction = { ...line, revision: 2, played: false, observedAt: 100 };
  expect(resolve([], [correction, line])).toEqual(empty);
  expect(resolve([], [line, { ...correction, observedAt: 101 }])).toEqual(resolve([]));
  const stars = { ...line, gameId: 'g90', teamId: 'stars', opponentId: 'wild', observedAt: 90 };
  expect(resolve([], [line, stars])).toEqual(empty);
  expect(resolve([moved], [line, stars]).away[0]?.rosterBasis).toBe('active');
  const thirdClub = { ...stars, gameId: 'third', teamId: 'other', opponentId: 'stars', observedAt: 92 };
  const later = { ...history[2]!, id: 'third', homeId: 'other', finalAt: 92, observedAt: 92 };
  expect(resolve([], [line, thirdClub], [...history, later])).toEqual(empty);
  expect(resolve([active], [line, thirdClub], [...history, { ...later, finalAt: 100 }])).toEqual(resolve([active]));
});

it('keeps missing coverage separate from a recent player with too few observations', () => {
  const { home } = resolve([]);
  const window = { league: game.league, season: game.season, opponentId: game.awayId, cutoff: 100 };
  expect(playerToWatch(home, { ...window, completeFrom: null }).status).toBe('unavailable');
  expect(playerToWatch(home, { ...window, completeFrom: 60 }).status).toBe('empty');
});

import { expect, it } from 'vitest';
import { compactInsight, formatHeadline, playerStories, selectStories, spacingStories, teamStories, type Result, type Story } from '../src/domain/stories';
import type { Candidate, PlayerLine } from '../src/domain/players';
import { score } from '../src/domain/evaluate';

const home = { id: 'a', name: 'North', abbr: 'NOR' };
const away = { id: 'b', name: 'South', abbr: 'SOU' };
const games: Result[] = Array.from({ length: 5 }, (_, i) => ({
  gameId: `${i}`, date: `2026-12-${25 - i}`, revision: 1, home, away,
  homeScore: 3, awayScore: 2, venue: 'home', finishType: 'overtime',
}));
const date = '2026-12-26';
const target = { gameId: 'target', revision: 1, date, scheduled: true };
const ids = (facts: Story[]) => facts.map(f => Number(f.ruleId));
const team = (results: Result[]) => teamStories('nhl', home, 'home', results, results, date);
const spacing = (prior: Result[]) => spacingStories('nhl', target, [home, away], [prior, prior.slice(3)]);
const split = games.map((g, i) => i % 2 ? { ...g, awayScore: 4 } : g);

for (const rule of [1,2,3,4,5,6,7,8,9,10,11]) {
  it(`qualifies rule ${rule} and suppresses incomplete samples`, () => {
    const positive = rule === 6 ? split : games;
    expect(ids([...team(positive), ...spacing(positive)])).toContain(rule);
    expect(ids([...team([]), ...spacing([])])).not.toContain(rule);
  });
}
it('respects neutral sites, tie outcomes and uncertain rest intervals', () => {
  const ties = games.map(g => ({ ...g, homeScore: 2, venue: 'neutral', finishType: null }));
  expect(ids(team(ties))).toEqual([7]);
  expect(ids(teamStories('nhl', home, 'neutral', games, [], date))).not.toContain(3);
  expect(spacing([{ ...games[0]!, date: '2026-11-30' }])).toEqual([]);
});

function individual(role: Candidate['role'], stats: Partial<PlayerLine>, complete = true) {
  const lines = Array.from({ length: 33 }, (_, i) => ({
    gameId: `${i}`, opponentId: i < 3 ? 'b' : 'c', teamId: 'a', season: 2026,
    observedAt: 50, finalAt: 48 - i, played: true, revision: 1, ...stats,
  }));
  const dates = new Map(lines.map(l => [l.gameId, { gameId: l.gameId, revision: 1, date }]));
  return playerStories({ playerId: 'p', role, rosterBasis: 'active', lines }, 'North', 'a', 'b', 2026, dates, complete);
}
const examples: [number, Candidate['role'], Partial<PlayerLine>][] = [
  [13, 'skater', { goals: 0, assists: 1 }], [14, 'skater', { goals: 1, assists: 0 }],
  [15, 'basketball', { points: 25 }], [16, 'basketball', { points: 10, rebounds: 10 }],
  [17, 'QB', { attempts: 15, passingTouchdowns: 2, passingYards: 180 }],
  [18, 'RB', { carries: 5, rushingYards: 100 }], [19, 'TE', { targets: 3, receivingYards: 80 }],
  [20, 'skater', { goals: 0, assists: 3 }],
];
for (const [rule, role, stats] of examples) {
  it(`qualifies player rule ${rule} and rejects unknown production`, () => {
    expect(ids(individual(role, stats))).toContain(rule);
    expect(ids(individual(role, {}))).not.toContain(rule);
  });
}
it('requires three qualifying comparisons for rule 12', () => {
  const lines = Array.from({ length: 33 }, (_, i) => ({
    gameId: String(i), season: 2026, finalAt: 48 - i, revision: 1, observedAt: 50, teamId: 'a',
    opponentId: i < 3 ? 'b' : 'c', points: i < 3 ? 20 : 10, played: true,
  }));
  const dates = new Map(lines.map(l => [l.gameId, { gameId: l.gameId, revision: 1, date }]));
  const facts = () => playerStories({ playerId: 'p', role: 'basketball', rosterBasis: 'active', lines },
    'North', 'a', 'b', 2026, dates, false);
  expect(ids(facts())).toContain(12);
  lines[0]!.points = 10;
  expect(ids(facts())).not.toContain(12);
});
it('selects by priority without duplicating families or player highlights', () => {
  const stars = individual('skater', { goals: 3, assists: 0 });
  expect(ids(individual('skater', { goals: 3, assists: 0 }, false))).not.toContain(20);
  const facts = [...team(split), ...spacing(games), ...stars];
  const selected = selectStories(facts, ['p']);
  expect(ids(selected)).toEqual([5,8]);
  expect(selectStories(facts.toReversed(), ['p'])).toEqual(selected);
  expect(selectStories(facts, []).filter(f => f.playerId === 'p')).toHaveLength(1);
});
it('scores multiclass forecasts, including ties and sparse bins', () => {
  const result = score([{ p: { home: .4, away: .5, tie: .1 }, result: 'tie' }]);
  expect(result.brier).toBeCloseTo(1.22);
  expect(result.logLoss).toBeCloseTo(-Math.log(.1));
  expect(result.bins[4]).toMatchObject({ count: 1, sparse: true, predicted: .4, observed: 0 });
  expect(score([]).logLoss).toBeNull();
});

it('formats headlines with concise sports kickers and localized date spans', () => {
  expect(formatHeadline('Denver Nuggets play on consecutive dates: 2026-12-27 and 2026-12-28.', 'Europe/Helsinki'))
    .toEqual({ kicker: 'Back-to-back', meta: '27.–28.12.', text: 'Denver Nuggets playing back-to-back.' });
  expect(formatHeadline('Denver Nuggets play on consecutive dates: 2026-12-31 and 2027-01-01.', 'America/Chicago'))
    .toEqual({ kicker: 'Back-to-back', meta: 'Dec 31 – Jan 1', text: 'Denver Nuggets playing back-to-back.' });
  expect(formatHeadline('Scheduled off days: MIN 2, DEN 0.', 'Europe/Helsinki'))
    .toEqual({ kicker: 'Rest', meta: '', text: 'Off days: MIN 2 · DEN 0' });
  expect(formatHeadline('Four of their last five meetings ended one goal apart.', 'Europe/Helsinki'))
    .toEqual({ kicker: 'Head-to-head', meta: '', text: 'Four of their last five meetings ended one goal apart.' });
  const losses = games.map(g => ({ ...g, homeScore: 1, awayScore: 4 }));
  const skid = teamStories('nhl', home, 'home', losses, [], date).find(s => Number(s.ruleId) === 2);
  expect(skid?.headline).toBe('North have lost at least 5 straight games.');
  expect(formatHeadline(skid!.headline, 'Europe/Helsinki').kicker).toBe('Losing streak');
});

it('compresses headlines into compact schedule pills', () => {
  const nhl = { home: { name: 'Minnesota Wild', abbr: 'MIN' }, away: { name: 'Vegas Golden Knights', abbr: 'VGK' } };
  const nba = { home: { name: 'Denver Nuggets', abbr: 'DEN' }, away: { name: 'Minnesota Timberwolves', abbr: 'MIN' } };
  const nfl = { home: { name: 'New York Jets', abbr: 'NYJ' }, away: { name: 'Minnesota Vikings', abbr: 'MIN' } };
  expect(compactInsight('Minnesota Wild have lost 3 straight games.', nhl)).toBe('Wild L3');
  expect(compactInsight('Minnesota Wild have won 3 straight games.', nhl)).toBe('Wild W3');
  expect(compactInsight('Denver Nuggets play on consecutive dates: 2026-12-27 and 2026-12-28.', nba)).toBe('DEN B2B');
  expect(compactInsight('New York Jets won 4 of their last five games.', nfl)).toBe('NYJ W4/5');
  expect(compactInsight('Four of their last five meetings ended one goal apart.', nhl)).toBe('Close H2H');
  expect(compactInsight('Scheduled off days: MIN 3, HAM 1.', nhl)).toBe('MIN +2d');
  expect(compactInsight('Scheduled off days: MIN 1, DEN 3.', nba)).toBe('DEN +2d');
  expect(compactInsight('Minnesota Wild won 4 of their last five home games.', nhl)).toBe('Wild H 4/5');
});

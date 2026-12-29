import type { League, Matchup } from './games';

export const rules = {
  nhl: { k: 16, home: 30, retention: 0.7, fullHistory: 20, b2b: -25, bye: 0 },
  nba: { k: 20, home: 55, retention: 0.7, fullHistory: 20, b2b: -30, bye: 0 },
  nfl: { k: 28, home: 45, retention: 0.6, fullHistory: 10, b2b: 0, bye: 25 },
  pwhl: { k: 16, home: 30, retention: 0.7, fullHistory: 10, b2b: -25, bye: 0 },
};

type Venue = 'home' | 'neutral' | 'unknown';
type Chances = { home: number; away: number; tie: number };

export interface Game extends Matchup {
  id: string;
  season: number;
  venue: Venue;
  startsAt: number | null;
  date?: string;
}

export type Version = Game & {
  revision: number;
  observedAt: number;
  finishType?: string | null;
} & (
  | { status: 'scheduled' | 'tbd' | 'started' | 'postponed' | 'cancelled' }
  | { status: 'final'; finalAt: number; homeScore: number; awayScore: number }
);

export function probabilities(league: League, venue: Venue, homeRating: number,
  awayRating: number, prior: { ties: number; finals: number }, restDiff = 0) {
  const bonus = (venue === 'home' ? rules[league].home : 0) + restDiff;
  const q = 1 / (1 + 10 ** ((awayRating - homeRating - bonus) / 400));
  const tie = league === 'nfl' ? (prior.ties + 1) / (prior.finals + 200) : 0;
  return { home: (1 - tie) * q, away: (1 - tie) * (1 - q), tie, bonus };
}

export function movMultiplier(league: League, margin: number, winnerDiff: number) {
  const mov = Math.abs(margin);
  if (mov === 0) return 1;
  if (league === 'nba') return ((mov + 3) ** 0.8) / Math.max(2, 7.5 + 0.006 * winnerDiff);
  if (league === 'nfl') return Math.log(mov + 1) * (2.2 / Math.max(0.5, 0.001 * winnerDiff + 2.2));
  return Math.max(1, 0.6686 * Math.log(mov) + 0.8048);
}

export function ratingChange(league: League, chances: Chances, observed: number,
  margin = 0, winnerDiff = 0) {
  const mult = margin ? movMultiplier(league, margin, winnerDiff) : 1;
  return rules[league].k * mult * (observed - (chances.home + chances.tie / 2));
}

function restBonus(league: League, prev: { season: number; date?: string } | undefined,
  season: number, date?: string) {
  if (!prev || prev.season !== season || !prev.date || !date) return 0;
  const gap = Temporal.PlainDate.from(prev.date).until(date).days;
  if (gap === 1 && rules[league].b2b) return rules[league].b2b;
  if (gap >= 10 && gap <= 18 && rules[league].bye) return rules[league].bye;
  return 0;
}

export function knownGames(target: Game, history: readonly Version[], cutoff: number) {
  const latest = new Map<string, Version>();
  for (const game of history) {
    if (game.league !== target.league || game.observedAt > cutoff || game.id === target.id) continue;
    if (game.revision > (latest.get(game.id)?.revision ?? -1)) latest.set(game.id, game);
  }
  return latest;
}

// The target is the schedule revision known at cutoff. History is league-wide.
export function forecast(target: Game, history: readonly Version[], cutoff: number,
  initialRatings?: ReadonlyMap<string, number>) {
  const { league, homeId, awayId } = target;
  if (target.phase !== 'regular' || target.startsAt === null || target.startsAt <= cutoff) {
    return { reason: 'not-pregame' } as const;
  }
  const latest = knownGames(target, history, cutoff);
  const finals: Extract<Version, { status: 'final' }>[] = [];
  for (const game of latest.values()) {
    if (game.phase !== 'regular' || game.status === 'cancelled' || game.status === 'postponed') continue;
    if (game.status === 'final' && game.finalAt < cutoff) {
      if (league !== 'nfl' && game.homeScore === game.awayScore) throw new Error('Invalid tie');
      finals.push(game);
    } else if (game.status === 'started' || (game.startsAt !== null && game.startsAt <= cutoff)) {
      if ([game.homeId, game.awayId].some(id => id === homeId || id === awayId)) {
        return { reason: 'unresolved' } as const;
      }
    }
  }
  finals.sort((a, b) => a.finalAt - b.finalAt || a.id.localeCompare(b.id));
  const ratings = new Map<string, { value: number; season: number; count: number; date?: string }>();
  const bySeason = new Map<number, { ties: number; finals: number }>();
  function rating(id: string, season: number) {
    const previous = ratings.get(id);
    if (!previous) return initialRatings?.get(id) ?? 1500;
    return 1500 + (previous.value - 1500) * rules[league].retention ** (season - previous.season);
  }
  function predict(game: Game) {
    const homeRating = rating(game.homeId, game.season);
    const awayRating = rating(game.awayId, game.season);
    const restDiff = restBonus(league, ratings.get(game.homeId), game.season, game.date)
      - restBonus(league, ratings.get(game.awayId), game.season, game.date);
    const prior = { ties: 0, finals: 0 };
    if (league === 'nfl') {
      for (let year = game.season - 4; year <= game.season; year++) {
        const record = bySeason.get(year);
        prior.ties += record?.ties ?? 0;
        prior.finals += record?.finals ?? 0;
      }
    }
    return { homeRating, awayRating, ...probabilities(league, game.venue, homeRating, awayRating, prior, restDiff) };
  }
  const count = (id: string) => ratings.get(id)?.count ?? 0;
  for (const game of finals) {
    const p = predict(game);
    const margin = game.homeScore - game.awayScore;
    let result: number = margin === 0 ? 0.5 : margin > 0 ? 1 : 0;
    if ((league === 'nhl' || league === 'pwhl') && margin !== 0 && (game.finishType === 'overtime' || game.finishType === 'shootout')) {
      const credit = game.finishType === 'shootout' ? 0.65 : 0.75;
      result = margin > 0 ? credit : 1 - credit;
    }
    const homeEdge = p.homeRating + p.bonus - p.awayRating;
    const winnerDiff = margin > 0 ? homeEdge : margin < 0 ? -homeEdge : 0;
    const delta = ratingChange(league, p, result, margin, winnerDiff);
    const { season } = game;
    ratings.set(game.homeId, { value: p.homeRating + delta, season, count: count(game.homeId) + 1, date: game.date });
    ratings.set(game.awayId, { value: p.awayRating - delta, season, count: count(game.awayId) + 1, date: game.date });
    const record = bySeason.get(season) ?? { ties: 0, finals: 0 };
    record.finals++;
    if (margin === 0) record.ties++;
    bySeason.set(season, record);
  }
  const minimum = Math.min(count(homeId), count(awayId));
  if (minimum < 5) return { reason: 'insufficient-history' } as const;
  return {
    ...predict(target), model: `${league}-elo-v2`, asOf: cutoff,
    limitedHistory: minimum < rules[league].fullHistory, venue: target.venue,
  };
}

export function displayPercentages(league: League, p: Chances) {
  const scale = league === 'nfl' ? 10 : 1;
  const outcomes = ['home', 'away', 'tie'] as const;
  const units = { home: 0, away: 0, tie: 0 };
  const fractions = outcomes.map(key => {
    const raw = p[key] * (100 * scale);
    units[key] = Math.floor(raw);
    return { key, remainder: raw - units[key] };
  });
  const missing = 100 * scale - units.home - units.away - units.tie;
  fractions.sort((a, b) => b.remainder - a.remainder);
  for (const { key } of fractions.slice(0, missing)) units[key]++;
  if (p.home === p.away && units.home !== units.away) {
    const hundredths = Math.round(p.home * 10000);
    return { home: hundredths / 100, away: hundredths / 100, tie: (10000 - 2 * hundredths) / 100 };
  }
  return { home: units.home / scale, away: units.away / scale, tie: units.tie / scale };
}

export function percentageLabel(league: League, percent: number, raw: number) {
  if (league === 'nfl' && percent === 0 && raw > 0) return '<0.1%';
  return `${percent.toFixed(league === 'nfl' ? (Number.isInteger(percent * 10) ? 1 : 2) : 0)}%`;
}

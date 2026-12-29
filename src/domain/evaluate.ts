import { forecast, knownGames } from './forecast';
import type { Fixture, Season } from '../db/season';

type Probabilities = { home: number; away: number; tie: number };
type Outcome = keyof Probabilities;
const outcomes: Outcome[] = ['home', 'away', 'tie'];

export function score(predictions: { p: Probabilities; result: Outcome }[]) {
  const bins = Array.from({ length: 10 }, (_, i) => ({ lower: i / 10, count: 0, wins: 0, sum: 0 }));
  let brier = 0;
  let loss = 0;
  for (const { p, result } of predictions) {
    for (const outcome of outcomes) brier += (p[outcome] - Number(result === outcome)) ** 2;
    loss -= Math.log(Math.max(p[result], 1e-12));
    const bin = bins[Math.min(9, Math.floor(p.home * 10))]!;
    bin.count++;
    bin.sum += p.home;
    if (result === 'home') bin.wins++;
  }
  const count = predictions.length;
  return {
    brier: count ? brier / count : null, logLoss: count ? loss / count : null,
    bins: bins.map(({ lower, count, wins, sum }) => ({
      lower, count, sparse: count < 30, predicted: count ? sum / count : null, observed: count ? wins / count : null,
    })),
  };
}

export function walkForward({ history, league, ratings, manifest }: Pick<Season, 'history' | 'league' | 'ratings' | 'manifest'>) {
  const latest = new Map<string, Fixture>();
  for (const g of history) {
    if (g.observedAt <= +manifest.observedAt && g.revision > (latest.get(g.id)?.revision ?? -1)) latest.set(g.id, g);
  }
  const finals = [...latest.values()].filter(g => g.status === 'final')
    .filter(g => g.phase === 'regular' && g.finalAt < +manifest.observedAt)
    .sort((a, b) => a.finalAt - b.finalAt || a.id.localeCompare(b.id));
  const season = Math.max(...finals.map(g => g.season));
  const sample = finals.filter(g => g.season === season);
  const predictions = [];
  const excluded: Record<string, number> = {};
  for (const game of sample) {
    if (!game.startsAt) {
      excluded.unknownStart = (excluded.unknownStart ?? 0) + 1;
      continue;
    }
    const cutoff = game.startsAt - 1;
    const p = forecast(game, history, cutoff, ratings);
    if (p.reason) {
      excluded[p.reason] = (excluded[p.reason] ?? 0) + 1;
      continue;
    }
    let decisive = 0;
    let wins = 0;
    for (const prior of knownGames(game, history, cutoff).values()) {
      if (prior.phase !== 'regular' || prior.status !== 'final' || prior.finalAt >= cutoff ||
          prior.homeScore === prior.awayScore || prior.venue !== 'home') continue;
      decisive++;
      if (prior.homeScore > prior.awayScore) wins++;
    }
    const baseline = (q: number) => ({ home: (1 - p.tie) * q, away: (1 - p.tie) * (1 - q), tie: p.tie });
    const result: Outcome = game.homeScore === game.awayScore ? 'tie' : game.homeScore > game.awayScore ? 'home' : 'away';
    predictions.push({ p, result, equal: baseline(.5), rolling: baseline(game.venue === 'home' ? (wins + 1) / (decisive + 2) : .5) });
  }
  const { bins, ...scores } = score(predictions);
  const rolling = score(predictions.map(({ rolling: p, result }) => ({ p, result })));
  const equal = score(predictions.map(({ equal: p, result }) => ({ p, result })));
  const eligible = sample.length;
  const predicted = predictions.length;
  return {
    league, model: `${league}-elo-v2`, reconstructed: true, eligible, predicted,
    fromDate: sample[0]?.date ?? manifest.from, toDate: sample.at(-1)?.date ?? manifest.to,
    scores: { ...scores, coverage: eligible ? predicted / eligible : 0, excluded,
      gate: predicted < 200 ? 'insufficient' : scores.logLoss! <= rolling.logLoss! ? 'elo' : 'rolling' },
    baselines: { equal, rolling }, bins,
  };
}

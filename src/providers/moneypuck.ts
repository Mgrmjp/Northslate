import { parse } from 'csv-parse/sync';
import { probabilities, ratingChange, rules } from '../domain/forecast';
import { WorkerError } from '../worker-error';

const url = 'https://moneypuck.com/moneypuck/playerData/careers/gameByGame/all_teams.csv';
const aliases: Record<string, string> = {
  'T.B': 'TBL', 'N.J': 'NJD', 'L.A': 'LAK', 'S.J': 'SJS', ARI: 'UTA',
};
const norm = (raw: string) => aliases[raw.trim()] ?? raw.trim();

export function computeMoneyPuckSeed(
  csvText: string,
  teams: readonly { id: string; abbr: string }[],
  beforeSeason: number,
  fromSeason = beforeSeason - 6,
) {
  const abbrToId = new Map(teams.map(t => [t.abbr, t.id]));
  const rows = parse(csvText, {
    bom: true, columns: true, skip_empty_lines: true,
  }) as Record<string, string>[];
  const games = rows
    .filter(r => r.situation === 'all' && r.home_or_away === 'HOME' && r.playoffGame === '0')
    .map(r => ({
      season: Number(r.season), date: r.gameDate ?? '', id: r.gameId ?? '',
      home: norm(r.team ?? ''), away: norm(r.opposingTeam ?? ''),
      gf: Number(r.goalsFor), ga: Number(r.goalsAgainst),
      xgPct: Number(r.xGoalsPercentage),
      iceTime: Number(r.iceTime),
    }))
    .filter(g => g.season >= fromSeason && g.season < beforeSeason && Number.isFinite(g.gf) && Number.isFinite(g.ga))
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  if (!games.length) throw new WorkerError('MoneyPuck: no regular-season games in window');

  const ratings = new Map<string, { value: number; season: number }>();
  const get = (abbr: string, season: number) => {
    const prev = ratings.get(abbr);
    if (!prev) return 1500;
    return 1500 + (prev.value - 1500) * rules.nhl.retention ** (season - prev.season);
  };
  for (const g of games) {
    const homeRating = get(g.home, g.season);
    const awayRating = get(g.away, g.season);
    const p = probabilities('nhl', 'home', homeRating, awayRating, { ties: 0, finals: 0 });
    const margin = g.gf - g.ga;
    const isOt = g.iceTime > 3600;
    const goalResult = margin === 0 ? 0.5 : isOt ? (margin > 0 ? 0.75 : 0.25) : (margin > 0 ? 1 : 0);
    // Blend actual outcomes (65%) with MoneyPuck xG share (35%) to reduce single-season hockey noise.
    const observed = Number.isFinite(g.xgPct) && g.xgPct > 0 && g.xgPct < 1
      ? 0.65 * goalResult + 0.35 * g.xgPct : goalResult;
    const edge = homeRating + p.bonus - awayRating;
    const winnerDiff = margin > 0 ? edge : margin < 0 ? -edge : 0;
    const delta = ratingChange('nhl', p, observed, isOt ? 1 : margin, winnerDiff);
    ratings.set(g.home, { value: homeRating + delta, season: g.season });
    ratings.set(g.away, { value: awayRating - delta, season: g.season });
  }

  const seed: Record<string, number> = {};
  for (const [abbr, id] of abbrToId) {
    const value = get(abbr, beforeSeason);
    if (value !== 1500) seed[id] = Number(value.toFixed(2));
  }
  return { seed, games: games.length, fromSeason, beforeSeason };
}

export async function fetchMoneyPuckSeed(
  teams: readonly { id: string; abbr: string }[],
  beforeSeason: number,
  fromSeason = beforeSeason - 6,
) {
  const response = await fetch(url, { signal: AbortSignal.timeout(60000) });
  if (!response.ok) throw new WorkerError(`MoneyPuck: HTTP ${response.status}`);
  return computeMoneyPuckSeed(await response.text(), teams, beforeSeason, fromSeason);
}

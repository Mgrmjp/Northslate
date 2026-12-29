import type { Fixture, Season } from '../db/season';
import { forecast } from './forecast';
import { resolveCandidates } from './roster';
import { playerToWatch } from './players';
import { playerStories, selectStories, spacingStories, teamStories, type Result } from './stories';

export const sources = sourcesFor('synthetic');
export function sourcesFor(provider: string) {
  if (provider === 'onice') {
    return [{ label: 'Data: onice.dev (unofficial NHL data)', url: 'https://onice.dev/' }];
  }
  if (provider === 'balldontlie') {
    return [{ label: 'BALLDONTLIE', url: 'https://www.balldontlie.io/' }];
  }
  if (provider === 'nflverse') {
    return [{ label: 'nflverse contributors and Lee Sharpe (CC BY 4.0)', url: 'https://github.com/nflverse/nflverse-data' }];
  }
  if (provider === 'pwhl') {
    return [{ label: 'PWHL (HockeyTech)', url: 'https://www.thepwhl.com/' }];
  }
  return [{ label: 'Synthetic example', url: null }];
}
export const iso = (ms: number) => new Date(ms).toISOString();

export function project(data: Season, target: Fixture, schedule: Fixture[], cutoff: number) {
  const { clubs, names, manifest, league } = data;
  const home = clubs.get(target.homeId)!;
  const away = clubs.get(target.awayId)!;
  const sides = [home, away] as const;
  const finals = schedule.filter(g => g.status === 'final')
    .filter(g => g.finalAt < cutoff && g.phase === 'regular')
    .sort((a, b) => b.finalAt - a.finalAt || a.id.localeCompare(b.id));
  const results: Result[] = finals.map(g => ({
    gameId: g.id, date: g.date, revision: g.revision, home: clubs.get(g.homeId)!, away: clubs.get(g.awayId)!,
    homeScore: g.homeScore, awayScore: g.awayScore, finishType: g.finishType, venue: g.venue,
  }));
  const dates = new Map(results.map(r => [r.gameId, r]));
  const meetings = results.filter((r, i) => finals[i]!.season >= target.season - (league === 'nfl' ? 4 : 2) &&
    sides.every(t => t.id === r.home.id || t.id === r.away.id)).slice(0, 5);
  const candidates = resolveCandidates(target, data.history, data.roster, data.lines, cutoff);
  const statsAvailable = data.lines.length > 0;
  const completeFrom = Date.parse(manifest.from);
  const attribution = sourcesFor(manifest.source);
  const event = (g: Fixture) => ({ gameId: g.id, revision: g.revision, date: g.date, scheduled: g.status !== 'final' });
  const prior = (id: string) => schedule.filter(g => g.season === target.season && g.phase === 'regular' &&
    (g.homeId === id || g.awayId === id) && g.date < target.date && g.status !== 'cancelled' && g.status !== 'postponed')
    .sort((a, b) => b.date.localeCompare(a.date)).slice(0, 2);
  const before = [prior(home.id), prior(away.id)] as const;
  const facts = before.flat().every(g => g.status === 'final' || g.status === 'scheduled')
    ? spacingStories(league, event(target), [home, away], [before[0].map(event), before[1].map(event)]) : [];
  function side(key: 'home' | 'away') {
    const team = key === 'home' ? home : away;
    const opponentId = key === 'home' ? away.id : home.id;
    const form = results.filter((r, i) => finals[i]!.season === target.season &&
      (r.home.id === team.id || r.away.id === team.id));
    facts.push(...teamStories(league, team, target.venue === 'home' ? key : 'neutral', form, meetings, target.date));
    const pick = statsAvailable
      ? playerToWatch(candidates[key], { league, season: target.season, cutoff, opponentId, completeFrom })
      : { status: 'unavailable' as const };
    for (const c of candidates[key]) {
      if (c.playerId !== pick.player?.playerId) {
        const intervening = schedule.some(g => g.status === 'scheduled' && g.startsAt && target.startsAt &&
          g.startsAt < target.startsAt && [g.homeId, g.awayId].includes(team.id));
        facts.push(...playerStories(c, names.get(c.playerId)!, team.id, opponentId, target.season, dates,
          !!manifest.completeSeason && !intervening));
      }
    }
    return { team, form: form.slice(0, 5), pick };
  }
  const h = side('home');
  const a = side('away');
  const evidence: Record<string, { rows: unknown[]; formula: string; counts: number[] }> = {};
  const players = [h, a].sort((x, y) => {
    const featured = (id: string) => Number(data.featured.some(t => t.enabled && t.teamId === id));
    return featured(y.team.id) - featured(x.team.id);
  }).flatMap(({ team, pick }) => {
    if (!pick.player) return [];
    const { meetings, others, metric, ...p } = pick.player;
    const factId = `player-${p.playerId}`;
    const rows = [...meetings, ...others].map(l => ({
      gameId: l.gameId, revision: dates.get(l.gameId)!.revision, lineRevision: l.revision,
      date: dates.get(l.gameId)!.date, team: clubs.get(l.teamId)!, opponent: clubs.get(l.opponentId)!,
      value: l.value, stat: metric.stat, goals: l.goals, assists: l.assists,
      opportunities: l.attempts ?? l.carries ?? l.targets ?? null,
    }));
    evidence[factId] = { rows, formula: `${metric.stat} / qualifying games, grouped by opponent`,
      counts: [p.opponentCount, p.otherCount] };
    return [{ ...p, teamId: team.id, name: names.get(p.playerId)!, factId, metric: metric.stat,
      windowStart: iso(p.windowStart), windowEnd: iso(cutoff), lastMeetingAt: iso(p.lastMeetingAt),
      qualifyingCondition: metric.workload ? `${metric.workload}+ ${p.role === 'QB' ? 'attempts' : p.role === 'RB' ? 'carries' : 'targets'}` : 'per appearance' }];
  });
  const stories = selectStories(facts, players.map(p => p.playerId)).map(({ rows, headline, ruleId, factId }) => {
    evidence[factId] = { rows, formula: headline, counts: [rows.length] };
    return { ruleId, factId, headline };
  });
  const prediction = forecast(target, data.history, cutoff, data.ratings);
  const estimate = 'reason' in prediction ? null : prediction;
  const summary = {
    id: target.id, league, status: target.status, scheduleRevision: target.scheduleRevision, home, away,
    startsAt: target.startsAt === null ? null : iso(target.startsAt), date: target.date, venue: target.venue,
    forecast: estimate && { ...estimate, asOf: iso(cutoff) },
    flags: estimate ? estimate.limitedHistory ? ['limited-history'] : [] : [prediction.reason!],
    headline: stories[0]?.headline ?? null, sources: attribution,
  };
  const detail = {
    ...summary, form: { home: h.form, away: a.form }, meetings, players, stories,
    forecastInputs: estimate && { homeRating: estimate.homeRating, awayRating: estimate.awayRating, bonus: estimate.bonus },
    playerCoverage: { home: h.pick.status, away: a.pick.status }, updatedAt: iso(cutoff),
  };
  return { summary, detail, evidence };
}
export type Projection = ReturnType<typeof project>;
export type Card = Projection['summary'] & { revision: number };
export type Detail = Projection['detail'] & { revision: number; historical: boolean };

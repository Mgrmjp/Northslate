import type { Card } from './preview';

export function freshness(checkedAt: string | null, clock: number) {
  const age = checkedAt ? clock - Date.parse(checkedAt) : Infinity;
  return age > 36 * 3600000 ? 'unavailable' : age > 24 * 3600000 ? 'delayed' : 'ready';
}

// Cards arrive ordered by UTC start and ID, with TBD games last.
export function nextGame<T extends Pick<Card, 'startsAt' | 'date'>>(cards: T[], unavailable: boolean, ended: boolean) {
  if (unavailable) return { game: null, status: 'Schedule unavailable' };
  const game = cards.find(c => c.startsAt);
  if (!game) return { game: null, status: ended && !cards.length ? 'Regular season complete' : 'Next game not yet listed' };
  const earlier = cards.some(c => !c.startsAt && c.date <= game.date);
  return { game, status: earlier ? 'Next confirmed game' : 'Next game' };
}

// Games arrive ordered by start time (nulls last) and ID.
export function nextGameIds(
  games: readonly { id: string; league: string; homeId: string; awayId: string; startsAt: unknown }[],
  featured: readonly { league: string; teamId: string; enabled: boolean }[],
) {
  const ids = new Set<string>();
  for (const team of featured) {
    if (!team.enabled) continue;
    const next = games.find(g => g.league === team.league && g.startsAt !== null
      && (g.homeId === team.teamId || g.awayId === team.teamId));
    if (next) ids.add(next.id);
  }
  return ids;
}

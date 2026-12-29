import { knownGames, type Game, type Version } from './forecast';
import type { League } from './games';
import { appeared, knownLines, type Candidate, type PlayerLine } from './players';

export interface RosterEntry {
  playerId: string;
  teamId: string;
  role: string | null;
  status: string;
  observedAt: number;
  effectiveFrom: number;
  effectiveTo: number | null;
}

export type Appearance = Omit<PlayerLine, 'season' | 'finalAt'> & {
  playerId: string;
  position: string | null;
};

function eligibleRole(league: League, position: string | null): Candidate['role'] | null {
  if (!position) return null;
  if (league === 'nhl' || league === 'pwhl') return ['skater', 'C', 'LW', 'RW', 'D', 'F'].includes(position) ? 'skater' : null;
  if (league === 'nba') return ['basketball', 'PG', 'SG', 'SF', 'PF', 'C', 'G', 'F'].includes(position) ? 'basketball' : null;
  return position === 'QB' || position === 'RB' || position === 'WR' || position === 'TE' ? position : null;
}

// Roster and line records are scoped to the target league. A verified roster
// snapshot shares an observation time; a season listing is not a snapshot.
export function resolveCandidates(target: Game, history: readonly Version[], roster: readonly RosterEntry[],
  appearances: readonly Appearance[], cutoff: number) {
  const games = knownGames(target, history, cutoff);
  const finals = [...games.values()].filter((g): g is Extract<Version, { status: 'final' }> =>
    g.status === 'final' && g.phase === 'regular' && g.season === target.season && g.finalAt < cutoff)
    .sort((a, b) => b.finalAt - a.finalAt || a.id.localeCompare(b.id));
  const recent = new Map<string, Set<string>>();
  for (const id of [target.homeId, target.awayId]) {
    const lastTwo = finals.filter(g => g.homeId === id || g.awayId === id).slice(0, 2);
    recent.set(id, new Set(lastTwo.map(g => g.id)));
  }

  const snapshots = new Map<string, number>();
  const membership = new Map<string, RosterEntry>();
  const conflicts = new Set<string>();
  for (const row of roster) {
    if (row.observedAt > cutoff || row.effectiveFrom > cutoff || row.status === 'season') continue;
    if ((row.status === 'active' || row.status === 'unavailable') &&
        (row.effectiveTo === null || row.effectiveTo > cutoff)) {
      snapshots.set(row.teamId, Math.max(snapshots.get(row.teamId) ?? -Infinity, row.observedAt));
    }
    const prior = membership.get(row.playerId);
    if (!prior || row.effectiveFrom > prior.effectiveFrom ||
        (row.effectiveFrom === prior.effectiveFrom && row.observedAt > prior.observedAt)) {
      membership.set(row.playerId, row);
      conflicts.delete(row.playerId);
    } else if (row.effectiveFrom === prior.effectiveFrom && row.observedAt === prior.observedAt &&
        (row.teamId !== prior.teamId || row.status !== prior.status || row.role !== prior.role ||
          row.effectiveTo !== prior.effectiveTo)) {
      conflicts.add(row.playerId);
    }
  }

  const byPlayer = new Map<string, (Appearance & PlayerLine)[]>();
  for (const row of appearances) {
    const game = games.get(row.gameId);
    if (game?.status !== 'final' || game.phase !== 'regular' || game.finalAt >= cutoff ||
        game.season > target.season || row.observedAt > cutoff) continue;
    const lines = byPlayer.get(row.playerId) ?? [];
    lines.push({ ...row, season: game.season, finalAt: game.finalAt });
    byPlayer.set(row.playerId, lines);
  }

  const home: Candidate[] = [];
  const away: Candidate[] = [];
  for (const [playerId, versions] of byPlayer) {
    if (conflicts.has(playerId)) continue;
    const lines = knownLines(versions, cutoff).sort((a, b) => b.finalAt - a.finalAt || a.gameId.localeCompare(b.gameId));
    const last = lines.find(appeared);
    const entry = membership.get(playerId);
    const current = entry && (entry.effectiveTo === null || entry.effectiveTo > cutoff);
    let candidate: Candidate;
    let teamId: string;
    if (current) {
      if (entry.status !== 'active' || snapshots.get(entry.teamId) !== entry.observedAt) continue;
      if (last && last.teamId !== entry.teamId && last.finalAt > entry.effectiveFrom) continue;
      const role = eligibleRole(target.league, entry.role);
      if (!role) continue;
      teamId = entry.teamId;
      candidate = { playerId, role, rosterBasis: 'active', lines };
    } else {
      if (!last || snapshots.has(last.teamId) || !recent.get(last.teamId)?.has(last.gameId)) continue;
      if (entry?.effectiveTo != null && last.finalAt <= entry.effectiveTo) continue;
      if (lines.some(l => l.teamId !== last.teamId && recent.get(l.teamId)?.has(l.gameId) && appeared(l))) continue;
      const role = eligibleRole(target.league, last.position);
      if (!role) continue;
      teamId = last.teamId;
      candidate = { playerId, role, rosterBasis: 'recent', lines };
    }
    if (teamId === target.homeId) home.push(candidate);
    if (teamId === target.awayId) away.push(candidate);
  }
  return { home, away };
}

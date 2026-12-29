import type { League } from './games';
import { localDateTime } from './time';

const metrics = {
  skater: { league: 'nhl', stat: 'points', baseline: 0.3, lift: 0.25, workload: 0 },
  basketball: { league: 'nba', stat: 'points', baseline: 8, lift: 4, workload: 0 },
  QB: { league: 'nfl', stat: 'passingYards', baseline: 125, lift: 35, workload: 15 },
  RB: { league: 'nfl', stat: 'rushingYards', baseline: 25, lift: 15, workload: 5 },
  WR: { league: 'nfl', stat: 'receivingYards', baseline: 20, lift: 15, workload: 3 },
  TE: { league: 'nfl', stat: 'receivingYards', baseline: 20, lift: 15, workload: 3 },
} as const;

export interface PlayerLine {
  gameId: string;
  teamId: string;
  opponentId: string;
  season: number;
  finalAt: number;
  observedAt: number;
  revision: number;
  played: boolean | null;
  seconds?: number | null;
  goals?: number | null;
  assists?: number | null;
  points?: number | null;
  rebounds?: number | null;
  passingTouchdowns?: number | null;
  attempts?: number | null;
  carries?: number | null;
  targets?: number | null;
  passingYards?: number | null;
  rushingYards?: number | null;
  receivingYards?: number | null;
}

// One eligible roster snapshot per side at cutoff, with regular-season lines only.
export interface Candidate {
  playerId: string;
  role: keyof typeof metrics;
  rosterBasis: 'active' | 'recent';
  lines: readonly PlayerLine[];
}

export function appeared(line: PlayerLine) {
  return line.played === true || (line.played !== false && (
    (line.seconds ?? 0) > 0 || (line.attempts ?? 0) > 0 ||
    (line.carries ?? 0) > 0 || (line.targets ?? 0) > 0
  ));
}

export function production(role: Candidate['role'], line: PlayerLine) {
  if (line.played === false) return null;
  const metric = metrics[role];
  if (metric.league === 'nfl') {
    const opportunities = role === 'QB' ? line.attempts : role === 'RB' ? line.carries : line.targets;
    return (opportunities ?? 0) >= metric.workload ? line[metric.stat] : null;
  }
  if (!appeared(line)) return null;
  if (role === 'basketball') return line.points;
  return line.goals == null || line.assists == null ? null : line.goals + line.assists;
}

export interface ComparisonWindow {
  league: League;
  season: number;
  opponentId: string;
  cutoff: number;
  // Start of contiguous complete coverage within the allowed seasons.
  completeFrom: number | null;
}

export function knownLines<T extends PlayerLine>(lines: readonly T[], cutoff: number) {
  const latest = new Map<string, T>();
  for (const line of lines) {
    if (line.observedAt > cutoff) continue;
    if (line.revision > (latest.get(line.gameId)?.revision ?? -1)) latest.set(line.gameId, line);
  }
  return [...latest.values()].filter(line => line.finalAt < cutoff);
}

function compare(candidate: Candidate, window: ComparisonWindow, start: number, recent: number) {
  const { playerId, role, rosterBasis, lines } = candidate;
  const metric = metrics[role];
  if (metric.league !== window.league && !(metric.league === 'nhl' && window.league === 'pwhl')) return null;
  const football = window.league === 'nfl';
  const minimum = football ? 3 : 4;
  const meetings = [];
  const others = [];
  let opponentSum = 0;
  let otherSum = 0;
  for (const line of knownLines(lines, window.cutoff)) {
    if (line.finalAt < start ||
        line.season > window.season || line.season < window.season - (football ? 4 : 2)) continue;
    const value = production(role, line);
    if (value == null) continue;
    if (line.opponentId === window.opponentId) {
      meetings.push({ ...line, value });
      opponentSum += value;
    } else {
      others.push({ ...line, value });
      otherSum += value;
    }
  }
  const opponentCount = meetings.length;
  const otherCount = others.length;
  if (opponentCount < minimum || otherCount < (football ? 12 : 30)) return null;
  meetings.sort((a, b) => b.finalAt - a.finalAt || a.gameId.localeCompare(b.gameId));
  const lastMeetingAt = meetings[0]!.finalAt;
  if (lastMeetingAt < recent) return null;
  const a = opponentSum / opponentCount;
  const b = otherSum / otherCount;
  // Cross-multiply to keep exact threshold cases such as 0.55 - 0.30.
  const difference = opponentSum * otherCount - otherSum * opponentCount;
  if (b < metric.baseline || difference < metric.lift * opponentCount * otherCount ||
      difference * 100 < 15 * otherSum * opponentCount) return null;
  const above = meetings.filter(row => row.value > b).length;
  if (above * 2 < opponentCount) return null;
  const relativeLift = difference / (otherSum * opponentCount);
  const score = opponentCount / (opponentCount + minimum) * Math.min(relativeLift, 1.5);
  return {
    playerId, role, rosterBasis, metric, opponentId: window.opponentId,
    windowStart: start, windowEnd: window.cutoff, lastMeetingAt, meetings, others,
    opponentSum, opponentCount, otherSum, otherCount, opponentMean: a, otherMean: b,
    lift: a - b, relativeLift, above, score,
  };
}

export function playerToWatch(candidates: readonly Candidate[], window: ComparisonWindow) {
  const { completeFrom, cutoff } = window;
  if (completeFrom === null || completeFrom >= cutoff) return { status: 'unavailable' } as const;
  const recent = localDateTime(cutoff, 'UTC')
    .subtract({ months: window.league === 'nfl' ? 36 : 18 }).epochMilliseconds;
  const ranked = candidates.map(player => compare(player, window, completeFrom, recent))
    .filter(player => player !== null)
    .sort((a, b) => b.score - a.score || b.opponentCount - a.opponentCount ||
      b.lastMeetingAt - a.lastMeetingAt || a.playerId.localeCompare(b.playerId));
  if (!ranked[0]) return { status: 'empty' } as const;
  return { status: 'qualified', player: ranked[0] } as const;
}

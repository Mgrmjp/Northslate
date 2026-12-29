import { z } from 'zod';
import { WorkerError } from '../worker-error';
import { fetchJson } from './http';
import { requirePermission } from './permissions';

const api = 'https://onice.dev/api/v1/';
const teamId = z.int();
const score = z.int().nonnegative().nullish();
const scheduleGame = z.object({
  game_id: z.int(), season: z.int(), game_type: z.int(), game_date: z.iso.date(),
  start_time_utc: z.iso.datetime({ offset: true }).nullish(), state: z.string(),
  away_team_id: teamId, away: z.string(), away_name: z.string(), away_score: score,
  home_team_id: teamId, home: z.string(), home_name: z.string(), home_score: score,
  venue: z.string().nullish(),
});
const listGame = z.object({
  game_id: z.int(), season: z.int(), game_type: z.int(), game_date: z.iso.date(), state: z.string(),
  away_team_id: teamId, away: z.string(), away_score: score,
  home_team_id: teamId, home: z.string(), home_score: score,
  decided_in: z.string().nullish(),
});
const pageMeta = z.object({ next_offset: z.int().nullish() }).passthrough();
export type ScheduleRow = z.infer<typeof scheduleGame>;
export type ListRow = z.infer<typeof listGame>;
const scheduleResponse = z.object({ meta: pageMeta, data: scheduleGame.array() });
const listResponse = z.object({ meta: pageMeta, data: listGame.array() });

export type LiveBundleRows = {
  teams: { id: string; name: string; abbr: string }[];
  games: {
    id: string; home_id: string; away_id: string; season: number; phase: 'regular';
    league_date: string; starts_at: string | null; venue: 'home' | 'neutral' | 'unknown';
    status: 'scheduled' | 'final' | 'tbd' | 'postponed' | 'cancelled' | 'in_progress';
    schedule_revision: number; revision: number; final_at: string | null; finish_type: string | null;
    observed_at: string; home_score: number | null; away_score: number | null;
  }[];
  players?: { id: string; name: string; position: string }[];
  rosters?: {
    player_id: string; team_id: string; role: string; status: string;
    effective_from: string; effective_to: string | null; observed_at: string; source: string;
  }[];
  lines?: Record<string, string | number | boolean | null>[];
  initialRatings?: Record<string, number>;
  summary: Record<string, unknown>;
};

export function oniceSeasonStartYear(now = new Date()) {
  const month = now.getUTCMonth() + 1;
  return month >= 7 ? now.getUTCFullYear() : now.getUTCFullYear() - 1;
}

function oniceSeasonId(startYear: number) {
  return `${startYear}${startYear + 1}`;
}

function seasonStartYear(seasonId: number) {
  return Math.floor(seasonId / 10000);
}

function dateWindows(from: string, to: string) {
  let date = Temporal.PlainDate.from(from);
  const end = Temporal.PlainDate.from(to);
  if (Temporal.PlainDate.compare(date, end) > 0) throw new WorkerError('onice schedule: empty date range');
  const windows: [string, string][] = [];
  while (Temporal.PlainDate.compare(date, end) <= 0) {
    const last = date.add({ days: 30 });
    const td = Temporal.PlainDate.compare(last, end) > 0 ? end : last;
    windows.push([date.toString(), td.toString()]);
    date = last.add({ days: 1 });
  }
  return windows;
}

const finishTypes: Record<string, string> = {
  REG: 'regulation', OT: 'overtime', SO: 'shootout',
};
const finalTime = 3 * 3600000;

export function normalizeNhl(listRows: ListRow[], scheduleRows: ScheduleRow[],
  seasons: number[], observedAt: Date): LiveBundleRows {
  const observedMs = +observedAt;
  const wanted = new Set(seasons);
  const relevantSchedule = new Map<number, ScheduleRow>();
  const relevantList = new Map<number, ListRow>();
  for (const row of scheduleRows) {
    if (row.game_type !== 2 || !wanted.has(seasonStartYear(row.season))) continue;
    if (relevantSchedule.has(row.game_id)) throw new WorkerError('onice schedule: duplicate game');
    relevantSchedule.set(row.game_id, row);
  }
  for (const row of listRows) {
    if (row.game_type !== 2 || !wanted.has(seasonStartYear(row.season))) continue;
    if (relevantList.has(row.game_id)) throw new WorkerError('onice games: duplicate game');
    relevantList.set(row.game_id, row);
    if (!relevantSchedule.has(row.game_id)) throw new WorkerError('onice schedule: missing game');
  }
  if (!relevantSchedule.size) throw new WorkerError('onice schedule: no regular-season games');
  const teams = new Map<string, { id: string; name: string; abbr: string }>();
  function addTeam(id: number, abbr: string, name: string) {
    const key = String(id);
    const team = { id: key, name, abbr };
    const prior = teams.get(key);
    if (prior && (prior.name !== name || prior.abbr !== abbr)) {
      throw new WorkerError('onice schedule: conflicting team identity');
    }
    teams.set(key, team);
  }
  const games: LiveBundleRows['games'] = [];
  for (const row of relevantSchedule.values()) {
    if (row.home_team_id === row.away_team_id) throw new WorkerError('onice schedule: same team');
    addTeam(row.home_team_id, row.home, row.home_name);
    addTeam(row.away_team_id, row.away, row.away_name);
    const start = row.start_time_utc ? +new Date(row.start_time_utc) : null;
    const played = row.state === 'OFF';
    if (!played && row.state !== 'FUT') throw new WorkerError(`onice schedule: unknown state ${row.state}`);
    let status: LiveBundleRows['games'][number]['status'];
    let startsAt: string | null = start === null ? null : new Date(start).toISOString();
    let finalAt: string | null = null;
    let homeScore: number | null = null;
    let awayScore: number | null = null;
    let finishType: string | null = null;
    let observed = observedMs;
    if (played) {
      if (start === null || row.home_score == null || row.away_score == null) {
        throw new WorkerError('onice schedule: incomplete final');
      }
      if (row.home_score === row.away_score) throw new WorkerError('onice schedule: tied final');
      const listed = relevantList.get(row.game_id);
      if (listed && (listed.home_score != null && listed.home_score !== row.home_score ||
          listed.away_score != null && listed.away_score !== row.away_score)) {
        throw new WorkerError('onice schedule: conflicting score');
      }
      if (listed?.decided_in != null) {
        finishType = finishTypes[listed.decided_in] ?? null;
        if (finishType === null) throw new WorkerError('onice games: unknown decision');
      }
      const end = Math.min(start + finalTime, observedMs);
      if (end <= start) throw new WorkerError('onice schedule: final before start');
      status = 'final';
      finalAt = new Date(end).toISOString();
      observed = end;
      homeScore = row.home_score;
      awayScore = row.away_score;
    } else if (startsAt === null) {
      status = 'tbd';
    } else {
      status = 'scheduled';
    }
    games.push({
      id: String(row.game_id), home_id: String(row.home_team_id), away_id: String(row.away_team_id),
      season: seasonStartYear(row.season), phase: 'regular', league_date: row.game_date,
      starts_at: startsAt, venue: 'home', status, schedule_revision: 1, revision: 1,
      final_at: finalAt, finish_type: finishType, observed_at: new Date(observed).toISOString(),
      home_score: homeScore, away_score: awayScore,
    });
  }
  games.sort((a, b) => a.league_date.localeCompare(b.league_date) || a.id.localeCompare(b.id));
  const teamRows = [...teams.values()].sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));
  if (teamRows.length < 2) throw new WorkerError('onice schedule: missing teams');
  const seasonGames = (season: number) => games.filter(g => g.season === season);
  const seasonSummaries = seasons.slice().sort((a, b) => a - b).map(season => {
    const rows = seasonGames(season);
    const finals = rows.filter(g => g.status === 'final');
    const next = rows.filter(g => g.status === 'scheduled' && g.starts_at &&
      Date.parse(g.starts_at) > observedMs && [g.home_id, g.away_id].includes('30'))
      .sort((a, b) => Date.parse(a.starts_at!) - Date.parse(b.starts_at!))[0];
    return {
      season, games: rows.length, finals: finals.length,
      scheduled: rows.filter(g => g.status === 'scheduled' || g.status === 'tbd').length,
      nextWildStart: next?.starts_at ?? null,
    };
  });
  return { teams: teamRows, games, summary: { seasons: seasonSummaries } };
}

async function oniceGet<T>(path: string, params: Record<string, string>, schema: z.ZodType<T>, label: string, key: string) {
  const url = new URL(path, api);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  return fetchJson(url, { headers: { 'X-API-Key': key } }, schema, label);
}

export async function fetchNhlData(seasonCount = 2, now = new Date(),
  options: { scheduleWindow?: (from: string, to: string) => Promise<ScheduleRow[]> } = {}) {
  if (process.env.NODE_ENV === 'production') throw new WorkerError('Private fetch disabled in production');
  requirePermission('private', 'nhl', 'onice', 'probe');
  const key = process.env.ONICE_API_KEY?.trim();
  if (!key) throw new WorkerError('Missing ONICE_API_KEY');
  const current = oniceSeasonStartYear(now);
  const seasons = Array.from({ length: seasonCount }, (_, i) => current - i).reverse();
  const list: ListRow[] = [];
  const schedule: ScheduleRow[] = [];
  let requests = 0;
  for (const season of seasons) {
    const seasonId = oniceSeasonId(season);
    let offset = 0;
    for (let pages = 0; pages < 20; pages++) {
      const page = await oniceGet('games', {
        seasons: seasonId, stype: '2', limit: '1000', offset: String(offset),
      }, listResponse, 'onice games', key);
      requests++;
      list.push(...page.data);
      const next = page.meta.next_offset;
      if (next == null) break;
      if (pages === 19 || next <= offset) throw new WorkerError('onice games: incomplete pagination');
      offset = next;
    }
  }
  for (const season of seasons) {
    const seasonId = oniceSeasonId(season);
    const completed = list.filter(g => g.season === Number(seasonId) && g.game_type === 2);
    if (!completed.length) throw new WorkerError('onice games: no regular-season games');
    const dates = completed.map(g => g.game_date).sort();
    const from = dates[0]!;
    const last = dates.at(-1)!;
    // Free data ends at the latest processed game; schedule still lists future fixtures.
    const end = season === current ? `${season + 1}-04-30` : last;
    const to = end < last ? last : end;
    for (const [windowStart, windowEnd] of dateWindows(from, to)) {
      const page = options.scheduleWindow
        ? await options.scheduleWindow(windowStart, windowEnd)
        : (await oniceGet('schedule', { date: windowStart, td: windowEnd },
          scheduleResponse, 'onice schedule', key)).data;
      requests++;
      schedule.push(...page);
    }
  }
  const normalized = normalizeNhl(list, schedule, seasons, now);
  normalized.summary.requests = requests;
  return normalized;
}

export async function probeNHL(now = new Date()) {
  if (process.env.NODE_ENV === 'production') throw new WorkerError('Private probe disabled in production');
  const grant = requirePermission('private', 'nhl', 'onice', 'probe');
  const key = process.env.ONICE_API_KEY?.trim();
  if (!key) throw new WorkerError('Missing ONICE_API_KEY');
  const date = Temporal.Instant.fromEpochMilliseconds(+now).toZonedDateTimeISO('America/New_York')
    .toPlainDate().toString();
  const td = Temporal.PlainDate.from(date).add({ days: 30 }).toString();
  const schedule = await oniceGet('schedule', { date, td }, scheduleResponse, 'onice schedule', key);
  const wild = schedule.data.filter(g => g.home_team_id === 30 || g.away_team_id === 30);
  const next = wild.filter(g => g.state === 'FUT' && g.start_time_utc)
    .sort((a, b) => +new Date(a.start_time_utc!) - +new Date(b.start_time_utc!))[0];
  return {
    ...grant, checkedAt: now.toISOString(), range: { from: date, to: td },
    games: schedule.data.length, wildGames: wild.length,
    nextWildStart: next?.start_time_utc ? new Date(next.start_time_utc).toISOString() : null,
    status: 'partial', blockers: ['independent reconciliation pending', 'player logs not imported'],
  };
}

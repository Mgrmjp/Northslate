import { z } from 'zod';
import { WorkerError } from '../worker-error';
import { fetchJson } from './http';
import { nflSchedule } from './nflverse';
import { requirePermission } from './permissions';
import type { LiveBundleRows } from './onice';

const teamSchema = z.object({ abbreviation: z.string().regex(/^[A-Z]{2,3}$/), full_name: z.string() });

function nflverseCode(team: z.infer<typeof teamSchema>) {
  if (team.abbreviation === 'WSH' && team.full_name === 'Washington Commanders') return 'WAS';
  if (team.abbreviation === 'LAR' && team.full_name === 'Los Angeles Rams') return 'LA';
  return team.abbreviation;
}
const game = z.object({
  id: z.int(), season: z.literal(2026), postseason: z.boolean(), status_state: z.string(),
  date: z.iso.datetime({ offset: true }).nullable(),
  home_team: teamSchema, visitor_team: teamSchema,
  home_team_score: z.int().nonnegative().nullable(), visitor_team_score: z.int().nonnegative().nullable(),
});
const page = z.object({ data: game.array(), meta: z.object({ next_cursor: z.int().nullish() }) });

export function compareFinals(schedule: Record<string, string>[], games: z.infer<typeof game>[]) {
  const seen = new Set<number>();
  const matched = new Set<string>();
  const issues = { identity: 0, score: 0 };
  for (const g of games) {
    if (g.postseason || g.status_state !== 'final') continue;
    if (seen.has(g.id)) throw new WorkerError('Duplicate BALLDONTLIE final');
    seen.add(g.id);
    const date = g.date && Temporal.Instant.from(g.date).toZonedDateTimeISO('America/New_York').toPlainDate().toString();
    const home = nflverseCode(g.home_team);
    const away = nflverseCode(g.visitor_team);
    const rows = schedule.filter(r => r.gameday === date && r.home_team === home && r.away_team === away);
    const row = rows[0];
    if (rows.length !== 1 || !row?.game_id) {
      issues.identity++;
      continue;
    }
    if (matched.has(row.game_id)) throw new WorkerError('Ambiguous nflverse game');
    matched.add(row.game_id);
    if (g.home_team_score === null || g.visitor_team_score === null ||
        row.home_score !== String(g.home_team_score) || row.away_score !== String(g.visitor_team_score)) issues.score++;
  }
  return { finals: seen.size, exact: matched.size - issues.score, issues };
}

const nbaTeam = z.object({
  id: z.int(), abbreviation: z.string().regex(/^[A-Z]{2,3}$/), full_name: z.string(),
});
const nbaGame = z.object({
  id: z.int(), date: z.iso.date(), season: z.int(), status_state: z.string(),
  postseason: z.boolean(), postponed: z.boolean().optional(),
  home_team_score: z.int().nonnegative().nullish(), visitor_team_score: z.int().nonnegative().nullish(),
  datetime: z.iso.datetime({ offset: true }).nullish(), period: z.int().nullish(),
  ist_stage: z.string().nullish(), home_team: nbaTeam, visitor_team: nbaTeam,
});
const nbaPage = z.object({
  data: nbaGame.array(), meta: z.object({ next_cursor: z.int().nullish() }).passthrough(),
});
export type NbaGame = z.infer<typeof nbaGame>;

export function nbaSeasonStartYear(now = new Date()) {
  const month = now.getUTCMonth() + 1;
  return month >= 7 ? now.getUTCFullYear() : now.getUTCFullYear() - 1;
}

const nbaStatus: Record<string, string> = {
  scheduled: 'scheduled', in_progress: 'in_progress', final: 'final', postponed: 'postponed',
  canceled: 'cancelled', delayed: 'scheduled', suspended: 'in_progress', abandoned: 'cancelled',
};

export function normalizeNba(rows: NbaGame[], seasons: number[], observedAt: Date): LiveBundleRows {
  if (!rows.length) throw new WorkerError('BALLDONTLIE games: empty dataset');
  const observedMs = +observedAt;
  const wanted = new Set(seasons);
  const seen = new Set<number>();
  for (const row of rows) {
    if (seen.has(row.id)) throw new WorkerError('BALLDONTLIE games: duplicate game');
    seen.add(row.id);
  }
  const teams = new Map<string, { id: string; name: string; abbr: string }>();
  for (const row of rows) {
    for (const team of [row.home_team, row.visitor_team]) {
      const key = String(team.id);
      const entry = { id: key, name: team.full_name, abbr: team.abbreviation };
      const prior = teams.get(key);
      if (prior && (prior.name !== entry.name || prior.abbr !== entry.abbr)) {
        throw new WorkerError('BALLDONTLIE teams: conflicting identity');
      }
      teams.set(key, entry);
    }
  }
  const games: LiveBundleRows['games'] = [];
  const finalTime = 3 * 3600000;
  for (const row of rows) {
    if (!wanted.has(row.season) || row.postseason || row.ist_stage === 'Championship') continue;
    if (row.home_team.id === row.visitor_team.id) throw new WorkerError('BALLDONTLIE games: same team');
    const start = row.datetime ? +new Date(row.datetime) : null;
    const startsAt = start === null ? null : new Date(start).toISOString();
    let status: LiveBundleRows['games'][number]['status'];
    if (row.status_state === 'final') {
      if (start === null || row.home_team_score == null || row.visitor_team_score == null) {
        throw new WorkerError('BALLDONTLIE games: incomplete final');
      }
      if (row.home_team_score === row.visitor_team_score) throw new WorkerError('BALLDONTLIE games: tied final');
      status = 'final';
    } else {
      const mapped = nbaStatus[row.status_state];
      if (!mapped) throw new WorkerError(`BALLDONTLIE games: unknown status ${row.status_state}`);
      status = mapped as typeof status;
      if (status === 'scheduled' && startsAt === null) status = 'tbd';
    }
    let finalAt: string | null = null;
    let observed = observedMs;
    let homeScore: number | null = null;
    let awayScore: number | null = null;
    let finishType: string | null = null;
    if (status === 'final') {
      const end = Math.min(start! + finalTime, observedMs);
      if (end <= start!) throw new WorkerError('BALLDONTLIE games: final before start');
      finalAt = new Date(end).toISOString();
      observed = end;
      homeScore = row.home_team_score!;
      awayScore = row.visitor_team_score!;
      if (row.period != null && row.period > 4) finishType = 'overtime';
      else if (row.period === 4) finishType = 'regulation';
    }
    games.push({
      id: String(row.id), home_id: String(row.home_team.id), away_id: String(row.visitor_team.id),
      season: row.season, phase: 'regular', league_date: row.date, starts_at: startsAt,
      venue: 'home', status, schedule_revision: 1, revision: 1, final_at: finalAt,
      finish_type: finishType, observed_at: new Date(observed).toISOString(),
      home_score: homeScore, away_score: awayScore,
    });
  }
  if (!games.length) throw new WorkerError('BALLDONTLIE games: no regular-season games');
  games.sort((a, b) => a.league_date.localeCompare(b.league_date) || a.id.localeCompare(b.id));
  const teamRows = [...teams.values()].sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));
  const seasonGames = (season: number) => games.filter(g => g.season === season);
  const seasonSummaries = seasons.slice().sort((a, b) => a - b).map(season => {
    const rows = seasonGames(season);
    const next = rows.filter(g => g.status === 'scheduled' && g.starts_at &&
      Date.parse(g.starts_at) > observedMs && [g.home_id, g.away_id].includes('18'))
      .sort((a, b) => Date.parse(a.starts_at!) - Date.parse(b.starts_at!))[0];
    return {
      season, games: rows.length, finals: rows.filter(g => g.status === 'final').length,
      scheduled: rows.filter(g => g.status === 'scheduled' || g.status === 'tbd').length,
      nextTimberwolvesStart: next?.starts_at ?? null,
    };
  });
  return { teams: teamRows, games, summary: { seasons: seasonSummaries } };
}

export async function fetchNbaData(seasonCount = 2, now = new Date()) {
  if (process.env.NODE_ENV === 'production') throw new WorkerError('Private fetch disabled in production');
  requirePermission('private', 'nba', 'balldontlie', 'probe');
  const key = process.env.BALLDONTLIE_API_KEY?.trim();
  if (!key) throw new WorkerError('Missing BALLDONTLIE_API_KEY');
  const current = nbaSeasonStartYear(now);
  const seasons = Array.from({ length: seasonCount }, (_, i) => current - i).sort((a, b) => a - b);
  const url = new URL('https://api.balldontlie.io/nba/v1/games');
  for (const season of seasons) url.searchParams.append('seasons[]', String(season));
  url.searchParams.set('season_type', 'regular');
  url.searchParams.set('per_page', '100');
  const rows: NbaGame[] = [];
  let requests = 0;
  for (let pages = 0; pages < 150; pages++) {
    const page = await fetchJson(url, { headers: { Authorization: key } }, nbaPage, 'BALLDONTLIE games');
    requests++;
    rows.push(...page.data);
    const cursor = page.meta.next_cursor;
    if (cursor == null) break;
    if (pages === 149) throw new WorkerError('BALLDONTLIE games: incomplete pagination');
    url.searchParams.set('cursor', String(cursor));
  }
  const normalized = normalizeNba(rows, seasons, now);
  normalized.summary.requests = requests;
  return normalized;
}

export async function probeNBA(now = new Date()) {
  if (process.env.NODE_ENV === 'production') throw new WorkerError('Private probe disabled in production');
  const grant = requirePermission('private', 'nba', 'balldontlie', 'probe');
  const key = process.env.BALLDONTLIE_API_KEY?.trim();
  if (!key) throw new WorkerError('Missing BALLDONTLIE_API_KEY');
  const year = nbaSeasonStartYear(now);
  const url = new URL('https://api.balldontlie.io/nba/v1/games');
  url.searchParams.set('team_ids[]', '18');
  url.searchParams.set('seasons[]', String(year));
  url.searchParams.set('season_type', 'regular');
  url.searchParams.set('per_page', '100');
  const page = await fetchJson(url, { headers: { Authorization: key } }, nbaPage, 'BALLDONTLIE games');
  const next = page.data.filter(g => g.status_state === 'scheduled' && g.datetime)
    .sort((a, b) => +new Date(a.datetime!) - +new Date(b.datetime!))[0];
  return {
    ...grant, checkedAt: now.toISOString(), season: year, games: page.data.length,
    finals: page.data.filter(g => g.status_state === 'final').length,
    scheduled: page.data.filter(g => g.status_state === 'scheduled').length,
    nextTimberwolvesStart: next?.datetime ? new Date(next.datetime).toISOString() : null,
    status: 'partial', blockers: ['player stats require an ALL-STAR plan', 'independent reconciliation pending'],
  };
}

export async function probeScores() {
  if (process.env.NODE_ENV === 'production') throw new WorkerError('Private probe disabled in production');
  const grant = requirePermission('private', 'nfl', 'balldontlie', 'probe');
  const key = process.env.BALLDONTLIE_API_KEY?.trim();
  if (!key) throw new WorkerError('Missing BALLDONTLIE_API_KEY');
  const url = new URL('https://api.balldontlie.io/nfl/v1/games?seasons[]=2026&per_page=100');
  const games = [];
  for (let requests = 1; requests <= 4; requests++) {
    const response = await fetch(url, {
      headers: { Authorization: key }, redirect: 'error', signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) throw new WorkerError(`BALLDONTLIE games: HTTP ${response.status}`);
    const parsed = page.safeParse(await response.json());
    if (!parsed.success) throw new WorkerError('Invalid BALLDONTLIE games response');
    games.push(...parsed.data.data);
    const cursor = parsed.data.meta.next_cursor;
    if (cursor == null) {
      const comparison = compareFinals(await nflSchedule(), games);
      return { ...grant, checkedAt: new Date().toISOString(), requests, season: 2026, ...comparison,
        status: 'partial', blockers: ['source independence unverified', 'player comparison pending'] };
    }
    url.searchParams.set('cursor', String(cursor));
  }
  throw new WorkerError('Incomplete BALLDONTLIE schedule: request budget reached');
}

import { z } from 'zod';
import { WorkerError } from '../worker-error';
import { fetchJson } from './http';
import type { LiveBundleRows } from './onice';
import { requirePermission } from './permissions';

const api = 'https://lscluster.hockeytech.com/feed/index.php';
const defaultKey = '446521baf8c38984';
const frostId = '2';
const finalTime = 3 * 3600000;

const seasonSchema = z.object({
  season_id: z.string(),
  season_name: z.string(),
  career: z.string(),
  playoff: z.string(),
  start_date: z.iso.date(),
  end_date: z.iso.date(),
});
const teamSchema = z.object({
  id: z.string(),
  name: z.string(),
  code: z.string(),
});
const scheduleSchema = z.object({
  game_id: z.string(),
  season_id: z.string(),
  date_played: z.iso.date(),
  GameDateISO8601: z.string().nullish(),
  home_team: z.string(),
  visiting_team: z.string(),
  home_goal_count: z.string().nullish(),
  visiting_goal_count: z.string().nullish(),
  overtime: z.string().nullish(),
  shootout: z.string().nullish(),
  date_tbd: z.string().nullish(),
  time_tbd: z.string().nullish(),
  started: z.string().nullish(),
  final: z.string().nullish(),
  game_status: z.string().default(''),
  home_team_name: z.string().nullish(),
  home_team_code: z.string().nullish(),
  visiting_team_name: z.string().nullish(),
  visiting_team_code: z.string().nullish(),
});

const seasonsResponse = z.object({ SiteKit: z.object({ Seasons: seasonSchema.array() }) });
const teamsResponse = z.object({ SiteKit: z.object({ Teamsbyseason: teamSchema.array() }) });
const scheduleResponse = z.object({ SiteKit: z.object({ Schedule: scheduleSchema.array() }) });

export type PwhlSeason = z.infer<typeof seasonSchema>;
export type PwhlTeam = z.infer<typeof teamSchema>;
export type PwhlGame = z.infer<typeof scheduleSchema>;

export function pwhlSeasonYear(startDate: string) {
  const [y, m] = startDate.split('-').map(Number);
  if (!y || !m) throw new WorkerError(`pwhl seasons: invalid start_date ${startDate}`);
  return m <= 6 ? y - 1 : y;
}

function parseScore(raw: string | null | undefined, label: string) {
  if (raw == null || !/^\d+$/.test(raw)) throw new WorkerError(`pwhl schedule: invalid ${label}`);
  return Number(raw);
}

export function normalizePwhl(
  seasons: readonly PwhlSeason[],
  teamsBySeason: ReadonlyMap<string, readonly PwhlTeam[]>,
  schedules: ReadonlyMap<string, readonly PwhlGame[]>,
  observedAt: Date,
): LiveBundleRows {
  const observedMs = +observedAt;
  const ordered = [...seasons].sort((a, b) => b.start_date.localeCompare(a.start_date));
  const teams = new Map<string, { id: string; name: string; abbr: string }>();

  // Iterate newest-first so franchise IDs keep their current canonical name/code.
  for (const season of ordered) {
    for (const row of teamsBySeason.get(season.season_id) ?? []) {
      if (!teams.has(row.id)) teams.set(row.id, { id: row.id, name: row.name, abbr: row.code });
    }
  }

  const seenGames = new Set<string>();
  const games: LiveBundleRows['games'] = [];
  const seasonYearById = new Map<string, number>();

  for (const season of ordered) {
    const year = pwhlSeasonYear(season.start_date);
    if ([...seasonYearById.values()].includes(year)) {
      throw new WorkerError(`pwhl seasons: duplicate season year ${year}`);
    }
    seasonYearById.set(season.season_id, year);

    for (const row of schedules.get(season.season_id) ?? []) {
      if (seenGames.has(row.game_id)) throw new WorkerError(`pwhl schedule: duplicate game ${row.game_id}`);
      seenGames.add(row.game_id);
      if (row.home_team === row.visiting_team) throw new WorkerError('pwhl schedule: same team');
      if (!teams.has(row.home_team) && row.home_team_name && row.home_team_code) {
        teams.set(row.home_team, { id: row.home_team, name: row.home_team_name, abbr: row.home_team_code });
      }
      if (!teams.has(row.visiting_team) && row.visiting_team_name && row.visiting_team_code) {
        teams.set(row.visiting_team, { id: row.visiting_team, name: row.visiting_team_name, abbr: row.visiting_team_code });
      }
      if (!teams.has(row.home_team) || !teams.has(row.visiting_team)) {
        throw new WorkerError(`pwhl schedule: unknown team on game ${row.game_id}`);
      }

      const rawIso = row.GameDateISO8601?.trim();
      const startMs = rawIso && rawIso !== '0000-00-00T00:00:00' ? Date.parse(rawIso) : NaN;
      const validStart = Number.isFinite(startMs);
      let status: LiveBundleRows['games'][number]['status'];
      let startsAt: string | null = validStart ? new Date(startMs).toISOString() : null;
      let finalAt: string | null = null;
      let homeScore: number | null = null;
      let awayScore: number | null = null;
      let finishType: string | null = null;
      let observed = observedMs;

      if (row.final === '1') {
        if (!validStart) throw new WorkerError(`pwhl schedule: final game ${row.game_id} missing start time`);
        homeScore = parseScore(row.home_goal_count, 'home_goal_count');
        awayScore = parseScore(row.visiting_goal_count, 'visiting_goal_count');
        if (homeScore === awayScore) throw new WorkerError(`pwhl schedule: tied final ${row.game_id}`);
        finishType = Number(row.shootout) > 0 || /\bSO\b/.test(row.game_status) ? 'shootout'
          : Number(row.overtime) > 0 || /\bOT\b/.test(row.game_status) ? 'overtime' : 'regulation';
        const end = Math.min(startMs + finalTime, observedMs);
        if (end <= startMs) throw new WorkerError(`pwhl schedule: final before start ${row.game_id}`);
        status = 'final';
        finalAt = new Date(end).toISOString();
        observed = end;
      } else if (row.date_tbd === '1' || row.time_tbd === '1' || row.game_status === 'TBD' || !validStart) {
        status = 'tbd';
        startsAt = null;
      } else if (row.started === '1') {
        status = 'in_progress';
      } else if (/postponed/i.test(row.game_status)) {
        status = 'postponed';
      } else if (/cancel/i.test(row.game_status)) {
        status = 'cancelled';
      } else {
        status = 'scheduled';
      }

      games.push({
        id: row.game_id, home_id: row.home_team, away_id: row.visiting_team,
        season: year, phase: 'regular', league_date: row.date_played,
        starts_at: startsAt, venue: 'home', status, schedule_revision: 1, revision: 1,
        final_at: finalAt, finish_type: finishType, observed_at: new Date(observed).toISOString(),
        home_score: homeScore, away_score: awayScore,
      });
    }
  }

  if (!games.length) throw new WorkerError('pwhl schedule: no regular-season games');
  games.sort((a, b) => a.league_date.localeCompare(b.league_date) || a.id.localeCompare(b.id));
  const teamRows = [...teams.values()].sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));
  if (teamRows.length < 2) throw new WorkerError('pwhl schedule: missing teams');

  const seasonSummaries = ordered.slice().reverse().map(season => {
    const year = seasonYearById.get(season.season_id)!;
    const rows = games.filter(g => g.season === year);
    const next = rows.filter(g => g.status === 'scheduled' && g.starts_at &&
      Date.parse(g.starts_at) > observedMs && [g.home_id, g.away_id].includes(frostId))
      .sort((a, b) => Date.parse(a.starts_at!) - Date.parse(b.starts_at!))[0];
    return {
      season: year, seasonId: season.season_id, name: season.season_name,
      games: rows.length, finals: rows.filter(g => g.status === 'final').length,
      scheduled: rows.filter(g => g.status === 'scheduled' || g.status === 'tbd').length,
      nextFrostStart: next?.starts_at ?? null,
    };
  });

  return { teams: teamRows, games, summary: { seasons: seasonSummaries } };
}

function pwhlKey() {
  return process.env.PWHL_API_KEY?.trim() || defaultKey;
}

async function pwhlGet<T>(view: string, params: Record<string, string>, schema: z.ZodType<T>, label: string) {
  const url = new URL(api);
  url.searchParams.set('feed', 'modulekit');
  url.searchParams.set('view', view);
  url.searchParams.set('client_code', 'pwhl');
  url.searchParams.set('fmt', 'json');
  url.searchParams.set('key', pwhlKey());
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  return fetchJson(url, {}, schema, label);
}

function regularSeasons(all: readonly PwhlSeason[], seasonCount: number) {
  return all.filter(s => s.playoff === '0' && s.career === '1')
    .sort((a, b) => b.start_date.localeCompare(a.start_date))
    .slice(0, seasonCount);
}

export async function fetchPwhlData(seasonCount = 4, now = new Date()) {
  if (process.env.NODE_ENV === 'production') throw new WorkerError('Private fetch disabled in production');
  requirePermission('private', 'pwhl', 'pwhl', 'probe');
  const all = await pwhlGet('seasons', {}, seasonsResponse, 'pwhl seasons');
  const selected = regularSeasons(all.SiteKit.Seasons, seasonCount);
  if (!selected.length) throw new WorkerError('pwhl seasons: no regular seasons');
  const teamsBySeason = new Map<string, readonly PwhlTeam[]>();
  const schedules = new Map<string, readonly PwhlGame[]>();
  let requests = 1;
  for (const season of selected) {
    const [teams, schedule] = await Promise.all([
      pwhlGet('teamsbyseason', { season_id: season.season_id }, teamsResponse, 'pwhl teams'),
      pwhlGet('schedule', { season_id: season.season_id }, scheduleResponse, 'pwhl schedule'),
    ]);
    requests += 2;
    teamsBySeason.set(season.season_id, teams.SiteKit.Teamsbyseason);
    schedules.set(season.season_id, schedule.SiteKit.Schedule);
  }
  const normalized = normalizePwhl(selected, teamsBySeason, schedules, now);
  normalized.summary.requests = requests;
  return normalized;
}

export async function probePWHL(now = new Date()) {
  if (process.env.NODE_ENV === 'production') throw new WorkerError('Private probe disabled in production');
  const grant = requirePermission('private', 'pwhl', 'pwhl', 'probe');
  const all = await pwhlGet('seasons', {}, seasonsResponse, 'pwhl seasons');
  const latest = regularSeasons(all.SiteKit.Seasons, 1)[0];
  if (!latest) throw new WorkerError('pwhl seasons: no regular seasons');
  const schedule = await pwhlGet('schedule', { season_id: latest.season_id }, scheduleResponse, 'pwhl schedule');
  const rows = schedule.SiteKit.Schedule;
  const frost = rows.filter(g => g.home_team === frostId || g.visiting_team === frostId);
  const next = frost.filter(g => g.final !== '1' && g.GameDateISO8601 && Date.parse(g.GameDateISO8601) > +now)
    .sort((a, b) => Date.parse(a.GameDateISO8601!) - Date.parse(b.GameDateISO8601!))[0];
  return {
    ...grant, checkedAt: now.toISOString(), season: latest.season_name,
    games: rows.length, frostGames: frost.length,
    nextFrostStart: next?.GameDateISO8601 ? new Date(next.GameDateISO8601).toISOString() : null,
    status: 'partial', blockers: ['player logs not imported'],
  };
}

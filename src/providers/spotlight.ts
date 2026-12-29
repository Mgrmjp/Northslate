import { parse } from 'csv-parse/sync';
import type { Spotlight } from '../domain/contracts';
import type { League } from '../domain/games';
import {
  isUnavailableStatus, nflEligiblePositions, normalizeEspnAbbr, normalizeNflAbbr, normalizeNhlAbbr, parseToiSeconds,
  rankNbaSpotlight, rankNflSpotlight, rankNhlSpotlight, rankPwhlSpotlight,
  type HockeyGameLog, type HockeyRosterPlayer, type NbaPlayerSplits, type NbaRosterPlayer,
  type NbaSplitLine, type NflRosterPlayer, type NflStatLine, type NhlGameLog, type PwhlSeasonTotal,
} from '../domain/spotlight';
import { pwhlSeasonYear } from './pwhl';

const pwhlApi = 'https://lscluster.hockeytech.com/feed/index.php';
const pwhlDefaultKey = '446521baf8c38984';
const frostTeamId = '2';

async function getText(url: string, timeoutMs = 20000): Promise<string | null> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs), redirect: 'follow' });
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  }
}

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

async function getJson<T = unknown>(url: string, timeoutMs = 20000): Promise<T | null> {
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs), redirect: 'follow' });
      if (res.status === 429 && attempt < 3) {
        const ra = Number(res.headers.get('retry-after'));
        const waitMs = Number.isFinite(ra) && ra > 0 ? Math.min(ra * 1000, 6000) : 1500 * attempt;
        await sleep(waitMs);
        continue;
      }
      if (!res.ok) return null;
      return await res.json() as T;
    } catch {
      return null;
    }
  }
  return null;
}

async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let idx = 0;
  async function worker() {
    while (idx < items.length) {
      const i = idx++;
      out[i] = await fn(items[i]!);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

function num(raw: string | number | null | undefined): number {
  const n = Number(raw);
  return Number.isFinite(n) ? n : 0;
}

function optNum(raw: string | number | null | undefined): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

function parsePair(raw: string | undefined): [number, number] {
  if (!raw) return [0, 0];
  const [a, b] = raw.split('-');
  return [num(a), num(b)];
}

function parseCsvColumns(csv: string, keep: readonly string[]): Record<string, string>[] {
  try {
    return parse(csv, {
      bom: true,
      skip_empty_lines: true,
      columns(header: string[]) {
        return header.map(h => keep.includes(h) ? h : false);
      },
    }) as Record<string, string>[];
  } catch {
    return [];
  }
}

function normalizeName(raw: string | null | undefined) {
  return (raw ?? '')
    .toLowerCase()
    .replace(/\b(jr|sr|ii|iii|iv|v)\b\.?/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

async function fetchEspnInjuredNames(
  sport: 'basketball/nba' | 'football/nfl' | 'hockey/nhl',
  teamMatch: string,
): Promise<Set<string>> {
  const data = await getJson<{
    injuries?: { displayName?: string; injuries?: { status?: string; athlete?: { displayName?: string } }[] }[];
  }>(`https://site.api.espn.com/apis/site/v2/sports/${sport}/injuries`);
  const team = data?.injuries?.find(t => t.displayName?.includes(teamMatch));
  const out = new Set<string>();
  for (const i of team?.injuries ?? []) {
    if (isUnavailableStatus(i.status)) {
      const n = normalizeName(i.athlete?.displayName);
      if (n) out.add(n);
    }
  }
  return out;
}

// --- NFL ---
async function fetchNflSpotlight(season: number, opponentAbbr: string, cutoff: Date): Promise<Spotlight | null> {
  const base = 'https://github.com/nflverse/nflverse-data/releases/download';
  const [rosterCsv, injured] = await Promise.all([
    getText(`${base}/weekly_rosters/roster_weekly_${season}.csv`, 25000),
    fetchEspnInjuredNames('football/nfl', 'Vikings'),
  ]);
  if (!rosterCsv) throw new Error('nflverse roster fetch failed');

  const rosterRows = parseCsvColumns(rosterCsv, [
    'season', 'game_type', 'week', 'team', 'status', 'gsis_id', 'full_name', 'position', 'jersey_number', 'headshot_url',
  ]);
  const eligible = nflEligiblePositions;
  const minRows = rosterRows.filter(r =>
    Number(r.season) === season && r.game_type === 'REG' && r.status === 'ACT' &&
    normalizeNflAbbr(r.team ?? '') === 'MIN' && eligible.has(r.position ?? '') && r.gsis_id,
  );
  if (!minRows.length) return null;

  const latestWeek = Math.max(...minRows.map(r => num(r.week)));
  const rosterMap = new Map<string, NflRosterPlayer>();
  for (const r of minRows) {
    if (num(r.week) !== latestWeek) continue;
    const id = r.gsis_id!;
    const name = (r.full_name ?? '').trim();
    rosterMap.set(id, {
      id,
      name,
      position: r.position!,
      jersey: r.jersey_number?.trim() || null,
      headshotUrl: r.headshot_url?.trim() || null,
      excluded: injured.has(normalizeName(name)),
    });
  }
  const roster = [...rosterMap.values()];
  if (!roster.length) return null;

  const years = Array.from({ length: 5 }, (_, i) => season - 4 + i);
  const statCsvs = await mapLimit(years, 5, y => getText(`${base}/stats_player/stats_player_week_${y}.csv`, 25000));
  const lines: NflStatLine[] = [];
  const teamWeeks = new Set<number>();
  const playerCurWeeks = new Map<string, Set<number>>();
  const statCols = [
    'season', 'season_type', 'week', 'team', 'player_id', 'opponent_team', 'headshot_url',
    'attempts', 'passing_yards', 'passing_epa', 'passing_cpoe',
    'carries', 'rushing_yards', 'rushing_epa',
    'targets', 'receiving_yards', 'receiving_epa', 'wopr',
    'def_tackles_solo', 'def_tackles_with_assist', 'def_tackles_for_loss',
    'def_sacks', 'def_qb_hits', 'def_interceptions', 'def_pass_defended',
    'def_fumbles_forced', 'def_tds',
  ];
  for (let i = 0; i < years.length; i++) {
    const csv = statCsvs[i];
    if (!csv) continue;
    const rows = parseCsvColumns(csv, statCols);
    for (const r of rows) {
      if (r.season_type !== 'REG') continue;
      const rowSeason = Number(r.season) || years[i]!;
      const week = num(r.week);
      if (rowSeason === season && normalizeNflAbbr(r.team ?? '') === 'MIN' && week > 0) {
        teamWeeks.add(week);
      }
      if (!r.player_id || !rosterMap.has(r.player_id)) continue;
      if (rowSeason === season && week > 0) {
        const set = playerCurWeeks.get(r.player_id) ?? new Set<number>();
        set.add(week);
        playerCurWeeks.set(r.player_id, set);
      }
      // Backfill headshot if latest roster snapshot omitted it.
      const p = rosterMap.get(r.player_id)!;
      if (!p.headshotUrl && r.headshot_url?.trim()) p.headshotUrl = r.headshot_url.trim();
      lines.push({
        playerId: r.player_id,
        season: rowSeason,
        opponentAbbr: r.opponent_team ?? '',
        attempts: num(r.attempts),
        passingYards: num(r.passing_yards),
        passingEpa: optNum(r.passing_epa),
        passingCpoe: optNum(r.passing_cpoe),
        carries: num(r.carries),
        rushingYards: num(r.rushing_yards),
        rushingEpa: optNum(r.rushing_epa),
        targets: num(r.targets),
        receivingYards: num(r.receiving_yards),
        receivingEpa: optNum(r.receiving_epa),
        wopr: optNum(r.wopr),
        defTacklesSolo: num(r.def_tackles_solo),
        defTacklesAst: num(r.def_tackles_with_assist),
        defTfl: num(r.def_tackles_for_loss),
        defSacks: num(r.def_sacks),
        defQbHits: num(r.def_qb_hits),
        defInt: num(r.def_interceptions),
        defPd: num(r.def_pass_defended),
        defFf: num(r.def_fumbles_forced),
        defTds: num(r.def_tds),
      });
    }
  }
  const latestTwoWeeks = [...teamWeeks].sort((a, b) => b - a).slice(0, 2);
  if (latestTwoWeeks.length >= 2) {
    for (const p of roster) {
      const played = playerCurWeeks.get(p.id);
      p.recentActive = Boolean(played && latestTwoWeeks.some(w => played.has(w)));
    }
  }
  return rankNflSpotlight(roster, lines, { opponentAbbr, currentSeason: season, updatedAt: cutoff.toISOString() });
}

// --- NHL (MoneyPuck per-game two-way logs + NHL roster/headshots) ---
interface NhlRosterEntry {
  id: number;
  headshot?: string;
  firstName?: { default?: string };
  lastName?: { default?: string };
  sweaterNumber?: number;
  positionCode?: string;
}

const mpGameCols = [
  'playerId', 'season', 'gameDate', 'opposingTeam', 'situation',
  'icetime', 'gameScore', 'onIce_xGoalsPercentage', 'OnIce_A_xGoals', 'I_F_xGoals',
  'I_F_goals', 'I_F_primaryAssists', 'I_F_secondaryAssists', 'I_F_shotsOnGoal',
  'shotsBlockedByPlayer', 'I_F_hits', 'I_F_takeaways',
];

async function fetchNhlSpotlight(season: number, opponentAbbr: string, cutoff: Date): Promise<Spotlight | null> {
  const [rosterData, injured] = await Promise.all([
    getJson<{ forwards?: NhlRosterEntry[]; defensemen?: NhlRosterEntry[] }>('https://api-web.nhle.com/v1/roster/MIN/current'),
    fetchEspnInjuredNames('hockey/nhl', 'Wild'),
  ]);
  const rawSkaters = [...(rosterData?.forwards ?? []), ...(rosterData?.defensemen ?? [])];
  if (!rawSkaters.length) throw new Error('NHL roster fetch failed');

  const roster: HockeyRosterPlayer[] = rawSkaters.map(p => {
    const name = `${p.firstName?.default ?? ''} ${p.lastName?.default ?? ''}`.trim();
    return {
      id: String(p.id),
      name,
      position: p.positionCode ?? null,
      jersey: p.sweaterNumber != null ? String(p.sweaterNumber) : null,
      headshotUrl: p.headshot ?? null,
      excluded: injured.has(normalizeName(name)),
    };
  });

  const healthy = roster.filter(p => !p.excluded);
  const minSeason = season - 4;
  const teamDates = new Set<string>();
  const playerDates = new Map<string, Set<string>>();

  const results = await mapLimit(healthy, 6, async p => {
    const csv = await getText(
      `https://moneypuck.com/moneypuck/playerData/careers/gameByGame/regular/skaters/${p.id}.csv`,
      25000,
    );
    if (!csv) return [] as NhlGameLog[];
    const rows = parseCsvColumns(csv, mpGameCols);
    const out: NhlGameLog[] = [];
    for (const r of rows) {
      if (r.situation !== 'all') continue;
      const s = Number(r.season);
      if (!Number.isFinite(s) || s < minSeason || s > season) continue;
      if (s === season && r.gameDate) {
        teamDates.add(r.gameDate);
        const set = playerDates.get(p.id) ?? new Set<string>();
        set.add(r.gameDate);
        playerDates.set(p.id, set);
      }
      out.push({
        playerId: p.id,
        season: s,
        gameDate: r.gameDate,
        opponentAbbr: r.opposingTeam ?? '',
        gameScore: num(r.gameScore),
        onIceXgPct: num(r.onIce_xGoalsPercentage),
        onIceXgAgainst: num(r.OnIce_A_xGoals),
        iXg: num(r.I_F_xGoals),
        goals: num(r.I_F_goals),
        assists: num(r.I_F_primaryAssists) + num(r.I_F_secondaryAssists),
        shots: num(r.I_F_shotsOnGoal),
        blocks: num(r.shotsBlockedByPlayer),
        hits: num(r.I_F_hits),
        takeaways: num(r.I_F_takeaways),
        toiSeconds: num(r.icetime),
      });
    }
    return out;
  });

  const latestThree = [...teamDates].sort((a, b) => b.localeCompare(a)).slice(0, 3);
  if (latestThree.length >= 3) {
    for (const p of healthy) {
      const played = playerDates.get(p.id);
      p.recentActive = Boolean(played && latestThree.some(d => played.has(d)));
    }
  }
  return rankNhlSpotlight(roster, results.flat(), {
    opponentAbbr, currentSeason: season, updatedAt: cutoff.toISOString(),
  });
}

// --- NBA ---
interface EspnAthlete {
  id: string;
  displayName?: string;
  jersey?: string;
  position?: { abbreviation?: string };
  headshot?: { href?: string };
  injuries?: { status?: string }[];
}
interface EspnSplitResponse {
  labels?: string[];
  splitCategories?: {
    name?: string;
    splits?: { displayName?: string; abbreviation?: string; stats?: string[] }[];
  }[];
}

function parseEspnSplitLine(labels: string[], stats: string[] | undefined): NbaSplitLine | null {
  if (!stats?.length) return null;
  const idx = new Map(labels.map((l, i) => [l.toUpperCase(), i]));
  const get = (k: string) => {
    const i = idx.get(k);
    return i !== undefined ? stats[i] : undefined;
  };
  const gp = Math.round(num(get('GP')));
  if (gp <= 0) return null;
  const [fgm, fga] = parsePair(get('FG'));
  const [ftm, fta] = parsePair(get('FT'));
  return {
    gp,
    min: num(get('MIN')),
    fgm, fga, ftm, fta,
    oreb: num(get('OR')),
    dreb: num(get('DR')),
    reb: num(get('REB')),
    ast: num(get('AST')),
    blk: num(get('BLK')),
    stl: num(get('STL')),
    pf: num(get('PF')),
    tov: num(get('TO')),
    pts: num(get('PTS')),
  };
}

async function fetchNbaSpotlight(season: number, opponentAbbr: string, cutoff: Date): Promise<Spotlight | null> {
  const [rosterData, injured] = await Promise.all([
    getJson<{ athletes?: EspnAthlete[] }>(
      'https://site.api.espn.com/apis/site/v2/sports/basketball/nba/teams/min/roster',
    ),
    fetchEspnInjuredNames('basketball/nba', 'Timberwolves'),
  ]);
  const athletes = rosterData?.athletes ?? [];
  if (!athletes.length) throw new Error('NBA roster fetch failed');

  const roster: NbaRosterPlayer[] = athletes.map(a => {
    const name = a.displayName ?? '';
    const rosterInjured = Boolean(a.injuries?.some(i => isUnavailableStatus(i.status)));
    return {
      id: String(a.id),
      name,
      position: a.position?.abbreviation ?? null,
      jersey: a.jersey ?? null,
      headshotUrl: a.headshot?.href ?? null,
      excluded: rosterInjured || injured.has(normalizeName(name)),
    };
  });

  const healthy = roster.filter(p => !p.excluded);
  const targetOpp = normalizeEspnAbbr(opponentAbbr);
  const years = Array.from({ length: 5 }, (_, i) => season - i);
  const tasks = healthy.flatMap(p => years.map(y => ({ id: p.id, season: y, espnYear: y + 1 })));
  const fetched = await mapLimit(tasks, 6, async t => {
    const data = await getJson<EspnSplitResponse>(
      `https://site.web.api.espn.com/apis/common/v3/sports/basketball/nba/athletes/${t.id}/splits?season=${t.espnYear}`,
    );
    const labels = data?.labels ?? [];
    const cats = data?.splitCategories ?? [];
    const overallRaw = cats.find(c => c.name === 'split')?.splits?.find(s => s.abbreviation === 'Total' || s.displayName === 'All Splits');
    const oppRaw = cats.find(c => c.name === 'byOpponent')?.splits?.find(s => normalizeEspnAbbr(s.abbreviation ?? '') === targetOpp);
    return {
      playerId: t.id,
      season: t.season,
      overall: parseEspnSplitLine(labels, overallRaw?.stats),
      vsOpponent: parseEspnSplitLine(labels, oppRaw?.stats),
    };
  });

  const splitsMap = new Map<string, NbaPlayerSplits>();
  for (const row of fetched) {
    const existing = splitsMap.get(row.playerId) ?? { playerId: row.playerId, seasons: [] };
    existing.seasons.push({ season: row.season, overall: row.overall, vsOpponent: row.vsOpponent });
    splitsMap.set(row.playerId, existing);
  }
  return rankNbaSpotlight(roster, splitsMap, {
    opponentAbbr, currentSeason: season, updatedAt: cutoff.toISOString(),
  });
}

// --- PWHL ---
function pwhlUrl(view: string, params: Record<string, string>) {
  const key = process.env.PWHL_API_KEY?.trim() || pwhlDefaultKey;
  const u = new URL(pwhlApi);
  u.searchParams.set('feed', 'modulekit');
  u.searchParams.set('view', view);
  u.searchParams.set('client_code', 'pwhl');
  u.searchParams.set('fmt', 'json');
  u.searchParams.set('key', key);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  return u.toString();
}

async function fetchPwhlSpotlight(season: number, opponentAbbr: string, cutoff: Date): Promise<Spotlight | null> {
  const all = await getJson<{
    SiteKit?: { Seasons?: { season_id: string; playoff: string; career: string; start_date: string }[] };
  }>(pwhlUrl('seasons', {}));
  if (!all) throw new Error('PWHL seasons fetch failed');
  const regular = (all?.SiteKit?.Seasons ?? [])
    .filter(s => s.playoff === '0' && s.career === '1')
    .map(s => ({ id: s.season_id, year: pwhlSeasonYear(s.start_date), start: s.start_date }))
    .filter(s => s.year <= season && s.year >= season - 4)
    .sort((a, b) => b.start.localeCompare(a.start));
  const current = regular.find(s => s.year === season) ?? regular[0];
  if (!current) return null;

  const [rosterRes, statsRes] = await Promise.all([
    getJson<{
      SiteKit?: { Roster?: { player_id: string; name: string; position: string; active?: string; status?: string; tp_jersey_number?: string; player_image?: string }[] };
    }>(pwhlUrl('roster', { team_id: frostTeamId, season_id: current.id })),
    getJson<{
      SiteKit?: { Statviewtype?: Record<string, string | number>[] };
    }>(pwhlUrl('statviewtype', { type: 'topscorers', team_id: frostTeamId, season_id: current.id })),
  ]);

  const rawRoster = rosterRes?.SiteKit?.Roster ?? [];
  if (!rawRoster.length) throw new Error('PWHL roster fetch failed');
  const roster: HockeyRosterPlayer[] = rawRoster.map(p => ({
    id: String(p.player_id),
    name: p.name ?? '',
    position: p.position ?? null,
    jersey: p.tp_jersey_number?.trim() || null,
    headshotUrl: p.player_image?.trim() || null,
    excluded: p.active !== '1' || isUnavailableStatus(p.status),
  }));

  const totals = new Map<string, PwhlSeasonTotal>();
  for (const s of statsRes?.SiteKit?.Statviewtype ?? []) {
    const id = String(s.player_id ?? '');
    if (!id) continue;
    totals.set(id, {
      playerId: id,
      gamesPlayed: num(s.games_played),
      goals: num(s.goals),
      assists: num(s.assists),
      shots: num(s.shots),
      blocks: num(s.shots_blocked_by_player),
      plusMinus: num(s.plus_minus),
      pim: num(s.penalty_minutes),
      toiSeconds: num(s.ice_time),
    });
  }

  const shortlist = roster
    .filter(p => p.position !== 'G' && !p.excluded)
    .sort((a, b) => {
      const ta = totals.get(a.id);
      const tb = totals.get(b.id);
      const score = (t?: PwhlSeasonTotal) => t ? (t.toiSeconds / 600) + (t.goals + t.assists) * 2 + t.gamesPlayed : 0;
      return score(tb) - score(ta);
    })
    .slice(0, 14);

  const teamDates = new Set<string>();
  const playerDates = new Map<string, Set<string>>();
  const tasks = shortlist.flatMap(p => regular.map(s => ({ id: p.id, seasonId: s.id, year: s.year })));
  const results = await mapLimit(tasks, 6, async t => {
    const res = await getJson<{ SiteKit?: { Player?: { games?: Record<string, string | number>[] } } }>(
      pwhlUrl('player', { category: 'gamebygame', player_id: t.id, season_id: t.seasonId }),
    );
    return (res?.SiteKit?.Player?.games ?? []).map((g): HockeyGameLog => {
      const datePlayed = String(g.date_played ?? '');
      if (t.year === current.year && datePlayed) {
        teamDates.add(datePlayed);
        const set = playerDates.get(t.id) ?? new Set<string>();
        set.add(datePlayed);
        playerDates.set(t.id, set);
      }
      const pTeam = String(g.player_team ?? frostTeamId);
      const oppCode = String(g.home_team) === pTeam ? String(g.visiting_team_code ?? '') : String(g.home_team_code ?? '');
      return {
        playerId: t.id,
        season: t.year,
        opponentAbbr: oppCode,
        goals: num(g.goals),
        assists: num(g.assists),
        shots: num(g.shots),
        blocks: num(g.shots_blocked_by_player),
        hits: num(g.hits),
        plusMinus: num(g.plus_minus ?? g.plusminus),
        pim: num(g.penalty_minutes),
        toiSeconds: parseToiSeconds(String(g.ice_time_minutes_seconds ?? '')),
      };
    });
  });

  const latestTwo = [...teamDates].sort((a, b) => b.localeCompare(a)).slice(0, 2);
  if (latestTwo.length >= 2) {
    for (const p of shortlist) {
      const played = playerDates.get(p.id);
      p.recentActive = Boolean(played && latestTwo.some(d => played.has(d)));
    }
  }

  return rankPwhlSpotlight(roster, totals, results.flat(), {
    opponentAbbr, currentSeason: current.year, updatedAt: cutoff.toISOString(),
  });
}

export async function fetchSpotlight(
  league: League,
  season: number,
  opponentAbbr: string,
  cutoff: Date,
): Promise<Spotlight | null> {
  if (process.env.NODE_ENV === 'production') return null;
  if (league === 'nfl') return fetchNflSpotlight(season, opponentAbbr, cutoff);
  if (league === 'nhl') return fetchNhlSpotlight(season, opponentAbbr, cutoff);
  if (league === 'nba') return fetchNbaSpotlight(season, opponentAbbr, cutoff);
  if (league === 'pwhl') return fetchPwhlSpotlight(season, opponentAbbr, cutoff);
  return null;
}

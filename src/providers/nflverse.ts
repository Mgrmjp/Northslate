import { parse } from 'csv-parse/sync';
import { WorkerError } from '../worker-error';
import type { LiveBundleRows } from './onice';
import { requirePermission } from './permissions';

const assets = {
  games: 'schedules/games.csv',
  stats: 'stats_player/stats_player_week_2026.csv',
  rosters: 'weekly_rosters/roster_weekly_2026.csv',
};
type Dataset = keyof typeof assets;

const fields = {
  games: ['season', 'game_type', 'week', 'game_id', 'gameday', 'gametime', 'location',
    'home_team', 'away_team', 'home_score', 'away_score'],
  stats: ['season', 'season_type', 'week', 'game_id', 'player_id', 'team', 'opponent_team',
    'position', 'targets', 'receiving_yards', 'attempts', 'passing_yards', 'carries', 'rushing_yards'],
  rosters: ['season', 'game_type', 'week', 'team', 'gsis_id', 'status'],
};

async function downloadAsset(path: string, label: string) {
  const url = `https://github.com/nflverse/nflverse-data/releases/download/${path}`;
  const response = await fetch(url, { signal: AbortSignal.timeout(60000) });
  if (!response.ok || !response.body) throw new WorkerError(`${label}: HTTP ${response.status}`);
  const chunks = [];
  let bytes = 0;
  for await (const chunk of response.body) {
    bytes += chunk.length;
    if (bytes > 32 * 1024 * 1024) throw new WorkerError(`${label}: CSV exceeds 32 MiB`);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function download(key: Dataset) {
  return downloadAsset(assets[key], `nflverse ${key}`);
}

export async function nflSchedule() {
  if (process.env.NODE_ENV === 'production') throw new WorkerError('Private probe disabled in production');
  requirePermission('private', 'nfl', 'nflverse', 'probe');
  return regular('games', await download('games'));
}

function regular(key: Dataset, csv: string) {
  let rows: Record<string, string>[];
  try {
    rows = parse(csv, {
      bom: true,
      columns(header: string[]) {
        const keep = fields[key];
        if (keep.some(name => header.filter(h => h === name).length !== 1)) throw new Error();
        return header.map(h => keep.includes(h) ? h : false);
      },
    });
  } catch {
    throw new WorkerError(`nflverse ${key}: invalid CSV or changed columns`);
  }
  const selected = rows.filter(r => r.season === '2026' && (r.game_type ?? r.season_type) === 'REG');
  if (!selected.length) throw new WorkerError(`nflverse ${key}: no regular-season rows`);
  return selected;
}

export function inspectNFL(csv: Record<Dataset, string>, now: number) {
  const games = new Map<string, Record<string, string>>();
  const upcoming: number[] = [];
  let scored = 0;
  let ties = 0;
  let neutral = 0;
  for (const g of regular('games', csv.games)) {
    if (!g.game_id || games.has(g.game_id) || !g.home_team || !g.away_team || g.home_team === g.away_team) {
      throw new WorkerError('nflverse games: missing or ambiguous identity');
    }
    games.set(g.game_id, g);
    if (g.location === 'Neutral') neutral++;
    if (g.home_score || g.away_score) {
      if (!/^\d+$/.test(g.home_score!) || !/^\d+$/.test(g.away_score!)) throw new WorkerError('nflverse games: incomplete score');
      scored++;
      if (g.home_score === g.away_score) ties++;
    } else if (g.gametime && [g.home_team, g.away_team].includes('MIN')) {
      const start = Temporal.PlainDateTime.from(`${g.gameday}T${g.gametime}`)
        .toZonedDateTime('America/New_York', { disambiguation: 'reject' });
      if (start.epochMilliseconds > now) upcoming.push(start.epochMilliseconds);
    }
  }
  const rosters = regular('rosters', csv.rosters);
  const members = new Set<string>();
  const ambiguous = new Set<string>();
  for (const r of rosters) {
    if (!r.gsis_id || !r.team || !r.week) continue;
    const key = `${r.week}/${r.team}/${r.gsis_id}`;
    if (members.has(key)) ambiguous.add(key);
    members.add(key);
  }
  const lines = regular('stats', csv.stats);
  const seen = new Set<string>();
  const sides = new Set<string>();
  const clubs = new Map<string, Set<string>>();
  let rosterMatches = 0;
  let zeroYards = 0;
  for (const r of lines) {
    const g = games.get(r.game_id!);
    const key = `${r.game_id}/${r.player_id}`;
    if (!g || !r.player_id || !r.team || !r.week || g.week !== r.week || seen.has(key) ||
        ![g.home_team, g.away_team].includes(r.team) ||
        (r.team === g.home_team ? g.away_team : g.home_team) !== r.opponent_team) {
      throw new WorkerError('nflverse stats: missing, ambiguous or inconsistent game/player');
    }
    seen.add(key);
    const member = `${r.week}/${r.team}/${r.player_id}`;
    if (!members.has(member) || ambiguous.has(member)) continue;
    rosterMatches++;
    sides.add(`${r.game_id}/${r.team}`);
    const teams = clubs.get(r.player_id) ?? new Set<string>();
    teams.add(r.team);
    clubs.set(r.player_id, teams);
    if ((r.position === 'WR' || r.position === 'TE') && Number(r.targets) >= 3 && r.receiving_yards === '0') zeroYards++;
  }
  const bothSides = [...games.values()].filter(g => g.home_score &&
    [g.away_team, g.home_team].every(t => sides.has(`${g.game_id}/${t}`))).length;
  return {
    season: 2026, games: games.size, scored, bothSides, neutral, ties,
    nextVikingsStart: upcoming.length ? new Date(Math.min(...upcoming)).toISOString() : null,
    playerLines: lines.length, rosterRows: rosters.length, rosterMatches, zeroYards,
    multipleClubs: [...clubs.values()].filter(s => s.size > 1).length,
  };
}

export async function probeNFL() {
  if (process.env.NODE_ENV === 'production') throw new WorkerError('Private probe disabled in production');
  const grant = requirePermission('private', 'nfl', 'nflverse', 'probe');
  const [games, stats, rosters] = await Promise.all([download('games'), download('stats'), download('rosters')]);
  const now = Date.now();
  return {
    ...grant, checkedAt: new Date(now).toISOString(), assets, ...inspectNFL({ games, stats, rosters }, now),
    status: 'partial', blockers: ['unverified final status', 'independent reconciliation pending'],
  };
}

const nflTeams: Record<string, string> = {
  ARI: 'Arizona Cardinals', ATL: 'Atlanta Falcons', BAL: 'Baltimore Ravens', BUF: 'Buffalo Bills',
  CAR: 'Carolina Panthers', CHI: 'Chicago Bears', CIN: 'Cincinnati Bengals', CLE: 'Cleveland Browns',
  DAL: 'Dallas Cowboys', DEN: 'Denver Broncos', DET: 'Detroit Lions', GB: 'Green Bay Packers',
  HOU: 'Houston Texans', IND: 'Indianapolis Colts', JAX: 'Jacksonville Jaguars', KC: 'Kansas City Chiefs',
  LA: 'Los Angeles Rams', LAC: 'Los Angeles Chargers', LV: 'Las Vegas Raiders', MIA: 'Miami Dolphins',
  MIN: 'Minnesota Vikings', NE: 'New England Patriots', NO: 'New Orleans Saints', NYG: 'New York Giants',
  NYJ: 'New York Jets', PHI: 'Philadelphia Eagles', PIT: 'Pittsburgh Steelers', SEA: 'Seattle Seahawks',
  SF: 'San Francisco 49ers', TB: 'Tampa Bay Buccaneers', TEN: 'Tennessee Titans', WAS: 'Washington Commanders',
};
const nflAliases: Record<string, string> = { OAK: 'LV', SD: 'LAC', STL: 'LA' };
const nflAbbr = (raw?: string) => {
  const code = raw?.trim() ?? '';
  return nflAliases[code] ?? code;
};
const eligiblePositions = ['QB', 'RB', 'WR', 'TE'];
const liveFields = {
  games: ['season', 'game_type', 'week', 'game_id', 'gameday', 'gametime', 'location',
    'home_team', 'away_team', 'home_score', 'away_score', 'overtime'],
  stats: ['season', 'season_type', 'week', 'game_id', 'player_id', 'player_display_name', 'player_name',
    'position', 'team', 'opponent_team', 'attempts', 'passing_yards', 'passing_tds',
    'carries', 'rushing_yards', 'targets', 'receiving_yards'],
  rosters: ['season', 'game_type', 'week', 'team', 'status', 'gsis_id', 'full_name', 'position'],
};
type LiveKey = keyof typeof liveFields;

function liveRows(csv: string, key: LiveKey, label: string) {
  try {
    return parse(csv, {
      bom: true,
      columns(header: string[]) {
        const keep = liveFields[key];
        if (keep.some(name => header.filter(h => h === name).length !== 1)) throw new Error();
        return header.map(h => keep.includes(h) ? h : false);
      },
    }) as Record<string, string>[];
  } catch {
    throw new WorkerError(`${label}: invalid CSV or changed columns`);
  }
}

function optionalCount(value: string | undefined, label: string) {
  const v = value?.trim() ?? '';
  if (!v) return null;
  if (!/^\d+$/.test(v)) throw new WorkerError(`${label}: invalid count`);
  const n = Number(v);
  if (!Number.isSafeInteger(n) || n > 2147483647) throw new WorkerError(`${label}: count out of range`);
  return n;
}

function optionalYards(value: string | undefined, label: string) {
  const v = value?.trim() ?? '';
  if (!v) return null;
  if (!/^-?\d+$/.test(v)) throw new WorkerError(`${label}: invalid yardage`);
  const n = Number(v);
  if (!Number.isSafeInteger(n) || n < -2147483648 || n > 2147483647) throw new WorkerError(`${label}: yardage out of range`);
  return n;
}

function easternStart(gameday: string | undefined, gametime: string | undefined, label: string) {
  if (!gameday || !/^\d{4}-\d{2}-\d{2}$/.test(gameday)) throw new WorkerError(`${label}: invalid game date`);
  const time = gametime?.trim() ?? '';
  if (!time) return null;
  if (!/^\d{2}:\d{2}$/.test(time)) throw new WorkerError(`${label}: invalid game time`);
  try {
    return Temporal.PlainDateTime.from(`${gameday}T${time}`)
      .toZonedDateTime('America/New_York', { disambiguation: 'reject' }).epochMilliseconds;
  } catch {
    throw new WorkerError(`${label}: invalid game time`);
  }
}

export function nflSeasonStartYear(now = new Date()) {
  const month = now.getUTCMonth() + 1;
  return month >= 7 ? now.getUTCFullYear() : now.getUTCFullYear() - 1;
}

export function normalizeNfl(input: {
  games: Record<string, string>[];
  stats: Record<string, string>[];
  rosters: Record<string, string>[];
}, seasons: number[], observedAt: Date): LiveBundleRows {
  const wanted = new Set(seasons);
  const observedMs = +observedAt;
  const selectedGames = input.games.filter(g => wanted.has(Number(g.season)) && g.game_type === 'REG');
  if (!selectedGames.length) throw new WorkerError('nflverse games: no regular-season games');
  const teamIds = new Set<string>();
  const gameInfo = new Map<string, {
    week: string; home: string; away: string; final: boolean; finalAt: string | null;
  }>();
  const teams = new Map<string, { id: string; name: string; abbr: string }>();
  const games: LiveBundleRows['games'] = [];
  const finalTime = 3 * 3600000;
  for (const g of selectedGames) {
    const label = 'nflverse games';
    if (!g.game_id || gameInfo.has(g.game_id)) throw new WorkerError(`${label}: duplicate or missing game ID`);
    const home = nflAbbr(g.home_team);
    const away = nflAbbr(g.away_team);
    if (!home || !away || home === away) throw new WorkerError(`${label}: invalid teams`);
    for (const abbr of [home, away]) {
      const name = nflTeams[abbr];
      if (!name) throw new WorkerError(`${label}: unknown team ${abbr}`);
      teamIds.add(abbr);
      teams.set(abbr, { id: abbr, name, abbr });
    }
    if (!g.gameday || !/^\d{4}-\d{2}-\d{2}$/.test(g.gameday)) throw new WorkerError(`${label}: invalid game date`);
    const start = easternStart(g.gameday, g.gametime, label);
    const homeScore = g.home_score?.trim() ? optionalCount(g.home_score, `${label}: home_score`) : null;
    const awayScore = g.away_score?.trim() ? optionalCount(g.away_score, `${label}: away_score`) : null;
    if ((homeScore === null) !== (awayScore === null)) throw new WorkerError(`${label}: incomplete score`);
    const played = homeScore !== null && awayScore !== null;
    const overtime = g.overtime?.trim() ?? '';
    if (overtime && overtime !== '0' && overtime !== '1') throw new WorkerError(`${label}: invalid overtime flag`);
    const venue = g.location === 'Neutral' ? 'neutral' : g.location === 'Home' ? 'home' : 'unknown';
    let status: LiveBundleRows['games'][number]['status'];
    let startsAt: string | null = start === null ? null : new Date(start).toISOString();
    let finalAt: string | null = null;
    let observed = observedMs;
    let finishType: string | null = null;
    if (played) {
      if (start === null) throw new WorkerError(`${label}: final missing start time`);
      if (start >= observedMs) throw new WorkerError(`${label}: final before start`);
      const end = Math.min(start + finalTime, observedMs);
      status = 'final';
      finalAt = new Date(end).toISOString();
      observed = end;
      finishType = overtime === '1' ? 'overtime' : overtime === '0' ? 'regulation' : null;
    } else {
      status = startsAt === null ? 'tbd' : 'scheduled';
    }
    gameInfo.set(g.game_id, { week: g.week ?? '', home, away, final: status === 'final', finalAt });
    games.push({
      id: g.game_id, home_id: home, away_id: away, season: Number(g.season), phase: 'regular',
      league_date: g.gameday, starts_at: startsAt, venue, status, schedule_revision: 1, revision: 1,
      final_at: finalAt, finish_type: finishType, observed_at: new Date(observed).toISOString(),
      home_score: homeScore, away_score: awayScore,
    });
  }
  games.sort((a, b) => a.league_date.localeCompare(b.league_date) || a.id.localeCompare(b.id));

  const players = new Map<string, { id: string; name: string; position: string }>();
  const lines: NonNullable<LiveBundleRows['lines']> = [];
  const seenLines = new Set<string>();
  for (const s of input.stats) {
    if (!wanted.has(Number(s.season)) || s.season_type !== 'REG') continue;
    if (!eligiblePositions.includes(s.position ?? '')) continue;
    const label = 'nflverse stats';
    const game = gameInfo.get(s.game_id ?? '');
    if (!game || !game.final) throw new WorkerError(`${label}: missing or unfinished game`);
    if (String(s.week) !== String(game.week)) throw new WorkerError(`${label}: wrong week`);
    const team = nflAbbr(s.team);
    const opp = nflAbbr(s.opponent_team);
    if (!s.player_id || !team || !opp) throw new WorkerError(`${label}: missing player identity`);
    if (![game.home, game.away].includes(team) ||
        (team === game.home ? game.away : game.home) !== opp) {
      throw new WorkerError(`${label}: inconsistent team or opponent`);
    }
    const key = `${s.game_id}\0${s.player_id}`;
    if (seenLines.has(key)) throw new WorkerError(`${label}: duplicate game and player`);
    seenLines.add(key);
    const name = (s.player_display_name || s.player_name || '').trim();
    if (!name) throw new WorkerError(`${label}: missing player name`);
    if (!players.has(s.player_id)) {
      players.set(s.player_id, { id: s.player_id, name, position: s.position! });
    }
    lines.push({
      game_id: s.game_id!, player_id: s.player_id, team_id: team, opponent_id: opp,
      position: s.position!, played: true, seconds: null, revision: 1, observed_at: game.finalAt!,
      attempts: optionalCount(s.attempts, label), passing_yards: optionalYards(s.passing_yards, label),
      passing_touchdowns: optionalCount(s.passing_tds, label), carries: optionalCount(s.carries, label),
      rushing_yards: optionalYards(s.rushing_yards, label), targets: optionalCount(s.targets, label),
      receiving_yards: optionalYards(s.receiving_yards, label),
    });
  }
  if (!lines.length) throw new WorkerError('nflverse stats: no player lines');

  const currentSeason = Math.max(...seasons);
  const latestWeek = new Map<string, number>();
  for (const r of input.rosters) {
    if (Number(r.season) !== currentSeason || r.game_type !== 'REG' || r.status !== 'ACT') continue;
    if (!eligiblePositions.includes(r.position ?? '') || !r.team) continue;
    const week = Number(r.week);
    if (!Number.isInteger(week)) continue;
    latestWeek.set(r.team, Math.max(latestWeek.get(r.team) ?? 0, week));
  }
  const rosters: NonNullable<LiveBundleRows['rosters']> = [];
  const seenRosterPlayers = new Set<string>();
  const stamp = observedAt.toISOString();
  for (const r of input.rosters) {
    if (Number(r.season) !== currentSeason || r.game_type !== 'REG' || r.status !== 'ACT') continue;
    if (!eligiblePositions.includes(r.position ?? '') || !r.team || !r.gsis_id) continue;
    if (Number(r.week) !== latestWeek.get(r.team)) continue;
    if (!players.has(r.gsis_id)) continue;
    if (!nflTeams[r.team]) throw new WorkerError('nflverse rosters: unknown team');
    if (seenRosterPlayers.has(r.gsis_id)) throw new WorkerError('nflverse rosters: duplicate active player');
    seenRosterPlayers.add(r.gsis_id);
    rosters.push({
      player_id: r.gsis_id, team_id: r.team, role: r.position!, status: 'active',
      effective_from: stamp, effective_to: null, observed_at: stamp, source: 'nflverse',
    });
  }
  if (!rosters.length) throw new WorkerError('nflverse rosters: no active roster rows');

  const teamRows = [...teams.values()].sort((a, b) => a.id.localeCompare(b.id));
  const playerRows = [...players.values()].sort((a, b) => a.id.localeCompare(b.id));
  const seasonSummaries = seasons.slice().sort((a, b) => a - b).map(season => {
    const rows = games.filter(g => g.season === season);
    const next = rows.filter(g => g.status === 'scheduled' && g.starts_at &&
      Date.parse(g.starts_at) > observedMs && [g.home_id, g.away_id].includes('MIN'))
      .sort((a, b) => Date.parse(a.starts_at!) - Date.parse(b.starts_at!))[0];
    return {
      season, games: rows.length, finals: rows.filter(g => g.status === 'final').length,
      scheduled: rows.filter(g => g.status === 'scheduled' || g.status === 'tbd').length,
      nextVikingsStart: next?.starts_at ?? null,
    };
  });
  return {
    teams: teamRows, games, players: playerRows, rosters, lines,
    summary: {
      seasons: seasonSummaries, players: playerRows.length, rosterRows: rosters.length,
      playerLines: lines.length, zeroReceivingYardLines: lines.filter(l =>
        (l.targets as number | null) != null && (l.targets as number) >= 3 && l.receiving_yards === 0).length,
    },
  };
}

export async function fetchNflData(seasonCount = 2, now = new Date()) {
  if (process.env.NODE_ENV === 'production') throw new WorkerError('Private fetch disabled in production');
  requirePermission('private', 'nfl', 'nflverse', 'probe');
  const current = nflSeasonStartYear(now);
  const seasons = Array.from({ length: seasonCount }, (_, i) => current - i).sort((a, b) => a - b);
  const [gamesCsv, rosterCsv, ...statFiles] = await Promise.all([
    downloadAsset('schedules/games.csv', 'nflverse games'),
    downloadAsset(`weekly_rosters/roster_weekly_${current}.csv`, `nflverse rosters ${current}`),
    ...seasons.map(season =>
      downloadAsset(`stats_player/stats_player_week_${season}.csv`, `nflverse stats ${season}`),
    ),
  ]);
  const games = liveRows(gamesCsv!, 'games', 'nflverse games');
  const rosters = liveRows(rosterCsv!, 'rosters', `nflverse rosters ${current}`);
  const stats: Record<string, string>[] = [];
  for (let i = 0; i < seasons.length; i++) {
    stats.push(...liveRows(statFiles[i]!, 'stats', `nflverse stats ${seasons[i]}`));
  }
  const normalized = normalizeNfl({ games, stats, rosters }, seasons, now);
  normalized.summary.requests = 2 + seasons.length;
  return normalized;
}

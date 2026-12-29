import type { Spotlight } from './contracts';

export function hollingerGameScore(s: {
  pts: number; fgm: number; fga: number; fta: number; ftm: number;
  oreb: number; dreb: number; stl: number; ast: number; blk: number; pf: number; tov: number;
}) {
  return s.pts + 0.4 * s.fgm - 0.7 * s.fga - 0.4 * (s.fta - s.ftm)
    + 0.7 * s.oreb + 0.3 * s.dreb + s.stl + 0.7 * s.ast + 0.7 * s.blk - 0.4 * s.pf - s.tov;
}

export function trueShootingPct(pts: number, fga: number, fta: number) {
  const denom = 2 * (fga + 0.44 * fta);
  return denom > 0 ? (pts / denom) * 100 : null;
}

export function hockeyGameScore(s: {
  goals: number; assists: number; shots: number; blocks?: number; hits?: number;
  plusMinus: number; pim: number; toiSeconds?: number; isDefense?: boolean;
}) {
  const toiBonus = s.isDefense ? 0.02 * Math.max(0, (s.toiSeconds ?? 0) / 60 - 16) : 0;
  return 0.75 * s.goals + 0.7 * s.assists + 0.075 * s.shots + 0.15 * (s.blocks ?? 0)
    + 0.04 * (s.hits ?? 0) + 0.2 * s.plusMinus - 0.15 * (s.pim / 2) + toiBonus;
}

export function per60(count: number, seconds: number) {
  return seconds > 0 ? (count * 3600) / seconds : null;
}

export function parseToiSeconds(mmss: string | null | undefined) {
  if (!mmss) return 0;
  const parts = mmss.trim().split(':');
  if (parts.length !== 2) return 0;
  const m = Number(parts[0]);
  const s = Number(parts[1]);
  return Number.isFinite(m) && Number.isFinite(s) && m >= 0 && s >= 0 ? Math.round(m * 60 + s) : 0;
}

const espnAliases: Record<string, string> = {
  GS: 'GSW', NO: 'NOP', NY: 'NYK', SA: 'SAS', UTAH: 'UTA', WSH: 'WAS',
};
export function normalizeEspnAbbr(raw: string) {
  const code = raw.trim().toUpperCase().replace(/^(VS|@)\s+/i, '');
  return espnAliases[code] ?? code;
}

const nhlAliases: Record<string, string> = {
  ARI: 'UTA', 'T.B': 'TBL', 'N.J': 'NJD', 'L.A': 'LAK', 'S.J': 'SJS',
};
export function normalizeNhlAbbr(raw: string) {
  const code = raw.trim().toUpperCase();
  return nhlAliases[code] ?? code;
}

const nflAliases: Record<string, string> = { OAK: 'LV', SD: 'LAC', STL: 'LA' };
export function normalizeNflAbbr(raw: string) {
  const code = raw.trim().toUpperCase();
  return nflAliases[code] ?? code;
}

const unavailableRe = /\b(out|doubtful|questionable|day-to-day|dtd|ir|ltir|pup|nfi|suspend\w*|inactive|injured)\b/i;
export function isUnavailableStatus(status: string | null | undefined) {
  return Boolean(status && unavailableRe.test(status));
}

function liftRankScore(vsVal: number, otherVal: number | null, games: number, scale = 1) {
  const w = games / (games + 2);
  const base = vsVal / scale;
  const lift = otherVal !== null ? 0.75 * ((vsVal - otherVal) / scale) : 0;
  return w * (base + lift);
}

function signed(n: number, digits = 2) {
  return `${n >= 0 ? '+' : ''}${n.toFixed(digits)}`;
}

function fmtDelta(vsVal: number, otherVal: number, digits = 2) {
  return `${signed(vsVal - otherVal, digits)} vs avg`;
}

function spanLabel(seasons: number[], league: 'nfl' | 'nhl' | 'nba' | 'pwhl') {
  if (!seasons.length) return '';
  const min = Math.min(...seasons);
  const max = Math.max(...seasons);
  const fmt = (y: number) => league === 'nfl' ? String(y) : `${y}-${String(y + 1).slice(-2)}`;
  return min === max ? fmt(min) : `${fmt(min)} to ${fmt(max)}`;
}

function avg(values: number[]) {
  return values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0;
}

function isDefensePos(pos: string | null | undefined) {
  return pos === 'D' || pos === 'LD' || pos === 'RD';
}

export interface SpotlightOpts {
  opponentAbbr: string;
  currentSeason: number;
  updatedAt: string;
}

// --- NFL ---
const nflOffensePositions = new Set(['QB', 'RB', 'WR', 'TE']);
const nflDefensePositions = new Set(['DL', 'DE', 'DT', 'NT', 'LB', 'OLB', 'ILB', 'CB', 'S', 'FS', 'SS', 'DB']);
export const nflEligiblePositions = new Set([...nflOffensePositions, ...nflDefensePositions]);

export interface NflRosterPlayer {
  id: string;
  name: string;
  position: string;
  jersey: string | null;
  headshotUrl: string | null;
  excluded?: boolean;
  recentActive?: boolean;
}
export interface NflStatLine {
  playerId: string;
  season: number;
  opponentAbbr: string;
  attempts: number;
  passingYards: number;
  passingEpa: number | null;
  passingCpoe: number | null;
  carries: number;
  rushingYards: number;
  rushingEpa: number | null;
  targets: number;
  receivingYards: number;
  receivingEpa: number | null;
  wopr: number | null;
  defTacklesSolo?: number;
  defTacklesAst?: number;
  defTfl?: number;
  defSacks?: number;
  defQbHits?: number;
  defInt?: number;
  defPd?: number;
  defFf?: number;
  defTds?: number;
}

export function nflDefensiveImpact(l: NflStatLine) {
  return 3.0 * (l.defInt ?? 0)
    + 2.5 * (l.defFf ?? 0)
    + 2.0 * (l.defSacks ?? 0)
    + 1.2 * (l.defTfl ?? 0)
    + 1.0 * (l.defPd ?? 0)
    + 0.75 * (l.defQbHits ?? 0)
    + 0.5 * (l.defTacklesSolo ?? 0)
    + 0.25 * (l.defTacklesAst ?? 0)
    + 4.0 * (l.defTds ?? 0);
}

function nflHasDefensiveStat(l: NflStatLine) {
  return (l.defTacklesSolo ?? 0) + (l.defTacklesAst ?? 0) + (l.defSacks ?? 0)
    + (l.defTfl ?? 0) + (l.defQbHits ?? 0) + (l.defInt ?? 0)
    + (l.defPd ?? 0) + (l.defFf ?? 0) + (l.defTds ?? 0) > 0;
}

function nflQualifies(pos: string, l: NflStatLine) {
  if (pos === 'QB') return l.attempts >= 10;
  if (pos === 'RB') return l.carries >= 5;
  if (pos === 'WR' || pos === 'TE') return l.targets >= 2;
  if (nflDefensePositions.has(pos)) return nflHasDefensiveStat(l);
  return false;
}

function nflTotalEpa(l: NflStatLine) {
  return (l.passingEpa ?? 0) + (l.rushingEpa ?? 0) + (l.receivingEpa ?? 0);
}

export function rankNflSpotlight(
  roster: readonly NflRosterPlayer[],
  lines: readonly NflStatLine[],
  opts: SpotlightOpts,
): Spotlight | null {
  const opp = normalizeNflAbbr(opts.opponentAbbr);
  const minSeason = opts.currentSeason - 4;
  const byPlayer = new Map<string, NflStatLine[]>();
  for (const l of lines) {
    if (l.season < minSeason || l.season > opts.currentSeason) continue;
    const arr = byPlayer.get(l.playerId) ?? [];
    arr.push({ ...l, opponentAbbr: normalizeNflAbbr(l.opponentAbbr) });
    byPlayer.set(l.playerId, arr);
  }

  type Entry = {
    p: NflRosterPlayer; isDef: boolean; games: NflStatLine[];
    vsVal: number; otherVal: number | null; rankScore: number;
  };
  const vsPool: Entry[] = [];

  for (const p of roster) {
    if (p.excluded === true || p.recentActive === false) continue;
    if (!nflEligiblePositions.has(p.position)) continue;
    const isDef = nflDefensePositions.has(p.position);
    const metricFn = isDef ? nflDefensiveImpact : nflTotalEpa;
    const scale = isDef ? 3.5 : p.position === 'QB' ? 6.0 : 3.0;
    const qual = (byPlayer.get(p.id) ?? []).filter(l => nflQualifies(p.position, l));
    const vs = qual.filter(l => l.opponentAbbr === opp);
    if (vs.length < 2) continue;
    const others = qual.filter(l => l.opponentAbbr !== opp);
    const vsVal = avg(vs.map(metricFn));
    if (vsVal <= 0) continue;
    const otherVal = others.length >= 2 ? avg(others.map(metricFn)) : null;
    vsPool.push({
      p, isDef, games: vs, vsVal, otherVal,
      rankScore: liftRankScore(vsVal, otherVal, vs.length, scale),
    });
  }

  const pick = vsPool.sort((a, b) =>
    b.rankScore - a.rankScore || b.games.length - a.games.length || a.p.id.localeCompare(b.p.id))[0];
  if (!pick) return null;

  const { p, isDef, games, vsVal, otherVal } = pick;
  const g = games.length;
  const secondary: Spotlight['secondary'] = [];
  if (isDef) {
    secondary.push({ label: 'Sacks / g', value: avg(games.map(x => x.defSacks ?? 0)).toFixed(2) });
    secondary.push({ label: 'Tkl / g', value: avg(games.map(x => (x.defTacklesSolo ?? 0) + (x.defTacklesAst ?? 0))).toFixed(1) });
    secondary.push({ label: 'PD+INT / g', value: avg(games.map(x => (x.defPd ?? 0) + (x.defInt ?? 0))).toFixed(2) });
  } else if (p.position === 'QB') {
    const cpoeVals = games.map(x => x.passingCpoe).filter((v): v is number => v !== null && Number.isFinite(v));
    if (cpoeVals.length) secondary.push({ label: 'CPOE', value: `${signed(avg(cpoeVals), 1)}%` });
    secondary.push({ label: 'Pass yds/g', value: avg(games.map(x => x.passingYards)).toFixed(1) });
  } else if (p.position === 'RB') {
    secondary.push({ label: 'Rush EPA/g', value: signed(avg(games.map(x => x.rushingEpa ?? 0)), 2) });
    secondary.push({ label: 'Scrim yds/g', value: avg(games.map(x => x.rushingYards + x.receivingYards)).toFixed(1) });
  } else {
    const woprVals = games.map(x => x.wopr).filter((v): v is number => v !== null && Number.isFinite(v));
    if (woprVals.length) secondary.push({ label: 'WOPR', value: avg(woprVals).toFixed(2) });
    secondary.push({ label: 'Rec yds/g', value: avg(games.map(x => x.receivingYards)).toFixed(1) });
  }

  const seasons = games.map(x => x.season);
  const span = spanLabel(seasons, 'nfl');
  const primaryValue = isDef ? vsVal.toFixed(2) : signed(vsVal, 2);
  const primaryLabel = isDef ? 'Def Impact' : 'EPA / g';
  const baseline = otherVal !== null
    ? { value: isDef ? otherVal.toFixed(2) : signed(otherVal, 2), delta: fmtDelta(vsVal, otherVal, 2) }
    : undefined;
  const blurb = otherVal !== null
    ? `Averages ${primaryValue} ${primaryLabel} in ${g} meetings vs ${opp} (${signed(vsVal - otherVal, 2)} vs his ${baseline!.value} avg against other NFL teams, ${span}).`
    : `Averages ${primaryValue} ${primaryLabel} across ${g} meetings vs ${opp} (${span}).`;

  return {
    playerId: p.id, name: p.name, position: p.position, jersey: p.jersey, headshotUrl: p.headshotUrl,
    teamAbbr: 'MIN', opponentAbbr: opp, scope: 'vs_opponent', games: g, seasonSpan: span,
    primary: { label: primaryLabel, value: primaryValue },
    ...(baseline ? { baseline } : {}),
    secondary, blurb, sourceLabel: 'nflverse', updatedAt: opts.updatedAt,
  };
}

// --- NHL (MoneyPuck per-game two-way logs) ---
export interface HockeyRosterPlayer {
  id: string;
  name: string;
  position: string | null;
  jersey: string | null;
  headshotUrl: string | null;
  excluded?: boolean;
  recentActive?: boolean;
}
export interface NhlGameLog {
  playerId: string;
  season: number;
  gameDate?: string;
  opponentAbbr: string;
  gameScore: number;
  onIceXgPct: number;
  onIceXgAgainst: number;
  iXg: number;
  goals: number;
  assists: number;
  shots: number;
  blocks: number;
  hits: number;
  takeaways: number;
  toiSeconds: number;
}
export interface HockeyGameLog {
  playerId: string;
  season: number;
  opponentAbbr: string;
  goals: number;
  assists: number;
  shots: number;
  blocks?: number;
  hits?: number;
  plusMinus: number;
  pim: number;
  toiSeconds: number;
}

function nhlTwoWayScore(l: NhlGameLog, isDef: boolean) {
  if (!isDef) return l.gameScore;
  return l.gameScore + 0.08 * l.blocks + 0.03 * l.hits + 0.25 * (l.onIceXgPct - 0.5);
}

export function rankNhlSpotlight(
  roster: readonly HockeyRosterPlayer[],
  logs: readonly NhlGameLog[],
  opts: SpotlightOpts,
): Spotlight | null {
  const opp = normalizeNhlAbbr(opts.opponentAbbr);
  const minSeason = opts.currentSeason - 4;
  const byPlayer = new Map<string, NhlGameLog[]>();
  for (const l of logs) {
    if (l.season < minSeason || l.season > opts.currentSeason) continue;
    const arr = byPlayer.get(l.playerId) ?? [];
    arr.push({ ...l, opponentAbbr: normalizeNhlAbbr(l.opponentAbbr) });
    byPlayer.set(l.playerId, arr);
  }

  type Entry = {
    p: HockeyRosterPlayer; isDef: boolean; vs: NhlGameLog[];
    vsVal: number; otherVal: number | null; rankScore: number;
  };
  const vsPool: Entry[] = [];

  for (const p of roster) {
    if (p.excluded === true || p.recentActive === false) continue;
    if (p.position === 'G') continue;
    const isDef = isDefensePos(p.position);
    const all = byPlayer.get(p.id) ?? [];
    const curGp = all.filter(l => l.season === opts.currentSeason).length;
    if (curGp < 5) continue;
    const vs = all.filter(l => l.opponentAbbr === opp);
    if (vs.length < 2) continue;
    const others = all.filter(l => l.opponentAbbr !== opp);
    const vsVal = avg(vs.map(l => nhlTwoWayScore(l, isDef)));
    if (vsVal <= 0) continue;
    const otherVal = others.length >= 5 ? avg(others.map(l => nhlTwoWayScore(l, isDef))) : null;
    vsPool.push({
      p, isDef, vs, vsVal, otherVal,
      rankScore: liftRankScore(vsVal, otherVal, vs.length, 1),
    });
  }

  const pick = vsPool.sort((a, b) =>
    b.rankScore - a.rankScore || b.vs.length - a.vs.length || a.p.id.localeCompare(b.p.id))[0];
  if (!pick) return null;

  const { p, isDef, vs, vsVal, otherVal } = pick;
  const g = vs.length;
  const totalToi = vs.reduce((a, l) => a + l.toiSeconds, 0);
  const xgPctAvg = avg(vs.map(l => l.onIceXgPct)) * 100;
  const secondary: Spotlight['secondary'] = [
    { label: 'On-ice xG%', value: `${xgPctAvg.toFixed(1)}%` },
  ];
  if (isDef) {
    const xga60 = per60(vs.reduce((a, l) => a + l.onIceXgAgainst, 0), totalToi);
    if (xga60 !== null) secondary.push({ label: 'xGA / 60', value: xga60.toFixed(2) });
    secondary.push({ label: 'Blk+Hit / g', value: avg(vs.map(l => l.blocks + l.hits)).toFixed(1) });
    if (totalToi > 0) {
      const avgSec = Math.round(totalToi / g);
      secondary.push({ label: 'TOI / g', value: `${Math.floor(avgSec / 60)}:${String(avgSec % 60).padStart(2, '0')}` });
    }
  } else {
    secondary.push({ label: 'iXG / g', value: avg(vs.map(l => l.iXg)).toFixed(2) });
    secondary.push({ label: 'Pts / g', value: avg(vs.map(l => l.goals + l.assists)).toFixed(2) });
  }

  const span = spanLabel(vs.map(l => l.season), 'nhl');
  const baseline = otherVal !== null
    ? { value: otherVal.toFixed(2), delta: fmtDelta(vsVal, otherVal, 2) }
    : undefined;
  const blurb = otherVal !== null
    ? `Averages ${vsVal.toFixed(2)} two-way Game Score in ${g} meetings vs ${opp} (${signed(vsVal - otherVal, 2)} vs his ${otherVal.toFixed(2)} avg against other NHL teams, ${span}).`
    : `Averages ${vsVal.toFixed(2)} two-way Game Score across ${g} meetings vs ${opp} (${span}).`;

  return {
    playerId: p.id, name: p.name, position: p.position, jersey: p.jersey,
    headshotUrl: p.headshotUrl, teamAbbr: 'MIN', opponentAbbr: opp,
    scope: 'vs_opponent', games: g, seasonSpan: span,
    primary: { label: 'Game Score', value: vsVal.toFixed(2) },
    ...(baseline ? { baseline } : {}),
    secondary, blurb, sourceLabel: 'MoneyPuck + NHL', updatedAt: opts.updatedAt,
  };
}

// --- NBA ---
export interface NbaRosterPlayer {
  id: string;
  name: string;
  position: string | null;
  jersey: string | null;
  headshotUrl: string | null;
  excluded?: boolean;
  recentActive?: boolean;
}
export interface NbaSplitLine {
  gp: number;
  min: number;
  fgm: number;
  fga: number;
  ftm: number;
  fta: number;
  oreb: number;
  dreb: number;
  reb: number;
  ast: number;
  blk: number;
  stl: number;
  pf: number;
  tov: number;
  pts: number;
}
export interface NbaPlayerSplits {
  playerId: string;
  seasons: {
    season: number;
    overall: NbaSplitLine | null;
    vsOpponent: NbaSplitLine | null;
  }[];
}

function combineSplits(items: { season: number; line: NbaSplitLine }[]) {
  const gp = items.reduce((a, x) => a + x.line.gp, 0);
  if (gp <= 0) return null;
  const w = (pick: (l: NbaSplitLine) => number) => items.reduce((a, x) => a + pick(x.line) * x.line.gp, 0) / gp;
  return {
    gp,
    seasons: items.map(x => x.season),
    line: {
      gp,
      min: w(l => l.min), fgm: w(l => l.fgm), fga: w(l => l.fga), ftm: w(l => l.ftm), fta: w(l => l.fta),
      oreb: w(l => l.oreb), dreb: w(l => l.dreb), reb: w(l => l.reb), ast: w(l => l.ast),
      blk: w(l => l.blk), stl: w(l => l.stl), pf: w(l => l.pf), tov: w(l => l.tov), pts: w(l => l.pts),
    },
  };
}

function subtractSplits(total: NbaSplitLine, vs: NbaSplitLine): NbaSplitLine | null {
  const gp = total.gp - vs.gp;
  if (gp < 3) return null;
  const d = (pick: (l: NbaSplitLine) => number) => Math.max(0, (pick(total) * total.gp - pick(vs) * vs.gp) / gp);
  return {
    gp,
    min: d(l => l.min), fgm: d(l => l.fgm), fga: d(l => l.fga), ftm: d(l => l.ftm), fta: d(l => l.fta),
    oreb: d(l => l.oreb), dreb: d(l => l.dreb), reb: d(l => l.reb), ast: d(l => l.ast),
    blk: d(l => l.blk), stl: d(l => l.stl), pf: d(l => l.pf), tov: d(l => l.tov), pts: d(l => l.pts),
  };
}

export function rankNbaSpotlight(
  roster: readonly NbaRosterPlayer[],
  splitsByPlayer: ReadonlyMap<string, NbaPlayerSplits>,
  opts: SpotlightOpts,
): Spotlight | null {
  const opp = normalizeEspnAbbr(opts.opponentAbbr);
  const minSeason = opts.currentSeason - 4;

  type Entry = {
    p: NbaRosterPlayer; gp: number; seasons: number[];
    gmSc: number; otherGmSc: number | null; rankScore: number; line: NbaSplitLine;
  };
  const vsPool: Entry[] = [];

  for (const p of roster) {
    if (p.excluded === true || p.recentActive === false) continue;
    const data = splitsByPlayer.get(p.id);
    if (!data) continue;
    const valid = data.seasons.filter(s => s.season >= minSeason && s.season <= opts.currentSeason);
    const cur = valid.find(s => s.season === opts.currentSeason)?.overall ?? null;
    const prev = valid.find(s => s.season === opts.currentSeason - 1)?.overall ?? null;
    const rotation = (cur !== null && cur.min >= 15)
      || (cur !== null && cur.gp >= 3 && prev !== null && prev.min >= 15);
    if (!rotation) continue;

    const vsItems = valid
      .filter((s): s is { season: number; overall: NbaSplitLine | null; vsOpponent: NbaSplitLine } => s.vsOpponent !== null && s.vsOpponent.gp > 0)
      .map(s => ({ season: s.season, line: s.vsOpponent }));
    const combinedVs = combineSplits(vsItems);
    if (!combinedVs || combinedVs.gp < 2) continue;
    const gmSc = hollingerGameScore(combinedVs.line);
    if (gmSc <= 0) continue;

    const overallItems = valid
      .filter((s): s is { season: number; overall: NbaSplitLine; vsOpponent: NbaSplitLine | null } => s.overall !== null && s.overall.gp > 0)
      .map(s => ({ season: s.season, line: s.overall }));
    const combinedAll = combineSplits(overallItems);
    const otherLine = combinedAll ? subtractSplits(combinedAll.line, combinedVs.line) : null;
    const otherGmSc = otherLine ? hollingerGameScore(otherLine) : null;

    vsPool.push({
      p, gp: combinedVs.gp, seasons: combinedVs.seasons,
      gmSc, otherGmSc,
      rankScore: liftRankScore(gmSc, otherGmSc, combinedVs.gp, 10),
      line: combinedVs.line,
    });
  }

  const pick = vsPool.sort((a, b) =>
    b.rankScore - a.rankScore || b.gp - a.gp || a.p.id.localeCompare(b.p.id))[0];
  if (!pick) return null;

  const ts = trueShootingPct(pick.line.pts, pick.line.fga, pick.line.fta);
  const secondary: Spotlight['secondary'] = [];
  if (ts !== null) secondary.push({ label: 'TS%', value: `${ts.toFixed(1)}%` });
  secondary.push({ label: 'PPG', value: pick.line.pts.toFixed(1) });
  secondary.push({ label: 'RPG / APG', value: `${pick.line.reb.toFixed(1)} / ${pick.line.ast.toFixed(1)}` });
  secondary.push({ label: 'STL+BLK / g', value: (pick.line.stl + pick.line.blk).toFixed(1) });

  const span = spanLabel(pick.seasons, 'nba');
  const baseline = pick.otherGmSc !== null
    ? { value: pick.otherGmSc.toFixed(1), delta: fmtDelta(pick.gmSc, pick.otherGmSc, 1) }
    : undefined;
  const blurb = pick.otherGmSc !== null
    ? `Averages ${pick.gmSc.toFixed(1)} Hollinger Game Score in ${pick.gp} meetings vs ${opp} (${signed(pick.gmSc - pick.otherGmSc, 1)} vs his ${pick.otherGmSc.toFixed(1)} avg against other NBA teams, ${span}).`
    : `Averages ${pick.gmSc.toFixed(1)} Hollinger Game Score across ${pick.gp} meetings vs ${opp} (${span}).`;

  return {
    playerId: pick.p.id, name: pick.p.name, position: pick.p.position, jersey: pick.p.jersey,
    headshotUrl: pick.p.headshotUrl, teamAbbr: 'MIN', opponentAbbr: opp,
    scope: 'vs_opponent', games: pick.gp, seasonSpan: span,
    primary: { label: 'Game Score', value: pick.gmSc.toFixed(1) },
    ...(baseline ? { baseline } : {}),
    secondary, blurb, sourceLabel: 'ESPN', updatedAt: opts.updatedAt,
  };
}

// --- PWHL ---
export interface PwhlSeasonTotal {
  playerId: string;
  gamesPlayed: number;
  goals: number;
  assists: number;
  shots: number;
  blocks: number;
  plusMinus: number;
  pim: number;
  toiSeconds: number;
}

export function rankPwhlSpotlight(
  roster: readonly HockeyRosterPlayer[],
  _seasonTotals: ReadonlyMap<string, PwhlSeasonTotal>,
  logs: readonly HockeyGameLog[],
  opts: SpotlightOpts,
): Spotlight | null {
  const opp = opts.opponentAbbr.trim().toUpperCase();
  const minSeason = opts.currentSeason - 4;
  const byPlayer = new Map<string, HockeyGameLog[]>();
  for (const l of logs) {
    if (l.season < minSeason || l.season > opts.currentSeason) continue;
    const arr = byPlayer.get(l.playerId) ?? [];
    arr.push({ ...l, opponentAbbr: l.opponentAbbr.trim().toUpperCase() });
    byPlayer.set(l.playerId, arr);
  }

  type Entry = {
    p: HockeyRosterPlayer; isDef: boolean; vs: HockeyGameLog[];
    vsVal: number; otherVal: number | null; rankScore: number;
  };
  const vsPool: Entry[] = [];

  for (const p of roster) {
    if (p.excluded === true || p.recentActive === false) continue;
    if (p.position === 'G') continue;
    const isDef = isDefensePos(p.position);
    const all = byPlayer.get(p.id) ?? [];
    const vs = all.filter(l => l.opponentAbbr === opp);
    if (vs.length < 2) continue;
    const others = all.filter(l => l.opponentAbbr !== opp);
    const score = (l: HockeyGameLog) => hockeyGameScore({ ...l, isDefense: isDef });
    const vsVal = avg(vs.map(score));
    if (vsVal <= 0) continue;
    const otherVal = others.length >= 3 ? avg(others.map(score)) : null;
    vsPool.push({
      p, isDef, vs, vsVal, otherVal,
      rankScore: liftRankScore(vsVal, otherVal, vs.length, 1),
    });
  }

  const pick = vsPool.sort((a, b) =>
    b.rankScore - a.rankScore || b.vs.length - a.vs.length || a.p.id.localeCompare(b.p.id))[0];
  if (!pick) return null;

  const { p, isDef, vs, vsVal, otherVal } = pick;
  const g = vs.length;
  const pts = vs.reduce((a, l) => a + l.goals + l.assists, 0);
  const shots = vs.reduce((a, l) => a + l.shots, 0);
  const toiSeconds = vs.reduce((a, l) => a + l.toiSeconds, 0);
  const secondary: Spotlight['secondary'] = [];
  if (isDef) {
    secondary.push({ label: 'Blk / g', value: avg(vs.map(l => l.blocks ?? 0)).toFixed(1) });
    const pm = vs.reduce((a, l) => a + l.plusMinus, 0);
    secondary.push({ label: '+/-', value: `${pm > 0 ? '+' : ''}${pm}` });
  } else {
    const p60 = per60(pts, toiSeconds);
    const s60 = per60(shots, toiSeconds);
    if (p60 !== null) secondary.push({ label: 'P / 60', value: p60.toFixed(2) });
    else secondary.push({ label: 'Pts / g', value: (pts / g).toFixed(2) });
    if (s60 !== null) secondary.push({ label: 'SOG / 60', value: s60.toFixed(1) });
  }
  if (toiSeconds > 0) {
    const avgSec = Math.round(toiSeconds / g);
    secondary.push({ label: 'TOI / g', value: `${Math.floor(avgSec / 60)}:${String(avgSec % 60).padStart(2, '0')}` });
  }

  const span = spanLabel(vs.map(l => l.season), 'pwhl');
  const baseline = otherVal !== null
    ? { value: otherVal.toFixed(2), delta: fmtDelta(vsVal, otherVal, 2) }
    : undefined;
  const blurb = otherVal !== null
    ? `Averages ${vsVal.toFixed(2)} two-way Game Score in ${g} meetings vs ${opp} (${signed(vsVal - otherVal, 2)} vs her ${otherVal.toFixed(2)} avg against other PWHL teams, ${span}).`
    : `Averages ${vsVal.toFixed(2)} two-way Game Score across ${g} meetings vs ${opp} (${span}).`;

  return {
    playerId: p.id, name: p.name, position: p.position, jersey: p.jersey,
    headshotUrl: p.headshotUrl, teamAbbr: 'MIN', opponentAbbr: opp,
    scope: 'vs_opponent', games: g, seasonSpan: span,
    primary: { label: 'Game Score', value: vsVal.toFixed(2) },
    ...(baseline ? { baseline } : {}),
    secondary, blurb, sourceLabel: 'PWHL (HockeyTech)', updatedAt: opts.updatedAt,
  };
}

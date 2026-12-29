import { defaultZone } from '../../src/domain/time';
export { compactInsight, formatHeadline } from '../../src/domain/stories';

export function useZone() {
  return useState('zone', () => defaultZone);
}

const logoAliases: Record<string, Record<string, string>> = {
  nhl: { LA: 'LAK', NJ: 'NJD', SJ: 'SJS', TB: 'TBL', UTAH: 'UTA' },
  nba: { GS: 'GSW', NO: 'NOP', NY: 'NYK', SA: 'SAS', UTAH: 'UTA', WSH: 'WAS' },
  nfl: { LAR: 'LA', WSH: 'WAS' },
};

export function teamLogo(league: string, abbr: string) {
  const code = abbr.toUpperCase();
  return `/logos/${league}/${logoAliases[league]?.[code] ?? code}.png`;
}

export function leagueLogo(league: string) {
  return `/logos/leagues/${league}.png`;
}

export function resultOutcome(r: { league: string; home: { name: string }; homeScore: number; awayScore: number; finishType: string | null }) {
  const mnHome = r.home.name.startsWith('Minnesota ');
  const mnScore = mnHome ? r.homeScore : r.awayScore;
  const oppScore = mnHome ? r.awayScore : r.homeScore;
  if (mnScore === oppScore) return 'T';
  if (mnScore > oppScore) return 'W';
  return (r.league === 'nhl' || r.league === 'pwhl') && ['overtime', 'shootout'].includes(r.finishType ?? '') ? 'OTL' : 'L';
}

export function sideOutcome(league: string, teamId: string, r: { away: { id: string }; awayScore: number; homeScore: number; finishType: string | null }): 'W' | 'L' | 'OTL' | 'T' {
  if (r.awayScore === r.homeScore) return 'T';
  if ((r.awayScore > r.homeScore) === (r.away.id === teamId)) return 'W';
  return (league === 'nhl' || league === 'pwhl') && ['overtime', 'shootout'].includes(r.finishType ?? '') ? 'OTL' : 'L';
}

export function outcomeLabel(code: 'W' | 'L' | 'OTL' | 'T') {
  return { W: 'Win', L: 'Loss', OTL: 'Overtime loss', T: 'Tie' }[code];
}

const advancedMetricLabels = new Set([
  'EPA / g', 'CPOE', 'Rush EPA/g', 'WOPR', 'Def Impact', 'Game Score',
  'TS%', 'On-ice xG%', 'xGA / 60', 'iXG / g', 'Blk+Hit / g', 'Blk / g', 'STL+BLK / g', 'P / 60', 'SOG / 60',
]);

export function metricExplanation(label: string, league: string): string | null {
  if (label === 'Game Score') {
    return league === 'nba'
      ? 'Hollinger Game Score — single-number box impact vs this opponent (10 average, 20+ star-level).'
      : 'Two-way Game Score — combines scoring, shot quality, on-ice xG share, blocks, hits, takeaways and penalties.';
  }
  const map: Record<string, string> = {
    'EPA / g': 'Expected Points Added per game vs this opponent — net point value added above an average play.',
    CPOE: 'Completion Percentage Over Expected — passing accuracy adjusted for throw difficulty.',
    'Pass yds/g': 'Passing yards per qualifying game vs this opponent.',
    'Rush EPA/g': 'Expected Points Added per game on rushing plays vs this opponent.',
    'Scrim yds/g': 'Combined rushing and receiving yards per game vs this opponent.',
    WOPR: 'Weighted Opportunity Rating — share of team targets and air yards vs this opponent.',
    'Rec yds/g': 'Receiving yards per qualifying game vs this opponent.',
    'Def Impact': 'Composite defensive playmaking score per game vs this opponent (sacks, INTs, forced fumbles, TFLs, passes defended, QB hits, tackles).',
    'Sacks / g': 'Sacks per game vs this opponent.',
    'Tkl / g': 'Combined solo and assisted tackles per game vs this opponent.',
    'PD+INT / g': 'Passes defended plus interceptions per game vs this opponent.',
    'TS%': 'True Shooting % vs this opponent — scoring efficiency accounting for 2s, 3s and free throws.',
    PPG: 'Points per game vs this opponent.',
    'RPG / APG': 'Rebounds and assists per game vs this opponent.',
    'STL+BLK / g': 'Combined steals and blocks per game vs this opponent.',
    'On-ice xG%': 'Team share of expected goals while this skater was on the ice vs this opponent (>50% is positive).',
    'xGA / 60': 'Expected goals allowed per 60 minutes while on the ice vs this opponent (lower is better defensively).',
    'iXG / g': 'Individual expected goals per game vs this opponent.',
    'Blk+Hit / g': 'Combined blocked shots and hits per game vs this opponent.',
    'Blk / g': 'Blocked shots per game vs this opponent.',
    '+/-': 'Cumulative plus/minus across meetings vs this opponent.',
    'Pts / g': 'Goals plus assists per game vs this opponent.',
    'SOG / g': 'Shots on goal per game vs this opponent.',
    'P / 60': 'Points scored per 60 minutes of ice time vs this opponent.',
    'SOG / 60': 'Shots on goal per 60 minutes of ice time vs this opponent.',
    'TOI / g': 'Average time on ice per game vs this opponent.',
  };
  return map[label] ?? null;
}

export function spotlightGlossary(
  spot: { primary: { label: string }; secondary: { label: string }[] },
  league: string,
): { label: string; text: string }[] {
  const seen = new Set<string>();
  const out: { label: string; text: string }[] = [];
  for (const m of [spot.primary, ...spot.secondary]) {
    if (seen.has(m.label) || !advancedMetricLabels.has(m.label)) continue;
    const text = metricExplanation(m.label, league);
    if (!text) continue;
    seen.add(m.label);
    out.push({ label: m.label, text });
  }
  return out;
}

export function isEuropeanZone(zone: string) {
  return zone.startsWith('Europe/');
}

export function localDay(iso: string, zone: string) {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: zone }).format(new Date(iso));
}

export function addDays(day: string, count: number) {
  const date = new Date(day);
  date.setUTCDate(date.getUTCDate() + count);
  return date.toISOString().slice(0, 10);
}

export function relativeDay(day: string, today: string) {
  if (day === today) return 'Today';
  if (day === addDays(today, 1)) return 'Tomorrow';
  if (day === addDays(today, -1)) return 'Yesterday';
  return '';
}

export function formatGroupDate(day: string, today: string, zone: string) {
  const rel = relativeDay(day, today);
  const formatted = formatDate(day, zone);
  return rel ? `${rel} · ${formatted}` : formatted;
}

export function shortDate(day: string, zone: string) {
  const [y, m, d] = day.split('-').map(Number);
  if (!y || !m || !d) return day;
  if (isEuropeanZone(zone)) return `${d}.${m}.`;
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
    .format(new Date(Date.UTC(y, m - 1, d)));
}

export function localizeDates(text: string, zone: string) {
  if (!isEuropeanZone(zone)) return text;
  return text.replace(/\b(\d{4})-(\d{2})-(\d{2})\b/g,
    (_, year, month, day) => `${Number(day)}.${Number(month)}.${year}`);
}

export function formatDate(value: string, zone: string) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    if (!isEuropeanZone(zone)) return value;
    const [year, month, day] = value.split('-');
    return `${Number(day)}.${Number(month)}.${year}`;
  }
  return new Intl.DateTimeFormat(isEuropeanZone(zone) ? 'de-DE' : 'en-US', isEuropeanZone(zone)
    ? { timeZone: zone, day: 'numeric', month: 'numeric', year: 'numeric' }
    : { timeZone: zone, weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(value));
}

export function stamp(iso: string, zone: string, time = false) {
  if (isEuropeanZone(zone)) {
    return new Intl.DateTimeFormat(time ? 'en-GB' : 'de-DE', time
      ? { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }
      : { timeZone: zone, day: 'numeric', month: 'numeric', year: 'numeric' }).format(new Date(iso));
  }
  return new Intl.DateTimeFormat('en-US', time
    ? { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }
    : { timeZone: zone, weekday: 'short', month: 'short', day: 'numeric' }).format(new Date(iso));
}

export function useScheduleRefresh(start: () => string | null | undefined, refresh: () => void) {
  let timer: ReturnType<typeof setTimeout>;
  function schedule() {
    clearTimeout(timer);
    const time = start();
    const delay = time ? Date.parse(time) - Date.now() : 0;
    if (delay > 0) timer = setTimeout(() => refresh(), Math.min(delay + 100, 2147483647));
  }
  onMounted(() => {
    schedule();
    window.addEventListener('focus', refresh);
  });
  watch(start, schedule);
  onUnmounted(() => {
    clearTimeout(timer);
    window.removeEventListener('focus', refresh);
  });
}

import type { League } from './games';
import { appeared, production, type Candidate } from './players';

export type Club = { id: string; name: string; abbr: string };
export interface Result {
  gameId: string;
  revision: number;
  date: string;
  home: Club;
  away: Club;
  homeScore: number;
  awayScore: number;
  venue: string;
  finishType: string | null;
}
type Event = { gameId: string; date: string; revision: number; scheduled?: boolean };
type Family = 'form' | 'meetings' | 'spacing' | 'player' | 'milestone';

function fact(rule: number, family: Family, headline: string, rows: Event[], teamId = '', playerId = '') {
  const ruleId = String(rule).padStart(2, '0');
  return { ruleId, family, headline, rows, teamId, playerId, factId: `${ruleId}-${playerId || teamId || 'both'}` };
}
export type Story = ReturnType<typeof fact>;

const won = (r: Result, id: string) => r.home.id === id ? r.homeScore > r.awayScore : r.awayScore > r.homeScore;
const days = (from: string, to: string) => Temporal.PlainDate.from(from).until(to).days;

// Inputs are newest first, with form limited to the current season.
export function teamStories(league: League, team: Club, side: 'home' | 'away' | 'neutral',
  form: Result[], meetings: Result[], date: string) {
  const out: Story[] = [];
  const wins = (rows: Result[]) => rows.filter(r => won(r, team.id)).length;
  const five = form.slice(0, 5);
  const add = (n: number, text: string, rows: Result[]) =>
    out.push(fact(n, n === 4 ? 'meetings' : 'form', `${team.name} ${text}`, rows, team.id));
  if (five.length === 5 && wins(five) >= 4) add(1, `won ${wins(five)} of their last five games.`, five);
  const loss = form.findIndex(r => !won(r, team.id));
  const run = loss < 0 ? form.length : loss;
  if (run >= 3) add(2, `have won ${loss < 0 ? 'at least ' : ''}${run} straight games.`, form.slice(0, run + 1));
  else {
    const lost = (r: Result) => r.homeScore !== r.awayScore && !won(r, team.id);
    const stop = form.findIndex(r => !lost(r));
    const skid = stop < 0 ? form.length : stop;
    if (skid >= 3) add(2, `have lost ${stop < 0 ? 'at least ' : ''}${skid} straight games.`, form.slice(0, skid + 1));
  }
  if (side !== 'neutral') {
    const split = form.filter(r => r.venue === 'home' && r[side].id === team.id).slice(0, 5);
    if (split.length === 5 && wins(split) >= 4) add(3, `won ${wins(split)} of their last five ${side} games.`, split);
  }
  const last = meetings.slice(0, 5);
  if (last.length === 5 && wins(last) >= 4) {
    const opponent = last[0]!.home.id === team.id ? last[0]!.away : last[0]!.home;
    add(4, `won ${wins(last)} of five meetings with ${opponent.abbr} since ${last[4]!.date}.`, last);
  }
  if (side === 'away' || side === 'neutral' && meetings[0]?.away.id === team.id) return out;
  const margin = { nhl: 1, nba: 5, nfl: 7, pwhl: 1 }[league];
  const close = last.filter(r => Math.abs(r.homeScore - r.awayScore) <= margin && r.homeScore !== r.awayScore).length;
  if (last.length === 5 && close >= 4) {
    const spread = league === 'nhl' || league === 'pwhl' ? 'one goal apart' : `within ${margin} points`;
    out.push(fact(5, 'meetings', `${close === 4 ? 'Four of their' : 'All of their'} last five meetings ended ${spread}.`, last));
  }
  const four = last.slice(0, 4);
  if (four.length === 4 && wins(four) === 2 && four.every(r => r.homeScore !== r.awayScore)) {
    out.push(fact(6, 'meetings', 'Each team won twice in their last four meetings.', four));
  }
  const prev = last[0];
  if (prev && days(prev.date, date) <= 7 && days(prev.date, date) >= 0) {
    out.push(fact(7, 'meetings', `They met on ${prev.date}: ${prev.away.abbr} ${prev.awayScore}, ${prev.home.abbr} ${prev.homeScore}.`, [prev]));
  }
  if (last.length >= 2 && last.slice(0, 2).every(r => ['overtime', 'shootout'].includes(r.finishType ?? ''))) {
    out.push(fact(11, 'meetings', 'Both of their last two meetings went beyond regulation.', last.slice(0, 2)));
  }
  return out;
}

export function spacingStories(league: League, target: Event, teams: [Club, Club], prior: [Event[], Event[]]) {
  const out: Story[] = [];
  const rest = prior.map((rows, i) => {
    const team = teams[i]!;
    if (!rows[0]) return null;
    const gap = days(rows[0].date, target.date);
    if (gap < 1 || gap > 14) return null;
    if (league !== 'nfl') {
      if (gap === 1) out.push(fact(8, 'spacing', `${team.name} play on consecutive dates: ${rows[0].date} and ${target.date}.`, [rows[0], target], team.id));
      if (rows[1] && days(rows[1].date, target.date) <= 3) {
        out.push(fact(10, 'spacing', `${team.name} are scheduled for a third game in four days.`, [rows[1], rows[0], target], team.id));
      }
    }
    return gap - 1;
  });
  const [a, b] = rest;
  if (a != null && b != null && Math.abs(a - b) >= (league === 'nfl' ? 3 : 2)) {
    out.push(fact(9, 'spacing', `Scheduled off days: ${teams[0].abbr} ${a}, ${teams[1].abbr} ${b}.`,
      [prior[0][0]!, prior[1][0]!, target]));
  }
  return out;
}

export function playerStories(player: Candidate, name: string, teamId: string, opponentId: string,
  season: number, dates: Map<string, Event>, completeSeason: boolean) {
  const { playerId, role } = player;
  const lines = player.lines.filter(appeared);
  const current = lines.filter(l => l.season === season);
  const out: Story[] = [];
  function add(rule: number, text: string, rows: typeof current) {
    const evidence = rows.map(l => ({ ...dates.get(l.gameId)!, line: l }));
    out.push(fact(rule, rule === 20 ? 'milestone' : 'player', `${name} ${text}`, evidence, teamId, playerId));
  }
  const football = role !== 'skater' && role !== 'basketball';
  const values = lines.filter(l => l.season >= season - (football ? 4 : 2) && production(role, l) != null);
  const meetings = values.filter(l => l.opponentId === opponentId).slice(0, 3);
  const others = values.filter(l => l.opponentId !== opponentId);
  const mean = others.reduce((sum, l) => sum + production(role, l)!, 0) / others.length;
  if (others.length >= (football ? 12 : 30) && meetings.length === 3 && meetings.every(l => production(role, l)! > mean)) {
    add(12, `beat the other-opponent average of ${mean.toFixed(2)} in three straight meetings (${meetings.map(l => production(role, l)).join(', ')}).`, [...meetings, ...others]);
  }
  const three = current.slice(0, 3);
  let step = 0;
  let totals: (number | null | undefined)[] = [];
  let unit = 'points';
  if (role === 'skater') {
    const stop = current.findIndex(l => !(production(role, l)! > 0));
    const run = stop < 0 ? current.length : stop;
    if (run >= 4) add(13, `recorded a point in ${stop < 0 || production(role, current[stop]!) == null ? 'at least ' : ''}${run} straight appearances.`, current.slice(0, run + 1));
    const goals = three.reduce((sum, l) => sum + (l.goals ?? NaN), 0);
    if (three.length === 3 && goals >= 3) add(14, `scored ${goals} goals in three games.`, three);
    step = 10;
    totals = current.map(l => production(role, l));
  } else if (role === 'basketball') {
    const min = Math.min(...three.map(l => l.points ?? NaN));
    if (three.length === 3 && min >= 25) add(15, `scored at least ${min} points in each of the last three games.`, three);
    const five = current.slice(0, 5);
    const doubles = five.filter(l => [l.points, l.rebounds, l.assists].filter(v => v != null && v >= 10).length >= 2);
    if (five.length === 5 && doubles.length >= 3) add(16, `reached double figures in two or more of points, rebounds and assists in ${doubles.length} of five games.`, five);
    step = 500;
    totals = current.map(l => l.points);
  } else {
    const qualifying = values.filter(l => l.season === season).slice(0, 3);
    if (qualifying.length === 3) {
      if (role === 'QB' && qualifying.every(l => (l.passingTouchdowns ?? 0) >= 2)) add(17, 'threw two or more touchdowns in three straight games with 15+ attempts.', qualifying);
      if (role !== 'QB') {
        const rushing = role === 'RB';
        const count = qualifying.filter(l => production(role, l)! >= (rushing ? 100 : 80)).length;
        if (count >= 2) add(rushing ? 18 : 19, `had ${rushing ? '100+ rushing' : '80+ receiving'} yards in ${count} of three games with ${rushing ? '5+ carries' : '3+ targets'}.`, qualifying);
      }
    }
    step = 500;
    unit = role === 'QB' ? 'passing yards' : role === 'RB' ? 'rushing yards' : 'receiving yards';
    totals = current.map(l => role === 'QB' ? l.passingYards : role === 'RB' ? l.rushingYards : l.receivingYards);
  }
  const total = totals.reduce<number>((sum, v) => sum + (v ?? NaN), 0);
  const gap = step - total % step;
  if (completeSeason && total > 0 && gap <= (football ? 75 : role === 'skater' ? 2 : 30)) {
    add(20, `has ${total} ${unit} this season, ${gap} short of ${total + gap}.`, current);
  }
  return out;
}

export function selectStories(facts: Story[], highlighted: string[]) {
  const priority = (n: number) => [4,5,6,7,11,12].includes(n) ? 5 : n >= 13 ? 4 : n >= 8 ? 3 : 2;
  const date = (f: Story) => {
    const dates = f.rows.filter(r => !r.scheduled);
    return (dates.length ? dates : f.rows).map(r => r.date).sort().at(-1)!;
  };
  const selected: Story[] = [];
  for (const f of facts.toSorted((a, b) => priority(+b.ruleId) - priority(+a.ruleId) ||
    date(b).localeCompare(date(a)) || a.factId.localeCompare(b.factId))) {
    if (f.headline.length > 160 || highlighted.includes(f.playerId) ||
        selected.some(s => s.family === f.family || (f.playerId && s.playerId === f.playerId)) ||
        (f.teamId && selected.filter(s => s.teamId === f.teamId).length >= 2)) continue;
    selected.push(f);
    if (selected.length === 3) break;
  }
  return selected;
}

function shortSpan(from: string, to: string, european: boolean) {
  const [y1, m1, d1] = from.split('-').map(Number);
  const [y2, m2, d2] = to.split('-').map(Number);
  if (european) return m1 === m2 ? `${d1}.–${d2}.${m2}.` : `${d1}.${m1}.–${d2}.${m2}.`;
  const fmt = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
  const a = fmt.format(new Date(Date.UTC(y1!, m1! - 1, d1!)));
  const b = fmt.format(new Date(Date.UTC(y2!, m2! - 1, d2!)));
  return m1 === m2 ? `${a}–${d2}` : `${a} – ${b}`;
}

export function formatHeadline(headline: string, zone: string) {
  const european = zone.startsWith('Europe/');
  const b2b = headline.match(/^(.+) play on consecutive dates: (\d{4}-\d{2}-\d{2}) and (\d{4}-\d{2}-\d{2})\.$/);
  if (b2b) {
    return { kicker: 'Back-to-back', meta: shortSpan(b2b[2]!, b2b[3]!, european), text: `${b2b[1]} playing back-to-back.` };
  }
  const rest = headline.match(/^Scheduled off days: ([A-Z]+ \d+), ([A-Z]+ \d+)\.$/);
  if (rest) return { kicker: 'Rest', meta: '', text: `Off days: ${rest[1]} · ${rest[2]}` };
  const busy = headline.match(/^(.+) are scheduled for a third game in four days\.$/);
  if (busy) return { kicker: 'Schedule', meta: '', text: `${busy[1]}: 3rd game in 4 days.` };
  const text = european
    ? headline.replace(/\b(\d{4})-(\d{2})-(\d{2})\b/g, (_, y, m, d) => `${Number(d)}.${Number(m)}.${y}`)
    : headline;
  if (/won (?:at least )?\d+ straight games\.$/.test(headline)) return { kicker: 'Win streak', meta: '', text };
  if (/lost (?:at least )?\d+ straight games\.$/.test(headline)) return { kicker: 'Losing streak', meta: '', text };
  if (/last five home games\.$/.test(headline)) return { kicker: 'Home form', meta: '', text };
  if (/last five away games\.$/.test(headline)) return { kicker: 'Road form', meta: '', text };
  if (/last five games\.$/.test(headline)) return { kicker: 'Recent form', meta: '', text };
  if (/meetings|They met on /.test(headline)) return { kicker: 'Head-to-head', meta: '', text };
  if (/short of \d+\.$/.test(headline)) return { kicker: 'Milestone', meta: '', text };
  return { kicker: 'Trend', meta: '', text };
}

function shortClubLabel(name: string, game: { home: { name: string; abbr: string }; away: { name: string; abbr: string } }) {
  const trimmed = name.trim();
  if (trimmed === 'Minnesota Wild' || trimmed === 'Wild') return 'Wild';
  if (trimmed === 'Minnesota Timberwolves' || trimmed === 'Timberwolves') return 'Wolves';
  if (trimmed === 'Minnesota Vikings' || trimmed === 'Vikings') return 'Vikings';
  if (trimmed === 'Minnesota Frost' || trimmed === 'Frost') return 'Frost';
  if (trimmed === game.home.name) return game.home.abbr;
  if (trimmed === game.away.name) return game.away.abbr;
  return trimmed.split(/\s+/).at(-1) || trimmed;
}

export function compactInsight(
  headline: string,
  game: { home: { name: string; abbr: string }; away: { name: string; abbr: string } },
): string | null {
  const text = headline.trim();
  if (!text) return null;
  let m = text.match(/^(.+) have lost (?:at least )?(\d+) straight games\.$/);
  if (m) return `${shortClubLabel(m[1]!, game)} L${m[2]}`;
  m = text.match(/^(.+) have won (?:at least )?(\d+) straight games\.$/);
  if (m) return `${shortClubLabel(m[1]!, game)} W${m[2]}`;
  m = text.match(/^(.+) won (\d+) of their last five games\.$/);
  if (m) return `${shortClubLabel(m[1]!, game)} W${m[2]}/5`;
  m = text.match(/^(.+) won (\d+) of their last five (home|away) games\.$/);
  if (m) return `${shortClubLabel(m[1]!, game)} ${m[3] === 'home' ? 'H' : 'A'} ${m[2]}/5`;
  m = text.match(/^(.+) play on consecutive dates:/);
  if (m) return `${shortClubLabel(m[1]!, game)} B2B`;
  m = text.match(/^(.+) are scheduled for a third game in four days\.$/);
  if (m) return `${shortClubLabel(m[1]!, game)} 3-in-4`;
  m = text.match(/^Scheduled off days: ([A-Z]+) (\d+), ([A-Z]+) (\d+)\.$/);
  if (m) {
    const d1 = Number(m[2]);
    const d2 = Number(m[4]);
    return d1 === d2 ? `Rest ${d1}d` : `${d1 > d2 ? m[1] : m[3]} +${Math.abs(d1 - d2)}d`;
  }
  m = text.match(/^(.+) won (\d+) of five meetings/);
  if (m) return `${shortClubLabel(m[1]!, game)} ${m[2]}/5 H2H`;
  if (/last five meetings ended/.test(text)) return 'Close H2H';
  if (/Each team won twice/.test(text)) return 'H2H 2–2';
  if (/^They met on /.test(text)) return 'Recent H2H';
  if (/went beyond regulation/.test(text)) return 'OT H2H';
  if (/short of \d+\.$/.test(text)) return 'Milestone';
  return 'Trend';
}

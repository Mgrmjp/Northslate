import type { League } from './games';

export interface FinalRow {
  homeId: string;
  awayId: string;
  homeScore: number;
  awayScore: number;
  finishType?: string | null;
}

export interface Standing {
  rank: number;
  teams: number;
  record: string;
}

interface Tally {
  id: string;
  gp: number;
  wins: number;
  regWins: number;
  row: number;
  losses: number;
  otl: number;
  ties: number;
  pts: number;
  gf: number;
  ga: number;
}

export function leagueStandings(league: League, finals: readonly FinalRow[]) {
  const table = new Map<string, Tally>();
  const get = (id: string) => {
    let row = table.get(id);
    if (!row) {
      row = { id, gp: 0, wins: 0, regWins: 0, row: 0, losses: 0, otl: 0, ties: 0, pts: 0, gf: 0, ga: 0 };
      table.set(id, row);
    }
    return row;
  };
  const hockey = league === 'nhl' || league === 'pwhl';
  for (const g of finals) {
    const h = get(g.homeId);
    const a = get(g.awayId);
    h.gp++; a.gp++;
    h.gf += g.homeScore; h.ga += g.awayScore;
    a.gf += g.awayScore; a.ga += g.homeScore;
    if (g.homeScore === g.awayScore) {
      h.ties++; a.ties++;
      continue;
    }
    const [w, l] = g.homeScore > g.awayScore ? [h, a] : [a, h];
    const ot = g.finishType === 'overtime' || g.finishType === 'shootout';
    const so = g.finishType === 'shootout';
    w.wins++;
    if (!ot) w.regWins++;
    if (!so) w.row++;
    if (hockey && ot) l.otl++;
    else l.losses++;
    if (league === 'nhl') {
      w.pts += 2;
      if (ot) l.pts += 1;
    } else if (league === 'pwhl') {
      w.pts += ot ? 2 : 3;
      if (ot) l.pts += 1;
    }
  }
  const ranked = [...table.values()].sort((a, b) => {
    if (hockey) {
      const max = league === 'pwhl' ? 3 : 2;
      return b.pts - a.pts
        || (b.pts / (b.gp * max)) - (a.pts / (a.gp * max))
        || b.regWins - a.regWins
        || b.row - a.row
        || b.wins - a.wins
        || (b.gf - b.ga) - (a.gf - a.ga)
        || b.gf - a.gf
        || a.id.localeCompare(b.id);
    }
    const ap = (a.wins + 0.5 * a.ties) / a.gp;
    const bp = (b.wins + 0.5 * b.ties) / b.gp;
    return bp - ap
      || b.wins - a.wins
      || (b.gf - b.ga) - (a.gf - a.ga)
      || b.gf - a.gf
      || a.id.localeCompare(b.id);
  });
  const out = new Map<string, Standing>();
  ranked.forEach((s, i) => {
    const record = league === 'nhl' ? `${s.wins}-${s.losses}-${s.otl} · ${s.pts} pts`
      : league === 'pwhl' ? `${s.regWins}-${s.wins - s.regWins}-${s.otl}-${s.losses} · ${s.pts} pts`
      : s.ties ? `${s.wins}-${s.losses}-${s.ties}` : `${s.wins}-${s.losses}`;
    out.set(s.id, { rank: i + 1, teams: ranked.length, record });
  });
  return out;
}

import { describe, expect, it } from 'vitest';
import {
  hockeyGameScore, hollingerGameScore, isUnavailableStatus, nflDefensiveImpact,
  normalizeEspnAbbr, normalizeNflAbbr, normalizeNhlAbbr, parseToiSeconds, per60,
  rankNbaSpotlight, rankNflSpotlight, rankNhlSpotlight, rankPwhlSpotlight, trueShootingPct,
  type HockeyGameLog, type NbaPlayerSplits, type NbaSplitLine, type NflStatLine, type NhlGameLog,
} from '../src/domain/spotlight';

const updatedAt = '2026-12-29T12:00:00.000Z';

describe('spotlight math & normalization', () => {
  it('computes Hollinger Game Score and TS%', () => {
    const gmsc = hollingerGameScore({
      pts: 30, fgm: 10, fga: 20, fta: 8, ftm: 7, oreb: 1, dreb: 4, stl: 2, ast: 5, blk: 1, pf: 2, tov: 3,
    });
    expect(gmsc).toBeCloseTo(23.9, 2);
    expect(trueShootingPct(30, 20, 8)).toBeCloseTo(63.7755, 3);
    expect(trueShootingPct(0, 0, 0)).toBeNull();
  });

  it('computes two-way hockey Game Score, per60, TOI parsing and abbreviations', () => {
    // 0.75 + 0.70 + 0.30 + 0.30 + 0.08 + 0.20 - 0.15 + 0.02*(20-16) = 2.26
    expect(hockeyGameScore({
      goals: 1, assists: 1, shots: 4, blocks: 2, hits: 2, plusMinus: 1, pim: 2, toiSeconds: 1200, isDefense: true,
    })).toBeCloseTo(2.26, 3);
    expect(per60(2, 1200)).toBeCloseTo(6, 3);
    expect(per60(2, 0)).toBeNull();
    expect(parseToiSeconds('20:32')).toBe(1232);
    expect(parseToiSeconds('')).toBe(0);
    expect(normalizeEspnAbbr('vs GS')).toBe('GSW');
    expect(normalizeEspnAbbr('WSH')).toBe('WAS');
    expect(normalizeNhlAbbr('L.A')).toBe('LAK');
    expect(normalizeNhlAbbr('ARI')).toBe('UTA');
    expect(normalizeNflAbbr('OAK')).toBe('LV');
  });

  it('computes NFL defensive impact and classifies unavailable statuses', () => {
    const line: NflStatLine = {
      playerId: 'd1', season: 2026, opponentAbbr: 'NYJ',
      attempts: 0, passingYards: 0, passingEpa: null, passingCpoe: null,
      carries: 0, rushingYards: 0, rushingEpa: null,
      targets: 0, receivingYards: 0, receivingEpa: null, wopr: null,
      defSacks: 2, defQbHits: 2, defTacklesSolo: 4, defTacklesAst: 2, defTfl: 1, defFf: 1,
    };
    // 4 + 1.5 + 2 + 0.5 + 1.2 + 2.5 = 11.7
    expect(nflDefensiveImpact(line)).toBeCloseTo(11.7, 2);
    for (const s of ['Out', 'Injured Reserve', 'Day-To-Day', 'Questionable', 'Doubtful', 'Suspended']) {
      expect(isUnavailableStatus(s)).toBe(true);
    }
    for (const s of ['Active', 'Probable', 'Signed', 'None', '', null, undefined]) {
      expect(isUnavailableStatus(s)).toBe(false);
    }
  });
});

describe('rankNflSpotlight', () => {
  const makeLine = (overrides: Partial<NflStatLine>): NflStatLine => ({
    playerId: 'wr1', season: 2026, opponentAbbr: 'NYJ',
    attempts: 0, passingYards: 0, passingEpa: null, passingCpoe: null,
    carries: 0, rushingYards: 0, rushingEpa: null,
    targets: 8, receivingYards: 95, receivingEpa: 4.2, wopr: 0.68,
    ...overrides,
  });

  it('prefers opponent lift and supports NFL defensive players', () => {
    const roster = [
      { id: 'wr1', name: 'Flat WR', position: 'WR', jersey: '18', headshotUrl: null },
      { id: 'de1', name: 'Edge Rusher', position: 'DE', jersey: '99', headshotUrl: 'https://example.com/de.png' },
    ];
    const res = rankNflSpotlight(roster, [
      // WR is flat vs NYJ (2.0) vs others (2.0)
      makeLine({ playerId: 'wr1', opponentAbbr: 'NYJ', receivingEpa: 2 }),
      makeLine({ playerId: 'wr1', season: 2025, opponentAbbr: 'NYJ', receivingEpa: 2 }),
      makeLine({ playerId: 'wr1', opponentAbbr: 'GB', receivingEpa: 2 }),
      makeLine({ playerId: 'wr1', opponentAbbr: 'DET', receivingEpa: 2 }),
      // DE explodes vs NYJ (10.0) vs others (3.0)
      makeLine({ playerId: 'de1', targets: 0, receivingEpa: null, defSacks: 2, defQbHits: 2, defTacklesSolo: 4, defFf: 1 }),
      makeLine({ playerId: 'de1', season: 2025, targets: 0, receivingEpa: null, defSacks: 1.5, defTacklesSolo: 6, defTfl: 2 }),
      makeLine({ playerId: 'de1', opponentAbbr: 'GB', targets: 0, receivingEpa: null, defTacklesSolo: 4, defTacklesAst: 4 }),
      makeLine({ playerId: 'de1', opponentAbbr: 'DET', targets: 0, receivingEpa: null, defTacklesSolo: 4, defTacklesAst: 4 }),
    ], { opponentAbbr: 'NYJ', currentSeason: 2026, updatedAt });
    expect(res?.name).toBe('Edge Rusher');
    expect(res?.primary.label).toBe('Def Impact');
    expect(res?.baseline?.delta).toContain('vs avg');
    expect(res?.secondary.some(s => s.label === 'Sacks / g')).toBe(true);
    expect(res?.secondary.some(s => s.label === 'Tkl / g')).toBe(true);
  });

  it('returns null when <2 qualifying meetings exist and skips injured/inactive players', () => {
    const roster = [
      { id: 'wr1', name: 'Injured WR', position: 'WR', jersey: '18', headshotUrl: null, excluded: true },
      { id: 'rb1', name: 'Inactive RB', position: 'RB', jersey: '33', headshotUrl: null, recentActive: false },
    ];
    const res = rankNflSpotlight(roster, [
      makeLine({ opponentAbbr: 'NYJ', targets: 8 }),
      makeLine({ season: 2025, opponentAbbr: 'NYJ', targets: 8 }),
    ], { opponentAbbr: 'NYJ', currentSeason: 2026, updatedAt });
    expect(res).toBeNull();
  });
});

describe('rankNhlSpotlight', () => {
  const mkLog = (overrides: Partial<NhlGameLog>): NhlGameLog => ({
    playerId: 'f1', season: 2026, opponentAbbr: 'PIT',
    gameScore: 1.0, onIceXgPct: 0.5, onIceXgAgainst: 1.0, iXg: 0.3,
    goals: 0, assists: 1, shots: 3, blocks: 0, hits: 1, takeaways: 1, toiSeconds: 1200,
    ...overrides,
  });

  it('lets a dominant two-way defenseman beat a flat forward and shows defensive stats', () => {
    const roster = [
      { id: 'f1', name: 'Flat Forward', position: 'L', jersey: '97', headshotUrl: null },
      { id: 'd1', name: 'Shutdown Defender', position: 'D', jersey: '25', headshotUrl: 'https://example.com/d.png' },
    ];
    const logs: NhlGameLog[] = [
      // Give both >= 5 current-season games
      ...Array.from({ length: 5 }, (_, i) => mkLog({ playerId: 'f1', opponentAbbr: `T${i}`, gameScore: 1.0 })),
      mkLog({ playerId: 'f1', season: 2025, opponentAbbr: 'PIT', gameScore: 1.0 }),
      mkLog({ playerId: 'f1', season: 2026, opponentAbbr: 'PIT', gameScore: 1.0 }),
      ...Array.from({ length: 5 }, (_, i) => mkLog({ playerId: 'd1', opponentAbbr: `T${i}`, gameScore: 0.6, blocks: 1, onIceXgPct: 0.5 })),
      mkLog({ playerId: 'd1', season: 2022, opponentAbbr: 'PIT', gameScore: 1.3, blocks: 4, hits: 3, onIceXgPct: 0.68, onIceXgAgainst: 0.4, toiSeconds: 1440 }),
      mkLog({ playerId: 'd1', season: 2025, opponentAbbr: 'PIT', gameScore: 1.2, blocks: 3, hits: 2, onIceXgPct: 0.65, onIceXgAgainst: 0.5, toiSeconds: 1380 }),
    ];
    const res = rankNhlSpotlight(roster, logs, { opponentAbbr: 'PIT', currentSeason: 2026, updatedAt });
    expect(res?.name).toBe('Shutdown Defender');
    expect(res?.sourceLabel).toBe('MoneyPuck + NHL');
    expect(res?.baseline?.delta).toContain('+');
    expect(res?.secondary.map(s => s.label)).toEqual(['On-ice xG%', 'xGA / 60', 'Blk+Hit / g', 'TOI / g']);
  });

  it('returns null without >=2 H2H meetings and excludes injured/inactive skaters', () => {
    const roster = [
      { id: 'f1', name: 'Injured Star', position: 'C', jersey: '14', headshotUrl: null, excluded: true },
    ];
    const logs = Array.from({ length: 6 }, () => mkLog({ playerId: 'f1', opponentAbbr: 'PIT' }));
    expect(rankNhlSpotlight(roster, logs, { opponentAbbr: 'PIT', currentSeason: 2026, updatedAt })).toBeNull();
    expect(rankNhlSpotlight([{ id: 'f2', name: 'Healthy', position: 'C', jersey: '9', headshotUrl: null }], [], {
      opponentAbbr: 'PIT', currentSeason: 2026, updatedAt,
    })).toBeNull();
  });
});

describe('rankNbaSpotlight', () => {
  const split = (gp: number, pts: number, min = 34, stl = 1, blk = 1): NbaSplitLine => ({
    gp, min, fgm: 10, fga: 20, ftm: 5, fta: 6, oreb: 1, dreb: 4, reb: 5, ast: 5, blk, stl, pf: 2, tov: 3, pts,
  });
  const roster = [
    { id: '10', name: 'Anthony Edwards', position: 'G', jersey: '5', headshotUrl: null, excluded: true },
    { id: '12', name: 'Two-Way Guard', position: 'G', jersey: '1', headshotUrl: 'https://example.com/g.png' },
  ];

  it('subtracts vs-opponent from overall for baseline and includes STL+BLK / g', () => {
    const map = new Map<string, NbaPlayerSplits>([
      ['10', { playerId: '10', seasons: [{ season: 2026, overall: split(20, 32, 35), vsOpponent: split(3, 35) }] }],
      ['12', { playerId: '12', seasons: [
        { season: 2026, overall: split(20, 18, 32, 1, 0.5), vsOpponent: split(2, 26, 34, 2, 1) },
        { season: 2022, overall: split(60, 17, 31, 1, 0.5), vsOpponent: split(2, 24, 34, 2, 1) },
      ] }],
    ]);
    const res = rankNbaSpotlight(roster, map, { opponentAbbr: 'DEN', currentSeason: 2026, updatedAt });
    expect(res?.name).toBe('Two-Way Guard');
    expect(res?.games).toBe(4);
    expect(res?.baseline?.delta).toContain('+');
    expect(res?.secondary.some(s => s.label === 'STL+BLK / g' && s.value === '3.0')).toBe(true);
  });

  it('returns null when <2 meetings exist vs opponent', () => {
    const map = new Map<string, NbaPlayerSplits>([
      ['12', { playerId: '12', seasons: [{ season: 2026, overall: split(20, 18, 32), vsOpponent: null }] }],
    ]);
    expect(rankNbaSpotlight([roster[1]!], map, { opponentAbbr: 'DEN', currentSeason: 2026, updatedAt })).toBeNull();
  });
});

describe('rankPwhlSpotlight', () => {
  it('credits defensemen with blocks, +/-, TOI / g and baseline lift, and returns null with <2 meetings', () => {
    const roster = [
      { id: 'd1', name: 'Lee Stecklein', position: 'LD', jersey: '2', headshotUrl: 'https://example.com/ls.jpg' },
    ];
    const logs: HockeyGameLog[] = [
      { playerId: 'd1', season: 2025, opponentAbbr: 'TOR', goals: 0, assists: 1, shots: 2, blocks: 4, hits: 2, plusMinus: 2, pim: 0, toiSeconds: 1500 },
      { playerId: 'd1', season: 2026, opponentAbbr: 'TOR', goals: 0, assists: 0, shots: 2, blocks: 5, hits: 1, plusMinus: 1, pim: 0, toiSeconds: 1440 },
      { playerId: 'd1', season: 2026, opponentAbbr: 'BOS', goals: 0, assists: 0, shots: 1, blocks: 1, hits: 0, plusMinus: 0, pim: 2, toiSeconds: 1200 },
      { playerId: 'd1', season: 2026, opponentAbbr: 'MTL', goals: 0, assists: 0, shots: 1, blocks: 1, hits: 0, plusMinus: 0, pim: 0, toiSeconds: 1200 },
      { playerId: 'd1', season: 2026, opponentAbbr: 'OTT', goals: 0, assists: 0, shots: 1, blocks: 2, hits: 0, plusMinus: 0, pim: 0, toiSeconds: 1200 },
    ];
    const res = rankPwhlSpotlight(roster, new Map(), logs, { opponentAbbr: 'TOR', currentSeason: 2026, updatedAt });
    expect(res?.name).toBe('Lee Stecklein');
    expect(res?.baseline?.delta).toContain('+');
    expect(res?.secondary.map(s => s.label)).toEqual(['Blk / g', '+/-', 'TOI / g']);
    expect(rankPwhlSpotlight(roster, new Map(), logs, { opponentAbbr: 'HAM', currentSeason: 2026, updatedAt })).toBeNull();
  });
});

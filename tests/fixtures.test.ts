import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { forecast, type Game, type Version } from '../src/domain/forecast';
import { playerToWatch } from '../src/domain/players';
import { resolveCandidates } from '../src/domain/roster';
import { nhlBundle, writeFixtures } from '../src/providers/fixtures';

// These synthetic records contain no quoted fields.
function records(csv: string) {
  const [header, ...rows] = csv.trimEnd().split('\n');
  const fields = header!.split(',');
  return rows.map(row => Object.fromEntries(row.split(',').map((value, i) => [fields[i]!, value])));
}

it('replays the fictional matchup and reconstructs both player samples from the CSVs', () => {
  const files = nhlBundle();
  const manifest = JSON.parse(files['manifest.json']);
  const cutoff = Date.parse(manifest.observedAt);
  const games = records(files['games.csv']);
  const target = games.find(g => g.status === 'scheduled')!;
  const history = games.filter(g => g.status === 'final').map(g => ({
    id: g.id!, homeId: g.home_id!, awayId: g.away_id!, league: 'nhl', phase: g.phase!,
    status: 'final', season: Number(g.season), venue: 'home', startsAt: Date.parse(g.starts_at!),
    revision: Number(g.revision), observedAt: Date.parse(g.observed_at!), finalAt: Date.parse(g.final_at!),
    homeScore: Number(g.home_score), awayScore: Number(g.away_score),
  } satisfies Version));
  const meetings = history.filter(g => [g.homeId, g.awayId].sort().join() === '001,002');
  expect(meetings).toHaveLength(5);
  expect(meetings.filter(g => Math.abs(g.homeScore - g.awayScore) === 1)).toHaveLength(4);
  const matchup: Game = {
    id: target.id!, homeId: target.home_id!, awayId: target.away_id!, league: 'nhl',
    season: Number(target.season), venue: 'home', phase: target.phase!, startsAt: Date.parse(target.starts_at!),
  };
  const result = forecast(matchup, history, cutoff, new Map(Object.entries<number>(manifest.initialRatings)));
  if ('reason' in result) throw Error(result.reason);
  expect(result.homeRating).toBeCloseTo(1530, 8);
  expect(result.awayRating).toBeCloseTo(1490, 8);
  expect(result.home).toBeCloseTo(0.5993968, 7);

  const north = records(files['players.csv']).find(p => p.name === 'Alex North')!;
  const lines = records(files['player_games.csv']).map(row => {
    const game = history.find(g => g.id === row.game_id)!;
    expect([row.team_id, row.opponent_id].sort()).toEqual([game.homeId, game.awayId].sort());
    return {
      gameId: game.id, teamId: row.team_id!, opponentId: row.opponent_id!, playerId: row.player_id!,
      position: row.position!, revision: Number(row.revision), observedAt: Date.parse(row.observed_at!),
      played: row.played === 'true', goals: Number(row.goals), assists: Number(row.assists),
    };
  });
  const roster = records(files['roster.csv']).map(row => ({
    playerId: row.player_id!, teamId: row.team_id!, status: row.status!, role: row.role!,
    observedAt: Date.parse(row.observed_at!), effectiveFrom: Date.parse(row.effective_from!), effectiveTo: null,
  }));
  const { home, away } = resolveCandidates(matchup, history, roster, lines, cutoff);
  expect(home[0]?.lines).toHaveLength(65);
  expect(away[0]?.lines).toHaveLength(33);
  const highlight = playerToWatch(home, {
    league: 'nhl', season: 2026, opponentId: target.away_id!, cutoff, completeFrom: Date.parse(manifest.from),
  });
  expect(highlight.player).toMatchObject({
    playerId: north.id, rosterBasis: 'active', opponentCount: 5, opponentMean: 1.6, otherCount: 60, otherMean: 0.9,
  });
});

it('generates identical hashed files on rerun and protects local corrections', () => {
  const dir = mkdtempSync(join(tmpdir(), 'northslate-'));
  try {
    const output = join(dir, 'demo');
    writeFixtures(output, true);
    expect(existsSync(output)).toBe(false);
    writeFixtures(output, false);
    writeFixtures(output, false);
    const manifest = JSON.parse(readFileSync(join(output, 'manifest.json'), 'utf8'));
    for (const [file, hash] of Object.entries<{ sha256: string }>(manifest.files)) {
      expect(createHash('sha256').update(readFileSync(join(output, file))).digest('hex')).toBe(hash.sha256);
    }
    writeFileSync(join(output, 'games.csv'), 'corrected');
    expect(() => writeFixtures(output, false)).toThrow('different data');
    expect(readFileSync(join(output, 'games.csv'), 'utf8')).toBe('corrected');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

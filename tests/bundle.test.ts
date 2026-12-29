import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { readBundle } from '../src/providers/bundle';
import { nhlBundle } from '../src/providers/fixtures';
import { privateBundle } from '../src/providers/live';
import { normalizeNhl } from '../src/providers/onice';

let dir: string;
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function bundle() {
  dir = mkdtempSync(join(tmpdir(), 'northslate-import-'));
  const files = nhlBundle();
  const manifest = JSON.parse(files['manifest.json']);
  function save() {
    for (const [name, data] of Object.entries(files)) {
      if (name === 'manifest.json') continue;
      manifest.files[name].sha256 = createHash('sha256').update(data).digest('hex');
      writeFileSync(join(dir, name), data);
    }
    writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest));
  }
  return { files, manifest, save };
}

it('preserves leading zeros, quoted commas, zero production and unknown scores', () => {
  const { files, save } = bundle();
  files['players.csv'] = files['players.csv'].replace('Alex North', '"North, Alex"');
  save();
  const data = readBundle(dir, 'fixture');
  expect(data.players[0]).toMatchObject({ id: '010', name: 'North, Alex' });
  expect(data.lines.some(l => 'goals' in l && l.goals === 0 && l.assists === 0)).toBe(true);
  expect(data.games.at(-1)).toMatchObject({ home_score: null, away_score: null });
  expect(data.manifest.observedAt.toISOString()).toBe('2026-12-26T14:00:00.000Z');
});

it('rejects unauthorized sources, incomplete manifests and modified files', () => {
  const { manifest, save } = bundle();
  save();
  expect(() => readBundle(dir, 'public')).toThrow('offline');
  writeFileSync(join(dir, 'teams.csv'), 'changed');
  expect(() => readBundle(dir, 'fixture')).toThrow('teams.csv: checksum mismatch');
  manifest.complete = false;
  save();
  expect(() => readBundle(dir, 'fixture')).toThrow('manifest.json:1:complete');
  manifest.complete = true;
  manifest.source = 'other';
  save();
  expect(() => readBundle(dir, 'fixture')).toThrow('denied');
});

it('allows a header-only roster without disabling box score checks', () => {
  const { files, save } = bundle();
  files['roster.csv'] = files['roster.csv'].split('\n')[0] + '\n';
  save();
  expect(readBundle(dir, 'fixture').rosters).toEqual([]);
  files['player_games.csv'] = files['player_games.csv'].replace(/^min-1,.*\n/m, '');
  save();
  expect(() => readBundle(dir, 'fixture')).toThrow('missing team box score');
});

it('rejects ambiguous identities, unresolved references and missing coverage', () => {
  const { files, save } = bundle();
  const original = files['player_games.csv'];
  const first = original.split('\n')[1]!;
  for (const [replacement, message] of [
    [first.replace('010', '999'), 'player_games.csv:2:player_id'],
    [first.replace('003', '002'), 'player_games.csv:2:opponent_id'],
    [`${first}\n${first}`, 'player_games.csv:3:player_id'],
  ] as const) {
    files['player_games.csv'] = original.replace(first, replacement);
    save();
    expect(() => readBundle(dir, 'fixture')).toThrow(message);
  }
  files['player_games.csv'] = original.replace(`${first}\n`, '');
  save();
  expect(() => readBundle(dir, 'fixture')).toThrow('missing team box score');
  files['player_games.csv'] = original;
  files['teams.csv'] = files['teams.csv'].replace('002,Dallas', '001,Dallas');
  save();
  expect(() => readBundle(dir, 'fixture')).toThrow('teams.csv:3:id');
});

it('accepts a private schedule/result bundle with unavailable player files', () => {
  const now = new Date('2026-12-28T18:00:00Z');
  const rows = normalizeNhl([], [{
    game_id: 1, season: 20262027, game_type: 2, game_date: '2026-12-28',
    start_time_utc: '2026-12-28T19:00:00+00:00', state: 'FUT',
    away_team_id: 54, away: 'VGK', away_name: 'Vegas Golden Knights', away_score: null,
    home_team_id: 30, home: 'MIN', home_name: 'Minnesota Wild', home_score: null, venue: null,
  }], [2026], now);
  const files = privateBundle('nhl', 'onice', rows, now);
  dir = mkdtempSync(join(tmpdir(), 'northslate-live-'));
  for (const [name, data] of Object.entries(files)) writeFileSync(join(dir, name), data);
  const data = readBundle(dir, 'private');
  expect(data.players).toEqual([]);
  expect(data.lines).toEqual([]);
  expect(data.games).toHaveLength(1);
  expect(() => readBundle(dir, 'fixture')).toThrow('does not match import mode');
});

it('rejects tied NHL finals, missing offsets and facts after the observation cutoff', () => {
  const { files, save } = bundle();
  const original = files['games.csv'];
  for (const [before, after, column] of [
    [',4,3\n', ',3,3\n', 'away_score'],
    ['01:00:00Z', '01:00:00', 'starts_at'],
    ['2026-01-03T04:00:00Z,4,3', '2027-01-03T04:00:00Z,4,3', 'observed_at'],
  ] as const) {
    files['games.csv'] = original.replace(before, after);
    save();
    expect(() => readBundle(dir, 'fixture')).toThrow(`games.csv:2:${column}`);
  }
});

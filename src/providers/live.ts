import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { League } from '../domain/games';
import { WorkerError } from '../worker-error';
import { csv } from './csv';
import type { LiveBundleRows } from './onice';

const lineHeaders = {
  nhl: 'game_id,player_id,team_id,opponent_id,position,played,seconds,revision,observed_at,goals,assists\n',
  pwhl: 'game_id,player_id,team_id,opponent_id,position,played,seconds,revision,observed_at,goals,assists\n',
  nba: 'game_id,player_id,team_id,opponent_id,position,played,seconds,revision,observed_at,points,rebounds,assists\n',
  nfl: 'game_id,player_id,team_id,opponent_id,position,played,seconds,revision,observed_at,attempts,passing_yards,passing_touchdowns,carries,rushing_yards,targets,receiving_yards\n',
};
const emptyHeaders = {
  players: 'id,name,position\n',
  roster: 'player_id,team_id,role,status,effective_from,effective_to,observed_at,source\n',
};

export function privateBundle(league: League, source: string, rows: LiveBundleRows, observedAt: Date) {
  if (!rows.games.length) throw new WorkerError('No games to import');
  const dates = rows.games.map(g => g.league_date).sort();
  const files: Record<string, string> = {
    'teams.csv': csv(rows.teams),
    'players.csv': rows.players?.length ? csv(rows.players) : emptyHeaders.players,
    'games.csv': csv(rows.games),
    'roster.csv': rows.rosters?.length ? csv(rows.rosters) : emptyHeaders.roster,
    'player_games.csv': rows.lines?.length ? csv(rows.lines) : lineHeaders[league],
  };
  const manifest = {
    league, source, mode: 'private', observedAt: observedAt.toISOString(),
    from: dates[0]!, to: dates.at(-1)!, complete: true, initialRatings: rows.initialRatings ?? {},
    files: Object.fromEntries(Object.entries(files).map(([name, data]) =>
      [name, { sha256: createHash('sha256').update(data).digest('hex') }])),
  };
  return { ...files, 'manifest.json': JSON.stringify(manifest, null, 2) + '\n' };
}

export function writePrivateBundle(output: string, files: Record<string, string>) {
  mkdirSync(output, { recursive: true });
  for (const [name, data] of Object.entries(files)) writeFileSync(join(output, name), data);
  return { files: Object.keys(files).length };
}

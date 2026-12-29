import { z } from 'zod';
import type { League } from '../domain/games';
import { WorkerError } from '../worker-error';

export const modeSchema = z.enum(['fixture', 'private', 'public']);
export type Mode = z.infer<typeof modeSchema>;
export type Capability = 'probe' | 'automation' | 'retention' | 'modelling' | 'display';

interface Grant {
  mode: Mode;
  league: League;
  provider: string;
  capabilities: readonly Capability[];
  credit: string;
}

export const leagues = ['nhl', 'nba', 'nfl', 'pwhl'] as const;

const grants: readonly Grant[] = leagues.map<Grant>(league => ({
  mode: 'fixture',
  league,
  provider: 'synthetic',
  capabilities: ['automation', 'retention', 'modelling', 'display'],
  credit: 'Synthetic example',
})).concat({
  mode: 'private', league: 'nfl', provider: 'nflverse',
  capabilities: ['probe', 'automation', 'retention', 'modelling', 'display'],
  credit: 'nflverse contributors and Lee Sharpe · CC BY 4.0 · https://github.com/nflverse/nflverse-data',
}, {
  mode: 'private', league: 'nfl', provider: 'balldontlie', capabilities: ['probe'],
  credit: 'BALLDONTLIE · https://nfl.balldontlie.io/',
}, {
  mode: 'private', league: 'nhl', provider: 'onice',
  capabilities: ['probe', 'automation', 'retention', 'modelling', 'display'],
  credit: 'Data: onice.dev (unofficial NHL data) · https://onice.dev/ · non-commercial use with adjacent link',
}, {
  mode: 'private', league: 'nba', provider: 'balldontlie',
  capabilities: ['probe', 'automation', 'retention', 'modelling', 'display'],
  credit: 'BALLDONTLIE · https://www.balldontlie.io/',
}, {
  mode: 'public', league: 'nhl', provider: 'onice', capabilities: ['display'],
  credit: 'Data: onice.dev (unofficial NHL data) · https://onice.dev/ · non-commercial use with adjacent link',
}, {
  mode: 'public', league: 'nba', provider: 'balldontlie', capabilities: ['display'],
  credit: 'BALLDONTLIE · https://www.balldontlie.io/',
}, {
  mode: 'public', league: 'nfl', provider: 'nflverse', capabilities: ['display'],
  credit: 'nflverse contributors and Lee Sharpe · CC BY 4.0 · https://github.com/nflverse/nflverse-data',
}, {
  mode: 'private', league: 'pwhl', provider: 'pwhl',
  capabilities: ['probe', 'automation', 'retention', 'modelling', 'display'],
  credit: "Official statistics provided by Professional Women's Hockey League · https://www.thepwhl.com/ · Powered by HockeyTech.com",
}, {
  mode: 'public', league: 'pwhl', provider: 'pwhl', capabilities: ['display'],
  credit: "Official statistics provided by Professional Women's Hockey League · https://www.thepwhl.com/ · Powered by HockeyTech.com",
});

export function requirePermission(mode: Mode, league: League, provider: string, capability: Capability) {
  const grant = grants.find(g => g.mode === mode && g.league === league && g.provider === provider);
  if (!grant?.capabilities.includes(capability)) throw new WorkerError('Provider capability denied');
  return grant;
}

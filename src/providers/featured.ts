import type { League } from '../domain/games';
import { fixtureTeamIds } from './fixtures';

// Verified provider team IDs for the launch teams. Never use an abbreviation as a key.
const providerTeamIds: Record<string, Partial<Record<League, Record<string, string>>>> = {
  synthetic: {
    nhl: { wild: fixtureTeamIds.wild },
    nba: { timberwolves: fixtureTeamIds.timberwolves },
    nfl: { vikings: fixtureTeamIds.vikings },
    pwhl: { frost: fixtureTeamIds.frost },
  },
  onice: { nhl: { wild: '30' } },
  balldontlie: { nba: { timberwolves: '18' } },
  nflverse: { nfl: { vikings: 'MIN' } },
  pwhl: { pwhl: { frost: '2' } },
};

export function featuredExternalId(provider: string, league: League, slug: string) {
  return providerTeamIds[provider]?.[league]?.[slug];
}

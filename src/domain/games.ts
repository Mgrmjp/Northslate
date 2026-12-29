export type League = 'nhl' | 'nba' | 'nfl' | 'pwhl';

export const launchTeams = [
  { league: 'nhl', slug: 'wild', name: 'Minnesota Wild' },
  { league: 'nba', slug: 'timberwolves', name: 'Minnesota Timberwolves' },
  { league: 'nfl', slug: 'vikings', name: 'Minnesota Vikings' },
  { league: 'pwhl', slug: 'frost', name: 'Minnesota Frost' },
] as const;

export interface Matchup {
  league: League;
  homeId: string;
  awayId: string;
  phase: string;
}

export interface FeaturedTeam {
  league: League;
  teamId: string;
  enabled: boolean;
}

export function isFeatured(game: Matchup, teams: readonly FeaturedTeam[]) {
  return game.phase === 'regular' && teams.some(team =>
    team.enabled && team.league === game.league &&
    (team.teamId === game.homeId || team.teamId === game.awayId));
}

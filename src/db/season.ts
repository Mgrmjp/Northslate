import { and, desc, eq, isNull } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { League } from '../domain/games';
import type { Version } from '../domain/forecast';
import { manifestSchema } from '../providers/bundle';
import { WorkerError } from '../worker-error';
import * as t from './schema';

export async function loadSeason(db: NodePgDatabase, league: League, mode: 'fixture' | 'private' = 'fixture') {
  const [batch] = await db.select().from(t.imports).where(and(eq(t.imports.league, league),
    eq(t.imports.mode, mode), eq(t.imports.status, 'complete')))
    .orderBy(desc(t.imports.finishedAt)).limit(1);
  if (!batch) throw new WorkerError(`No complete ${league} ${mode} import`);
  const manifest = manifestSchema.parse(batch.manifest);
  const provider = manifest.source;
  const clubs = new Map((await db.select().from(t.teams).where(eq(t.teams.league, league)))
    .map(({ id, name, abbr }) => [id, { id, name, abbr }]));
  const names = new Map((await db.select().from(t.players).where(eq(t.players.league, league)))
    .map(p => [p.id, p.name]));
  const featured = await db.select().from(t.featuredTeams).where(eq(t.featuredTeams.league, league));
  const mappings = await db.select().from(t.sourceIds).where(and(eq(t.sourceIds.provider, provider),
    eq(t.sourceIds.league, league), eq(t.sourceIds.kind, 'team'), isNull(t.sourceIds.validTo)));
  const ratings = new Map<string, number>();
  for (const { externalId, teamId } of mappings) {
    const seed = manifest.initialRatings[externalId];
    if (teamId && seed !== undefined) ratings.set(teamId, seed);
  }
  const rows = await db.select().from(t.games).innerJoin(t.gameVersions, eq(t.games.id, t.gameVersions.gameId))
    .where(eq(t.games.league, league)).orderBy(t.gameVersions.revision, t.games.id);
  const history = rows.map(({ games: g, game_versions: v }) => {
    const game = {
      id: g.id, league, homeId: g.homeId, awayId: g.awayId, season: g.season, phase: g.phase,
      venue: v.venue, startsAt: v.startsAt?.getTime() ?? null, date: v.leagueDate,
      observedAt: +v.observedAt, revision: v.revision, scheduleRevision: v.scheduleRevision,
      finishType: v.finishType, status: v.status === 'in_progress' ? 'started' as const : v.status,
    };
    if (game.status === 'final') return { ...game, status: 'final' as const,
      finalAt: +v.finalAt!, homeScore: v.homeScore!, awayScore: v.awayScore! };
    return { ...game, status: game.status };
  }) satisfies Version[];
  const roster = (await db.select().from(t.rosterVersions).where(eq(t.rosterVersions.league, league)))
    .map(r => ({ ...r, effectiveFrom: +r.effectiveFrom, observedAt: +r.observedAt, effectiveTo: r.effectiveTo?.getTime() ?? null }));
  const lines = (await db.select().from(t.playerGames).where(eq(t.playerGames.league, league)).orderBy(t.playerGames.playerId))
    .map(({ batchId, current, teamLow, teamHigh, ...l }) => ({ ...l, observedAt: +l.observedAt }));
  return { league, manifest, ratings, history, featured, clubs, names, roster, lines };
}
export type Season = Awaited<ReturnType<typeof loadSeason>>;
export type Fixture = Season['history'][number];

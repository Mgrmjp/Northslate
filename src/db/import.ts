import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { launchTeams } from '../domain/games';
import { readBundle } from '../providers/bundle';
import { featuredExternalId } from '../providers/featured';
import type { Mode } from '../providers/permissions';
import { WorkerError } from '../worker-error';
import { connect } from './connect';
import {
  coverage, featuredTeams, games, gameVersions, imports, playerGames, players, rosterVersions,
  sourceIds, teams,
} from './schema';

function matches(stored: object, incoming: object) {
  return Object.entries(incoming).every(([key, value]) => isDeepStrictEqual(Reflect.get(stored, key), value));
}

export async function importBundle(path: string, mode: Mode, dryRun: boolean) {
  const bundle = readBundle(path, mode);
  const { manifest, checksum } = bundle;
  const { league, source: provider, observedAt } = manifest;
  const client = await connect(mode);
  const db = drizzle(client);
  try {
    await client.query('begin');
    await client.query('select pg_advisory_xact_lock(hashtext($1))', [`northslate:${league}`]);
    const [existing] = await db.select({ id: imports.id }).from(imports).where(and(
      eq(imports.league, league), eq(imports.provider, provider), eq(imports.mode, mode),
      eq(imports.checksum, checksum), eq(imports.status, 'complete'),
    ));
    if (existing) {
      await client.query('rollback');
      return { league, mode, dryRun, status: 'unchanged', batchId: existing.id };
    }

    const batchId = randomUUID();
    const rowCount = bundle.teams.length + bundle.players.length + bundle.games.length +
      bundle.rosters.length + bundle.lines.length;
    await db.insert(imports).values({
      id: batchId, league, provider, mode, dataset: 'bundle', checksum, manifest,
      requestedFrom: manifest.from, requestedTo: manifest.to, rowCount, status: 'running',
    });

    const ids = await db.select().from(sourceIds)
      .leftJoin(teams, eq(sourceIds.teamId, teams.id))
      .leftJoin(players, eq(sourceIds.playerId, players.id)).where(and(
      eq(sourceIds.provider, provider), eq(sourceIds.league, league), isNull(sourceIds.validTo),
    ));
    const teamIds = new Map<string, string>();
    const playerIds = new Map<string, string>();
    const gameIds = new Map<string, string>();
    const knownTeams = new Map<string, typeof teams.$inferSelect>();
    const knownPlayers = new Map<string, typeof players.$inferSelect>();
    for (const { source_ids: id, teams: team, players: player } of ids) {
      if (team) knownTeams.set(id.externalId, team);
      if (player) knownPlayers.set(id.externalId, player);
      if (id.gameId) gameIds.set(id.externalId, id.gameId);
    }
    const mappings: (typeof sourceIds.$inferInsert)[] = [];
    const source = { provider, league, validFrom: new Date(manifest.from) };
    for (const [i, { id, name, abbr }] of bundle.teams.entries()) {
      const known = knownTeams.get(id);
      if (known && !matches(known, { name, abbr })) throw new WorkerError(`teams.csv:${i + 2}:id: conflicting identity`);
      const teamId = known?.id ?? randomUUID();
      teamIds.set(id, teamId);
      if (known) continue;
      await db.insert(teams).values({ id: teamId, league, name, abbr });
      mappings.push({ ...source, kind: 'team', externalId: id, teamId });
    }
    for (const [i, { id, name, position }] of bundle.players.entries()) {
      const known = knownPlayers.get(id);
      if (known && !matches(known, { name, position })) throw new WorkerError(`players.csv:${i + 2}:id: conflicting identity`);
      const playerId = known?.id ?? randomUUID();
      playerIds.set(id, playerId);
      if (known) continue;
      await db.insert(players).values({ id: playerId, league, name, position });
      mappings.push({ ...source, kind: 'player', externalId: id, playerId });
    }
    for (const [sortOrder, team] of launchTeams.entries()) {
      if (team.league !== league) continue;
      const externalId = featuredExternalId(provider, league, team.slug);
      const teamId = externalId ? teamIds.get(externalId) : undefined;
      if (!teamId) throw new WorkerError('teams.csv: missing featured team mapping');
      await db.insert(featuredTeams).values({
        league, teamId, slug: team.slug, label: team.name, sortOrder, enabled: true,
      }).onConflictDoNothing({ target: [featuredTeams.league, featuredTeams.teamId] });
    }

    const priorGames = await db.select().from(games).innerJoin(gameVersions,
      eq(games.id, gameVersions.gameId)).where(eq(games.league, league)).orderBy(gameVersions.revision);
    const latest = new Map(priorGames.map(row => [row.games.id, row]));
    const versions: (typeof gameVersions.$inferInsert)[] = [];
    for (const [i, g] of bundle.games.entries()) {
      const gameId = gameIds.get(g.id) ?? randomUUID();
      const identity = {
        homeId: teamIds.get(g.home_id)!, awayId: teamIds.get(g.away_id)!, season: g.season, phase: g.phase,
      };
      const schedule = {
        scheduleRevision: g.schedule_revision, startsAt: g.starts_at, leagueDate: g.league_date,
        venue: g.venue, status: g.status,
      };
      const version = {
        ...schedule, revision: g.revision, observedAt: g.observed_at, finalAt: g.final_at,
        homeScore: g.home_score, awayScore: g.away_score, finishType: g.finish_type,
      };
      const stateless = mode === 'private' && g.revision === 1;
      const { observedAt: _obs, revision: _rev, scheduleRevision: _srev, ...statelessFacts } = version;
      const { observedAt: _obsOnly, ...strictFacts } = version;
      const facts = stateless ? statelessFacts : strictFacts;
      const prior = latest.get(gameId);
      if (prior) {
        if (!matches(prior.games, identity)) throw new WorkerError(`games.csv:${i + 2}:id: conflicting identity`);
        if (matches(prior.game_versions, facts)) continue;
        if (stateless) {
          if (g.observed_at < prior.game_versions.observedAt) {
            throw new WorkerError(`games.csv:${i + 2}:revision: stale or conflicting revision`);
          }
          const scheduleChanged = (prior.games.status === 'postponed' && g.status === 'scheduled') ||
            prior.games.startsAt?.getTime() !== g.starts_at?.getTime();
          const nextSchedRev = scheduleChanged ? prior.games.scheduleRevision + 1 : prior.games.scheduleRevision;
          schedule.scheduleRevision = nextSchedRev;
          version.scheduleRevision = nextSchedRev;
          version.revision = prior.game_versions.revision + 1;
        } else if (g.revision <= prior.game_versions.revision || g.observed_at < prior.game_versions.observedAt ||
            g.schedule_revision < prior.games.scheduleRevision ||
            (g.schedule_revision === prior.games.scheduleRevision && g.status === 'scheduled' &&
              (prior.games.status === 'postponed' || prior.games.startsAt?.getTime() !== g.starts_at?.getTime()))) {
          throw new WorkerError(`games.csv:${i + 2}:revision: stale or conflicting revision`);
        }
        await db.update(games).set({ ...schedule, resultRevision: null }).where(eq(games.id, gameId));
      } else {
        gameIds.set(g.id, gameId);
        await db.insert(games).values({ id: gameId, league, ...identity, ...schedule });
        mappings.push({ ...source, kind: 'game', externalId: g.id, gameId });
      }
      versions.push({ ...version, league, gameId, batchId });
    }
    if (mappings.length) await db.insert(sourceIds).values(mappings);
    if (versions.length) {
      await db.insert(gameVersions).values(versions);
      await db.execute(sql`update games g set result_revision = v.revision from game_versions v
        where g.id = v.game_id and v.batch_id = ${batchId} and v.status = 'final'`);
    }

    const roster = await db.select().from(rosterVersions).where(eq(rosterVersions.league, league));
    for (const r of bundle.rosters) {
      const entry = {
        playerId: playerIds.get(r.player_id)!, teamId: teamIds.get(r.team_id)!, role: r.role, status: r.status,
        effectiveFrom: r.effective_from, effectiveTo: r.effective_to, observedAt: r.observed_at, source: r.source,
      };
      if (!roster.some(stored => matches(stored, entry))) {
        await db.insert(rosterVersions).values({ league, batchId, ...entry });
      }
    }
    const current = await db.select().from(playerGames).where(and(
      eq(playerGames.league, league), eq(playerGames.current, true),
    ));
    const byPlayer = new Map(current.map(row => [`${row.gameId}:${row.playerId}`, row]));
    const lines: (typeof playerGames.$inferInsert)[] = [];
    for (const [i, l] of bundle.lines.entries()) {
      const gameId = gameIds.get(l.game_id)!;
      const playerId = playerIds.get(l.player_id)!;
      const line = {
        gameId, playerId, teamId: teamIds.get(l.team_id)!, opponentId: teamIds.get(l.opponent_id)!,
        position: l.position, played: l.played, seconds: l.seconds,
        goals: 'goals' in l ? l.goals : null, assists: 'assists' in l ? l.assists : null,
        points: 'points' in l ? l.points : null, rebounds: 'rebounds' in l ? l.rebounds : null,
        attempts: 'attempts' in l ? l.attempts : null, passingYards: 'passing_yards' in l ? l.passing_yards : null,
        passingTouchdowns: 'passing_touchdowns' in l ? l.passing_touchdowns : null,
        carries: 'carries' in l ? l.carries : null, rushingYards: 'rushing_yards' in l ? l.rushing_yards : null,
        targets: 'targets' in l ? l.targets : null, receivingYards: 'receiving_yards' in l ? l.receiving_yards : null,
        revision: l.revision, observedAt: l.observed_at,
      };
      const statelessLine = mode === 'private' && l.revision === 1;
      const { observedAt: _lineObs, revision: _lineRev, ...statelessLineFacts } = line;
      const { observedAt: _lineObsOnly, ...strictLineFacts } = line;
      const lineFacts = statelessLine ? statelessLineFacts : strictLineFacts;
      const prior = byPlayer.get(`${gameId}:${playerId}`);
      if (prior) {
        if (matches(prior, lineFacts)) continue;
        if (statelessLine) {
          if (line.observedAt < prior.observedAt) {
            throw new WorkerError(`player_games.csv:${i + 2}:revision: stale or conflicting revision`);
          }
          line.revision = prior.revision + 1;
        } else if (line.revision <= prior.revision || line.observedAt < prior.observedAt) {
          throw new WorkerError(`player_games.csv:${i + 2}:revision: stale or conflicting revision`);
        }
        await db.update(playerGames).set({ current: false }).where(and(
          eq(playerGames.gameId, gameId), eq(playerGames.playerId, playerId), eq(playerGames.current, true),
        ));
      }
      lines.push({ league, batchId, ...line });
    }
    for (let i = 0; i < lines.length; i += 1000) {
      await db.insert(playerGames).values(lines.slice(i, i + 1000));
    }
    await db.insert(coverage).values({
      batchId, completeFrom: manifest.from, completeTo: manifest.to, verifiedAt: observedAt,
    });
    await db.update(imports).set({ status: 'complete', finishedAt: new Date() }).where(eq(imports.id, batchId));
    await client.query(dryRun ? 'rollback' : 'commit');
    return { league, mode, dryRun, status: dryRun ? 'validated' : 'imported', rowCount, batchId: dryRun ? null : batchId };
  } catch (error) {
    await client.query('rollback');
    throw error;
  } finally {
    await client.end();
  }
}

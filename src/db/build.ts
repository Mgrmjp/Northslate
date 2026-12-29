import { createHash } from 'node:crypto';
import { and, desc, eq, isNull } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { isFeatured, type League } from '../domain/games';
import { forecast } from '../domain/forecast';
import { project, sourcesFor } from '../domain/preview';
import { fetchSpotlight } from '../providers/spotlight';
import { nextGameIds } from '../domain/schedule';
import { requirePermission } from '../providers/permissions';
import { connect } from './connect';
import { loadSeason } from './season';
import { walkForward } from '../domain/evaluate';
import { evaluations, evidence, forecasts, previews, publishedPreviews } from './schema';

const hash = (data: unknown) => createHash('sha256').update(JSON.stringify(data)).digest('hex');

export async function evaluate(league: League, mode: 'fixture' | 'private', dryRun: boolean) {
  const client = await connect(mode);
  try {
    return await drizzle(client).transaction(async tx => {
      const data = await loadSeason(tx, league, mode);
      requirePermission(mode, league, data.manifest.source, 'modelling');
      const report = walkForward(data);
      if (!dryRun) await tx.insert(evaluations).values({ ...report, runAt: new Date() });
      return { dryRun, league, mode, provider: data.manifest.source, eligible: report.eligible,
        predicted: report.predicted, ...report.scores };
    }, { isolationLevel: 'repeatable read' });
  } finally { await client.end(); }
}

export async function build(league: League, mode: 'fixture' | 'private', dryRun: boolean, at?: Date, days = 14) {
  const client = await connect(mode);
  const db = drizzle(client);
  try {
    await client.query('begin');
    await client.query('select pg_advisory_xact_lock(hashtext($1))', [`northslate:${league}`]);
    const data = await loadSeason(db, league, mode);
    requirePermission(mode, league, data.manifest.source, 'modelling');
    requirePermission(mode, league, data.manifest.source, 'display');
    const attribution = sourcesFor(data.manifest.source);
    const cutoff = at ?? data.manifest.observedAt;
    const schedule = [...new Map(data.history.filter(g => g.observedAt <= +cutoff).map(g => [g.id, g])).values()];
    const upcoming = schedule.filter(g => g.phase === 'regular' && (g.status === 'tbd' ||
      (g.status === 'scheduled' && g.startsAt !== null && g.startsAt > +cutoff)))
      .sort((a, b) => (a.startsAt ?? Infinity) - (b.startsAt ?? Infinity) || a.id.localeCompare(b.id));
    const next = nextGameIds(upcoming, data.featured);
    let published = 0;
    let locked = 0;
    const snapshots = await db.select().from(forecasts).leftJoin(previews, eq(previews.forecastId, forecasts.id))
      .where(and(eq(forecasts.league, league), isNull(forecasts.invalidationReason)))
      .orderBy(desc(forecasts.cutoff), desc(previews.revision)).then(rows => rows.map(row => row.forecasts));
    for (const game of schedule) {
      const prior = snapshots.filter(s => s.gameId === game.id);
      if (!prior.length) continue;
      const observedStart = data.history.filter(v => v.id === game.id && v.observedAt <= +cutoff &&
        (v.status === 'started' || v.status === 'final')).map(v => v.observedAt);
      const start = Math.min(game.startsAt ?? Infinity, ...observedStart);
      let chosen = prior.find(s => s.lockedAt && +s.cutoff < start);
      for (const s of prior) {
        const invalid = +s.cutoff >= start || (!s.lockedAt && (game.status === 'postponed' ||
          game.status === 'cancelled' || game.scheduleRevision !== s.scheduleRevision));
        if (invalid) {
          await db.update(forecasts).set({ invalidationReason: 'start or schedule changed' }).where(eq(forecasts.id, s.id));
        } else if (!chosen && start <= +cutoff) chosen = s;
      }
      if (chosen && !chosen.lockedAt) {
        await db.update(forecasts).set({ lockedAt: new Date(start) }).where(eq(forecasts.id, chosen.id));
        locked++;
      }
      if (chosen && isFeatured(game, data.featured)) {
        const [p] = await db.select().from(previews).where(eq(previews.forecastId, chosen.id)).orderBy(desc(previews.revision));
        if (p) await db.insert(publishedPreviews).values({ gameId: game.id, revision: p.revision })
          .onConflictDoUpdate({ target: publishedPreviews.gameId, set: { revision: p.revision } });
      }
    }
    for (const game of upcoming) {
      const prior = snapshots.filter(s => s.gameId === game.id);
      if (prior.some(s => s.lockedAt || s.cutoff > cutoff)) continue;
      const featured = isFeatured(game, data.featured);
      if (featured && !next.has(game.id)) {
        await db.delete(publishedPreviews).where(eq(publishedPreviews.gameId, game.id));
      }
      if (game.startsAt && game.startsAt > +cutoff + (days + 1) * 86400000 && !next.has(game.id)) continue;
      const preview = featured && next.has(game.id) ? project(data, game, schedule, +cutoff) : null;
      const [previous] = await db.select().from(previews).where(eq(previews.gameId, game.id))
        .orderBy(desc(previews.revision)).limit(1);
      if (preview && mode === 'private') {
        const minIsHome = data.featured.some(t => t.enabled && t.teamId === game.homeId);
        const opp = minIsHome ? preview.summary.away : preview.summary.home;
        let spotlight: unknown = null;
        try {
          spotlight = await fetchSpotlight(league, game.season, opp.abbr, cutoff);
        } catch {
          spotlight = (previous?.summary as { spotlight?: unknown } | undefined)?.spotlight ?? null;
        }
        Object.assign(preview.summary, { spotlight });
        Object.assign(preview.detail, { spotlight });
      }
      const p = preview ? preview.summary.forecast : forecast(game, data.history, +cutoff, data.ratings);
      const contentHash = hash(preview);
      if (preview && previous?.contentHash === contentHash) continue;
      let forecastId: string | null = null;
      if (p && !('reason' in p)) {
        const inputHash = hash([game.scheduleRevision, p]);
        const existing = prior.find(s => s.inputHash === inputHash);
        const { model, homeRating, awayRating, home, away, bonus, tie } = p;
        const [saved] = existing ? [existing] : await db.insert(forecasts).values({
          gameId: game.id, scheduleRevision: game.scheduleRevision, league, model, cutoff, inputHash,
          homeRating, awayRating, home, away, bonus, tie,
        }).returning();
        forecastId = saved!.id;
      }
      if (!preview) continue;
      const revision = (previous?.revision ?? 0) + 1;
      const key = { gameId: game.id, revision };
      await db.insert(previews).values({
        ...key, forecastId, cutoff, publishedAt: cutoff, summary: preview.summary, detail: preview.detail,
        flags: preview.summary.flags, contentHash, sourceDates: { checkedAt: data.manifest.observedAt },
      });
      for (const [factKey, value] of Object.entries(preview.evidence)) {
        const rows = value.rows as { gameId: string; revision: number; lineRevision?: number; line?: { revision: number } }[];
        await db.insert(evidence).values({
          ...key, factKey, ruleVersion: 'v1', values: value, denominators: value.counts, attribution,
          gameRevisions: rows.map(r => [r.gameId, r.revision]),
          lineRevisions: rows.filter(r => r.lineRevision || r.line).map(r => [r.gameId, r.lineRevision ?? r.line?.revision]),
        });
      }
      await db.insert(publishedPreviews).values(key)
        .onConflictDoUpdate({ target: publishedPreviews.gameId, set: { revision } });
      published++;
    }
    await client.query(dryRun ? 'rollback' : 'commit');
    return { league, mode, provider: data.manifest.source, cutoff, dryRun, published, locked };
  } catch (error) {
    await client.query('rollback');
    throw error;
  } finally {
    await client.end();
  }
}

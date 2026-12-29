import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { join } from 'node:path';
import { z } from 'zod';
import { connect } from '../db/connect';
import { build, evaluate } from '../db/build';
import { importBundle } from '../db/import';
import { writeFixtures } from '../providers/fixtures';
import { fetchNflData, probeNFL } from '../providers/nflverse';
import { fetchNbaData, probeNBA, probeScores } from '../providers/balldontlie';
import { fetchNhlData, probeNHL } from '../providers/onice';
import { fetchPwhlData, probePWHL } from '../providers/pwhl';
import { fetchMoneyPuckSeed } from '../providers/moneypuck';
import { readBundle } from '../providers/bundle';
import { privateBundle, writePrivateBundle } from '../providers/live';
import { leagues, modeSchema, requirePermission } from '../providers/permissions';
import { WorkerError } from '../worker-error';

const options = z.strictObject({
  mode: modeSchema,
  league: z.enum([...leagues, 'all']).default('all'),
  provider: z.string().min(1),
});

async function main() {
  if (existsSync('.env')) process.loadEnvFile('.env');
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      mode: { type: 'string' }, league: { type: 'string' }, provider: { type: 'string' },
      output: { type: 'string' }, path: { type: 'string' }, 'dry-run': { type: 'boolean' },
      at: { type: 'string' }, days: { type: 'string' }, seasons: { type: 'string' },
      'walk-forward': { type: 'boolean' },
    },
  });
  if (positionals[0] === 'probe') {
    const args = options.safeParse(values);
    const probes: Record<string, () => Promise<object>> = {
      'nfl:nflverse': probeNFL, 'nfl:balldontlie': probeScores,
      'nhl:onice': probeNHL, 'nba:balldontlie': probeNBA, 'pwhl:pwhl': probePWHL,
    };
    const probe = args.success ? probes[`${args.data.league}:${args.data.provider}`] : undefined;
    if (positionals.length !== 1 || !args.success || args.data.mode !== 'private' || !probe) {
      throw new WorkerError('Usage: pnpm sports probe --league nfl|nhl|nba|pwhl --provider nflverse|onice|balldontlie|pwhl --mode private');
    }
    console.log(JSON.stringify(await probe()));
    process.exitCode = 2;
    return;
  }
  if (positionals[0] === 'backfill') {
    const args = z.strictObject({
      mode: z.literal('private'), league: z.enum([...leagues, 'all']).default('all'),
      provider: z.string().optional(), seasons: z.coerce.number().int().min(1).max(10).default(2),
      output: z.string().trim().min(1).default('./tmp/live'), 'dry-run': z.boolean().default(false),
    }).safeParse(values);
    if (!args.success || positionals.length !== 1) {
      throw new WorkerError('Usage: pnpm sports backfill --mode private [--league nhl|nba|nfl|pwhl|all] [--seasons 1-10] [--output DIR] [--dry-run]');
    }
    const { league, seasons, output } = args.data;
    if (args.data.provider && league === 'all') throw new WorkerError('Use separate backfills with --provider');
    for (const sport of league === 'all' ? leagues : [league]) {
      const provider = sport === 'nhl' ? 'onice' : sport === 'nba' ? 'balldontlie' : sport === 'pwhl' ? 'pwhl' : 'nflverse';
      if (args.data.provider && args.data.provider !== provider) {
        throw new WorkerError('Provider does not match league');
      }
      const now = new Date();
      const rows = sport === 'nhl' ? await fetchNhlData(seasons, now)
        : sport === 'nba' ? await fetchNbaData(seasons, now)
        : sport === 'pwhl' ? await fetchPwhlData(seasons, now) : await fetchNflData(seasons, now);
      if (sport === 'nhl') {
        const firstSeason = Math.min(...rows.games.map(g => g.season));
        const seeded = await fetchMoneyPuckSeed(rows.teams, firstSeason);
        rows.initialRatings = seeded.seed;
        rows.summary.moneypuckSeed = { games: seeded.games, fromSeason: seeded.fromSeason, beforeSeason: seeded.beforeSeason };
      }
      const dir = league === 'all' ? join(output, sport) : output;
      const files = privateBundle(sport, provider, rows, now);
      writePrivateBundle(dir, files);
      const imported = await importBundle(dir, 'private', args.data['dry-run']);
      console.log(JSON.stringify({
        league: sport, provider, mode: 'private', seasons, output: dir, ...rows.summary, import: imported,
      }));
    }
    return;
  }
  if (positionals[0] === 'seed-nhl') {
    const args = z.strictObject({
      path: z.string().trim().min(1).default('./tmp/live/nhl'),
      'dry-run': z.boolean().default(false),
    }).safeParse(values);
    if (!args.success || positionals.length !== 1) {
      throw new WorkerError('Usage: pnpm sports seed-nhl [--path ./tmp/live/nhl] [--dry-run]');
    }
    const bundle = readBundle(args.data.path, 'private');
    if (bundle.manifest.league !== 'nhl') throw new WorkerError('seed-nhl requires an NHL private bundle');
    const firstSeason = Math.min(...bundle.games.map(g => g.season));
    const seeded = await fetchMoneyPuckSeed(bundle.teams, firstSeason);
    const manifestPath = join(args.data.path, 'manifest.json');
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    manifest.initialRatings = seeded.seed;
    if (!args.data['dry-run']) writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
    const imported = await importBundle(args.data.path, 'private', args.data['dry-run']);
    console.log(JSON.stringify({ ...seeded, seedCount: Object.keys(seeded.seed).length, import: imported }));
    return;
  }
  if (positionals[0] === 'evaluate') {
    const args = z.strictObject({
      mode: z.enum(['fixture', 'private']), league: z.enum([...leagues, 'all']).default('all'),
      'walk-forward': z.literal(true), 'dry-run': z.boolean().default(false),
    }).safeParse(values);
    if (!args.success || positionals.length !== 1) {
      throw new WorkerError('Usage: pnpm sports evaluate --mode fixture|private --walk-forward [--league all] [--dry-run]');
    }
    const { league, mode } = args.data;
    for (const sport of league === 'all' ? leagues : [league]) {
      console.log(JSON.stringify(await evaluate(sport, mode, args.data['dry-run'])));
    }
    return;
  }
  if (positionals[0] === 'build') {
    const args = z.strictObject({
      mode: z.enum(['fixture', 'private']), league: z.enum([...leagues, 'all']).default('all'),
      at: z.iso.datetime({ offset: true }).optional(), days: z.coerce.number().int().min(1).max(14).default(14),
      'dry-run': z.boolean().default(false),
    }).safeParse(values);
    if (!args.success || positionals.length !== 1) {
      throw new WorkerError('Usage: pnpm sports build --mode fixture|private [--league all] [--days 14] [--at UTC] [--dry-run]');
    }
    const { league, mode, at, days } = args.data;
    for (const sport of league === 'all' ? leagues : [league]) {
      console.log(JSON.stringify(await build(sport, mode, args.data['dry-run'], at ? new Date(at) : undefined, days)));
    }
    return;
  }
  if (positionals[0] === 'import') {
    const args = z.strictObject({
      path: z.string().trim().min(1), mode: modeSchema, 'dry-run': z.boolean().default(false),
    }).safeParse(values);
    if (!args.success || positionals.length !== 1) {
      throw new WorkerError('Usage: pnpm sports import --path DIR --mode fixture|private [--dry-run]');
    }
    const dir = args.data.path;
    const paths = existsSync(join(dir, 'nhl', 'manifest.json')) ? leagues.map(l => join(dir, l)) : [dir];
    for (const path of paths) console.log(JSON.stringify(await importBundle(path, args.data.mode, args.data['dry-run'])));
    return;
  }
  if (positionals[0] === 'fixtures') {
    const args = z.strictObject({
      league: z.enum([...leagues, 'all']).default('nhl'), output: z.string().trim().min(1),
      mode: z.literal('fixture').optional(), provider: z.literal('synthetic').optional(),
      'dry-run': z.boolean().default(false),
    }).safeParse(values);
    if (!args.success || positionals.length !== 1) {
      throw new WorkerError('Usage: pnpm sports fixtures --league nhl --output DIR [--dry-run]');
    }
    const { league, output } = args.data;
    for (const sport of league === 'all' ? leagues : [league]) {
      console.log(JSON.stringify(writeFixtures(league === 'all' ? join(output, sport) : output, args.data['dry-run'], sport)));
    }
    return;
  }
  const parsed = options.safeParse(values);
  if (positionals.length !== 1 || positionals[0] !== 'status' || !parsed.success) {
    throw new WorkerError('Usage: pnpm sports status --mode fixture|private|public --provider NAME [--league all|nhl|nba|nfl]');
  }
  const { mode, provider, league } = parsed.data;
  const selected = league === 'all' ? leagues : [league];
  const grants = selected.map(sport => requirePermission(mode, sport, provider, 'automation'));
  const client = await connect(mode);
  try {
    const { rows } = await client.query(
      `select distinct on (league, dataset) league, dataset, status, started_at, finished_at
       from imports where mode = $1 and provider = $2 and league = any($3::league[])
       order by league, dataset, started_at desc, id desc`,
      [mode, provider, selected],
    );
    console.log(JSON.stringify({ database: 'ready', grants, imports: rows }));
  } finally {
    await client.end();
  }
}

main().catch(error => {
  const message = error instanceof WorkerError
    ? error.message : 'Worker failed. Check arguments, database connectivity and migrations.';
  console.error(JSON.stringify({ error: message }));
  process.exitCode = 1;
});

import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { connect } from '../../../src/db/connect';
import { openApi, responses, type ResponseFor } from '../../../src/domain/contracts';
import { rules } from '../../../src/domain/forecast';
import { isFeatured, launchTeams } from '../../../src/domain/games';
import { freshness, nextGame, nextGameIds } from '../../../src/domain/schedule';
import { leagueStandings, type FinalRow, type Standing } from '../../../src/domain/standings';
import { sourcesFor, type Card } from '../../../src/domain/preview';
import { defaultZone, localDateTime, scheduleRange } from '../../../src/domain/time';
import { leagues, modeSchema, requirePermission, type Mode } from '../../../src/providers/permissions';

const limits = new Map<string, number>();
let minute = 0;
const filters = z.strictObject({
  league: z.enum(leagues).optional(), teamId: z.string().optional(), tz: z.string().default(defaultZone),
  from: z.iso.date().optional(), to: z.iso.date().optional(),
});
const pagination = z.strictObject({
  revision: z.string().regex(/^[1-9]\d{0,8}$/).transform(Number),
  cursor: z.string().regex(/^\d{1,8}$/).transform(Number).default(0),
});

export default defineEventHandler(async event => {
  function fail(status: number, message: string, extra = {}) {
    setResponseStatus(event, status);
    setHeader(event, 'Cache-Control', 'no-store');
    return { code: status, message, requestId: randomUUID(), ...extra };
  }
  const now = Math.floor(Date.now() / 60000);
  if (minute !== now) { limits.clear(); minute = now; }
  const ip = getRequestIP(event) ?? 'local';
  const requests = (limits.get(ip) ?? 0) + 1;
  limits.set(ip, requests);
  if (requests > 1800) return fail(429, 'Too many requests');
  const path = getRouterParam(event, 'path') ?? '';
  const [resource, id, action, factId, extra] = path.split('/');
  const query = getQuery(event);
  const invalid = () => fail(400, 'Invalid filters');
  const missing = () => fail(404, 'Not found');
  if (path === 'openapi.json') return openApi();
  const configured = process.env.NORTHSLATE_MODE;
  const parsedMode = configured ? modeSchema.safeParse(configured) : null;
  if (configured && !parsedMode?.success) return fail(503, 'Invalid data mode');
  const mode: Mode = parsedMode?.success ? parsedMode.data : (import.meta.dev ? 'private' : 'public');
  if (mode === 'fixture' && process.env.NODE_ENV === 'production') {
    return fail(503, 'Fixture data is disabled in production');
  }
  const client = await connect(mode).catch(() => null);
  if (!client) return fail(503, 'Schedule unavailable');
  try {
    await client.query('begin isolation level repeatable read read only');
    if (path === 'health') return responses.health.parse({ ready: true });
    const importMode = mode === 'fixture' ? 'fixture' : 'private';
    const provider = mode === 'fixture' ? 'synthetic' : null;
    const { rows: batches } = await client.query(`select distinct on (league) league, provider,
      manifest->>'observedAt' as checked, requested_to::text as horizon,
      manifest->>'regularSeasonEnded' as ended from imports
      where mode=$1 and ($2::text is null or provider=$2) and status='complete'
      order by league, finished_at desc, id desc`, [importMode, provider]);
    if (!batches.length) return fail(503, 'No published schedule');
    const { rows: [last] } = await client.query(`select greatest((select max(locked_at) from forecasts),
      (select max(published_at) from previews)) as instant`);
    const fixedClock = Math.max(+(last.instant ?? 0), ...batches.map(b => Date.parse(b.checked)));
    const clock = mode === 'fixture' ? fixedClock : Date.now();
    const generatedAt = new Date(clock).toISOString();
    const leagueStates = leagues.map(league => {
      const batch = batches.find(b => b.league === league);
      if (batch) requirePermission(mode, league, batch.provider, 'display');
      return { league, checkedAt: batch?.checked ?? null, horizon: batch?.horizon ?? null,
        coverage: freshness(batch?.checked ?? null, clock) };
    });
    const meta = { generatedAt, leagueStates };
    const activeSources = [...new Map(batches.flatMap((batch): { label: string; url: string | null }[] =>
      sourcesFor(batch.provider)).map(source => [source.label, source])).values()];
    const { rows: teams } = await client.query<ResponseFor<'teams'>['teams'][number]>(`
      select t.id,t.league,t.name,t.abbr,f.slug,f.label from teams t join featured_teams f
      on t.id=f.team_id and t.league=f.league where f.enabled order by f.sort_order`);
    const enabled = teams.filter(t => launchTeams.some(f => f.league === t.league && f.slug === t.slug))
      .map(t => ({ ...t, teamId: t.id, enabled: true }));
    function send(key: keyof typeof responses, body: object, ttl = 60) {
      const result = responses[key].parse({ ...meta, ...body });
      const tag = `"${createHash('sha256').update(JSON.stringify(result)).digest('hex')}"`;
      setHeader(event, 'ETag', tag);
      setHeader(event, 'Cache-Control', `public, max-age=0, s-maxage=${ttl}, must-revalidate`);
      if (getHeader(event, 'if-none-match') === tag) {
        setResponseStatus(event, 304);
        return null;
      }
      return result;
    }
    if (path === 'teams') {
      const q = filters.pick({ league: true }).safeParse(query);
      if (!q.success) return invalid();
      return send('teams', { teams: enabled.filter(t => !q.data.league || t.league === q.data.league), sources: activeSources });
    }
    if (path === 'results') {
      const q = filters.pick({ league: true, teamId: true }).safeParse(query);
      if (!q.success) return invalid();
      const selected = enabled.find(t => t.id === q.data.teamId);
      if (q.data.teamId !== undefined && !selected) return missing();
      if (selected && q.data.league && q.data.league !== selected.league) return invalid();
      const { rows } = await client.query(`
        select g.id as game_id,g.league,g.phase,g.home_id,g.away_id,g.starts_at,g.venue,
          g.league_date::text as league_date,v.revision,v.home_score,v.away_score,v.finish_type,
          ht.name as home_name,ht.abbr as home_abbr,at.name as away_name,at.abbr as away_abbr,
          (p.revision is not null and f.locked_at is not null and f.invalidation_reason is null) as has_preview
        from games g
        join game_versions v on v.game_id=g.id and v.revision=g.result_revision
        join teams ht on ht.id=g.home_id and ht.league=g.league
        join teams at on at.id=g.away_id and at.league=g.league
        left join published_previews a on a.game_id=g.id
        left join previews p on p.game_id=a.game_id and p.revision=a.revision
          and (p.summary->>'scheduleRevision')::int=g.schedule_revision
        left join forecasts f on f.id=p.forecast_id
        where g.phase='regular' and g.status='final' and v.home_score is not null and v.away_score is not null
          and exists(select from featured_teams t where t.enabled and t.league=g.league and t.team_id in (g.home_id,g.away_id))
        order by coalesce(v.final_at,g.starts_at) desc nulls last,g.id desc
        limit 60`);
      const results = rows
        .filter(r => isFeatured({ league: r.league, phase: r.phase, homeId: r.home_id, awayId: r.away_id }, enabled)
          && leagueStates.find(s => s.league === r.league)?.coverage !== 'unavailable'
          && (!q.data.league || r.league === q.data.league)
          && (!q.data.teamId || [r.home_id, r.away_id].includes(q.data.teamId)))
        .slice(0, 30)
        .map(r => ({
          gameId: r.game_id, league: r.league, revision: r.revision, date: r.league_date,
          startsAt: r.starts_at ? new Date(r.starts_at).toISOString() : null,
          venue: r.venue, home: { id: r.home_id, name: r.home_name, abbr: r.home_abbr },
          away: { id: r.away_id, name: r.away_name, abbr: r.away_abbr },
          homeScore: r.home_score, awayScore: r.away_score, finishType: r.finish_type,
          hasPreview: Boolean(r.has_preview),
        }));
      return send('results', { results, sources: activeSources });
    }
    if (path === 'method') {
      const { rows } = await client.query(`select distinct on (league) league,model,
        from_date::text as "fromDate",to_date::text as "toDate",
        reconstructed,eligible,predicted,scores,baselines,bins from evaluations order by league,run_at desc`);
      return send('method', { sources: activeSources, models: leagues.map(league => ({
        league, version: `${league}-elo-v2`, ...rules[league], bonus: rules[league].home,
        evaluation: rows.find(r => r.league === league) ?? null,
      })), assumptions: [
        'Each team starts at 1500 unless prior historical seasons seed starting ratings. Updates scale by margin of victory with autocorrelation dampening.',
        'NHL overtime and shootout results receive dampened Elo credit (0.75 / 0.65). Back-to-back games apply a rest penalty in NHL (-25) and NBA (-30); NFL bye weeks add +25.',
        'Neutral and unknown venues get zero home bonus. NFL tie chances use a shared prior over five seasons.',
        'Forecasts need five finals per team. Injuries, lineups, goalies, weather and travel are excluded.',
        'Player comparisons cover up to three seasons in hockey and basketball and five in football. They describe past games only.',
        'Player spotlights evaluate both offensive and defensive/two-way positions (MoneyPuck two-way Game Score for NHL forwards and defensemen, EPA or defensive playmaking impact for NFL offense and defense, blocks/hits/TOI-weighted Game Score for PWHL skaters, and Hollinger Game Score plus steals/blocks for NBA) strictly in head-to-head meetings vs the next opponent over up to five regular seasons (all PWHL seasons). Ranking rewards both opponent-specific output and lift above each player’s own average against other teams. Players listed as Out, IR, Doubtful, Questionable/Day-To-Day, or absent from recent team games are excluded. When fewer than two qualifying meetings exist, the spotlight is omitted.',
      ] });
    }
    const next = resource === 'teams' && action === 'next' && !factId;
    if (extra !== undefined || (!next && resource !== 'games') || (action && !next && action !== 'evidence')) return missing();
    const detail = resource === 'games' && !!id;
    if (detail && !z.uuid().safeParse(id).success) return missing();
    const { rows } = await client.query(`
      select g.id as game_id,g.home_id,g.away_id,g.league,g.season,g.phase,g.status,g.starts_at,
        g.league_date::text as league_date,g.venue,g.schedule_revision,
        ht.name as home_name,ht.abbr as home_abbr,at.name as away_name,at.abbr as away_abbr,
        p.revision,p.summary,${detail ? 'case when g.id=$1 then p.detail end as detail,' : ''}
        f.locked_at,f.invalidation_reason
      from games g
      join teams ht on ht.id=g.home_id and ht.league=g.league
      join teams at on at.id=g.away_id and at.league=g.league
      left join published_previews a on a.game_id=g.id
      left join previews p on p.game_id=a.game_id and p.revision=a.revision
        and (p.summary->>'scheduleRevision')::int=g.schedule_revision
      left join forecasts f on f.id=p.forecast_id
      where g.phase='regular' and g.status not in ('cancelled','postponed')
        and exists(select from featured_teams t where t.enabled and t.league=g.league and t.team_id in (g.home_id,g.away_id))
        and (g.status in ('scheduled','tbd') or a.game_id is not null)
      order by g.starts_at nulls last,g.id`, detail ? [id] : []);
    const { rows: finalRows } = await client.query(`
      with cur as (
        select league, max(season) as season from games where phase='regular' group by league
      )
      select g.league, cur.season, g.home_id, g.away_id, v.home_score, v.away_score, v.finish_type
      from games g
      join cur on cur.league=g.league and cur.season=g.season
      join game_versions v on v.game_id=g.id and v.revision=g.result_revision
      where g.phase='regular' and g.status='final'
        and v.home_score is not null and v.away_score is not null`);
    const standings = new Map<typeof leagues[number], { season: number; table: Map<string, Standing> }>();
    for (const lg of leagues) {
      const subset = finalRows.filter(f => f.league === lg);
      if (!subset.length) continue;
      const finals: FinalRow[] = subset.map(f => ({
        homeId: f.home_id, awayId: f.away_id, homeScore: f.home_score,
        awayScore: f.away_score, finishType: f.finish_type,
      }));
      standings.set(lg, { season: subset[0]!.season, table: leagueStandings(lg, finals) });
    }
    function withStandings<T extends { league: typeof leagues[number]; home: { id: string; name: string; abbr: string }; away: { id: string; name: string; abbr: string } }>(card: T, season: number): T {
      const entry = standings.get(card.league);
      if (!entry || entry.season !== season) return card;
      const home = entry.table.get(card.home.id);
      const away = entry.table.get(card.away.id);
      return {
        ...card,
        home: home ? { ...card.home, standing: home } : card.home,
        away: away ? { ...card.away, standing: away } : card.away,
      };
    }
    const visible = rows.filter(r => isFeatured({ league: r.league, phase: r.phase, homeId: r.home_id, awayId: r.away_id }, enabled)
      && leagueStates.find(s => s.league === r.league)?.coverage !== 'unavailable');
    const future = (r: typeof rows[number]) => (r.status === 'scheduled' && r.starts_at !== null && +r.starts_at > clock) || r.status === 'tbd';
    const upcoming = visible.filter(future);
    const nextIds = nextGameIds(
      upcoming.map(r => ({ id: r.game_id, league: r.league, homeId: r.home_id, awayId: r.away_id, startsAt: r.starts_at })),
      enabled,
    );
    const hasPreview = (r: typeof rows[number]) => r.revision !== null && r.invalidation_reason === null;
    const ttl = Math.max(0, Math.min(60, ...upcoming.filter(r => r.starts_at).map(r => Math.floor((+r.starts_at - clock) / 1000))));
    if (detail) {
      const r = visible.find(row => row.game_id === id);
      if (!r || !hasPreview(r) || (future(r) ? !nextIds.has(r.game_id) : !r.locked_at)) return missing();
      if (!action) return send('games/{gameId}', withStandings({ ...r.detail, historical: !future(r), revision: r.revision }, r.season), ttl);
      if (!factId) return missing();
      const q = pagination.safeParse(query);
      if (!q.success) return invalid();
      if (q.data.revision !== r.revision) return fail(409, 'Preview superseded', { latestRevision: r.revision });
      const { rows: [fact] } = await client.query(`select "values", attribution from evidence
        where game_id=$1 and revision=$2 and fact_key=$3`, [id, r.revision, factId]);
      if (!fact) return missing();
      const end = q.data.cursor + 50;
      return send('games/{gameId}/evidence/{factId}', {
        ...fact.values, revision: r.revision, factId, sources: fact.attribution,
        rows: fact.values.rows.slice(q.data.cursor, end), nextCursor: end < fact.values.rows.length ? String(end) : null,
      }, ttl);
    }
    const parsed = filters.safeParse(query);
    if (!parsed.success) return invalid();
    const q = parsed.data;
    const teamId = next ? id : q.teamId;
    const selected = enabled.find(t => t.id === teamId);
    if (teamId !== undefined && !selected) return missing();
    if (selected && q.league && q.league !== selected.league) return invalid();
    const leagueSources = new Map(batches.map(b => [b.league, sourcesFor(b.provider)]));
    const cards: Card[] = upcoming.filter(r => (!q.league || r.league === q.league) &&
      (!teamId || [r.home_id, r.away_id].includes(teamId))).map(r => withStandings(nextIds.has(r.game_id) && hasPreview(r)
      ? { ...r.summary, revision: r.revision }
      : {
          id: r.game_id, league: r.league, status: r.status, scheduleRevision: r.schedule_revision,
          home: { id: r.home_id, name: r.home_name, abbr: r.home_abbr },
          away: { id: r.away_id, name: r.away_name, abbr: r.away_abbr },
          startsAt: r.starts_at ? new Date(r.starts_at).toISOString() : null,
          date: r.league_date, venue: r.venue, forecast: null, flags: ['upcoming'],
          headline: null, sources: leagueSources.get(r.league) ?? [], revision: 0,
        }, r.season));
    if (next) {
      const state = leagueStates.find(s => s.league === selected?.league);
      const ended = batches.find(b => b.league === selected?.league)?.ended === 'true';
      return send('teams/{teamId}/next', {
        ...nextGame(cards, state?.coverage === 'unavailable', ended), horizon: state?.horizon ?? null,
      }, ttl);
    }
    try {
      const tz = q.tz;
      const from = q.from ?? localDateTime(clock, tz).toPlainDate().toString();
      const to = q.to ?? Temporal.PlainDate.from(from).add({ days: 6 }).toString();
      const { start, end } = scheduleRange(from, to, tz);
      const games = cards.filter(c => c.startsAt && Date.parse(c.startsAt) >= start && Date.parse(c.startsAt) < end);
      const tbd = cards.filter(c => !c.startsAt && c.date >= from && c.date <= to);
      const later = cards.find(c => c.startsAt && Date.parse(c.startsAt) >= end);
      const nextDate = later?.startsAt ? localDateTime(Date.parse(later.startsAt), tz).toPlainDate().toString() : null;
      return send('games', { tz, from, to, games, tbd, nextDate }, ttl);
    } catch (error) {
      if (error instanceof RangeError) return invalid();
      throw error;
    }
  } finally {
    await client.end();
  }
});

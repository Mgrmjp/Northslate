import { z } from 'zod';

const str = z.string();
const league = z.enum(['nhl', 'nba', 'nfl', 'pwhl']);
const standing = z.object({ rank: z.number(), teams: z.number(), record: z.string() });
const club = z.object({ id: str, name: str, abbr: str, standing: standing.optional() });
const team = club.extend({ league, slug: str, label: str });
const time = z.iso.datetime();
const source = z.object({ label: str, url: str.nullable() });
const rating = z.object({ homeRating: z.number(), awayRating: z.number(), bonus: z.number() });
const probability = z.number().min(0).max(1);
const forecast = rating.extend({
  model: str, asOf: time, home: probability, away: probability, tie: probability,
  limitedHistory: z.boolean(), venue: str,
});
const spotlightMetric = z.object({ label: str, value: str });
const spotlight = z.object({
  playerId: str,
  name: str,
  position: str.nullable(),
  jersey: str.nullable(),
  headshotUrl: str.nullable(),
  teamAbbr: str,
  opponentAbbr: str,
  scope: z.enum(['vs_opponent', 'season']),
  games: z.number().int().positive(),
  seasonSpan: str,
  primary: spotlightMetric,
  baseline: z.object({
    value: str,
    delta: str,
  }).optional(),
  secondary: spotlightMetric.array(),
  blurb: str,
  sourceLabel: str,
  updatedAt: time,
});
export type Spotlight = z.output<typeof spotlight>;
const card = z.object({
  id: str, league, home: club, away: club, revision: z.number(), status: str, date: z.iso.date(),
  startsAt: time.nullable(), forecast: forecast.nullable(), venue: str, flags: str.array(),
  sources: source.array(), headline: str.nullable(), scheduleRevision: z.number(),
  spotlight: spotlight.nullable().optional(),
});
const outcome = z.object({
  gameId: str, revision: z.number(), date: z.iso.date(), home: club, away: club, venue: str,
  homeScore: z.number(), awayScore: z.number(), finishType: str.nullable(),
});
const finalResult = outcome.extend({
  league, startsAt: time.nullable(), hasPreview: z.boolean(),
});
const player = z.object({
  playerId: str, teamId: str, opponentId: str, name: str, factId: str, role: str, metric: str,
  qualifyingCondition: str, rosterBasis: z.enum(['active', 'recent']), windowStart: time, windowEnd: time,
  opponentSum: z.number(), opponentCount: z.number(), opponentMean: z.number(), lastMeetingAt: time,
  otherSum: z.number(), otherCount: z.number(), otherMean: z.number(),
});
const state = z.object({ league, coverage: str, checkedAt: time.nullable(), horizon: str.nullable() });
const bin = z.object({ lower: z.number(), count: z.number(), sparse: z.boolean(),
  predicted: probability.nullable(), observed: probability.nullable() });
const score = z.object({ logLoss: z.number().nullable(), brier: z.number().nullable() });
const baseline = score.extend({ bins: bin.array() });
const evaluation = z.object({
  fromDate: z.iso.date(), toDate: z.iso.date(), predicted: z.number(), eligible: z.number(),
  reconstructed: z.boolean(), bins: bin.array(), baselines: z.object({ rolling: baseline, equal: baseline }),
  scores: score.extend({ coverage: probability, excluded: z.record(str, z.number()), gate: str }),
});
const meta = z.object({ generatedAt: time, leagueStates: state.array() });
const detail = card.extend({
  historical: z.boolean(), forecastInputs: rating.nullable(), updatedAt: time,
  form: z.object({ home: outcome.array(), away: outcome.array() }), meetings: outcome.array(),
  players: player.array(), playerCoverage: z.object({ home: str, away: str }),
  stories: z.object({ ruleId: str, headline: str, factId: str }).array(),
});
export const responses = {
  teams: meta.extend({ teams: team.array(), sources: source.array() }),
  games: meta.extend({ tz: str, from: str, to: str, games: card.array(), tbd: card.array(), nextDate: str.nullable() }),
  results: meta.extend({ results: finalResult.array(), sources: source.array() }),
  'teams/{teamId}/next': meta.extend({ game: card.nullable(), status: str, horizon: str.nullable() }),
  'games/{gameId}': detail.extend(meta.shape),
  'games/{gameId}/evidence/{factId}': meta.extend({
    revision: z.number(), factId: str, formula: str, counts: z.number().array(),
    rows: z.record(str, z.unknown()).array(), nextCursor: str.nullable(), sources: source.array(),
  }),
  method: meta.extend({
    models: z.object({ league, version: str, bonus: z.number(), retention: z.number(), k: z.number(),
      evaluation: evaluation.nullable() }).array(),
    assumptions: str.array(), sources: source.array(),
  }),
  health: z.object({ ready: z.boolean() }),
};
export type ResponseFor<K extends keyof typeof responses> = z.output<typeof responses[K]>;
export function openApi() {
  return {
    openapi: '3.1.0', info: { title: 'Northslate', version: '1.0.0' },
    paths: Object.fromEntries(Object.entries(responses).map(([path, schema]) => {
      const query = path === 'games' ? ['league', 'teamId', 'from', 'to', 'tz']
        : path === 'results' ? ['league', 'teamId']
        : path === 'teams' ? ['league'] : path.includes('evidence') ? ['revision', 'cursor'] : [];
      const parameters = [
        ...[...path.matchAll(/\{(\w+)\}/g)].map(m => ({ name: m[1], in: 'path', required: true, schema: { type: 'string' } })),
        ...query.map(name => ({ name, in: 'query', required: name === 'revision', schema: { type: 'string' } })),
      ];
      return [`/api/v1/${path}`, { get: { parameters, responses: {
        200: { description: 'Success', content: { 'application/json': { schema: z.toJSONSchema(schema) } } },
      } } }];
    })),
  };
}

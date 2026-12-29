import { expect, it } from 'vitest';
import { databaseUrl } from '../src/db/connect';
import { leagues, modeSchema, requirePermission } from '../src/providers/permissions';

const live = 'postgresql://localhost:5432/northslate';
const fixture = 'postgresql://localhost:5433/northslate_fixture';
const env = { DATABASE_URL: live, DATABASE_URL_FIXTURE: fixture };

it('requires an explicit mode and grants only enabled live providers privately', () => {
  expect(modeSchema.safeParse(undefined).success).toBe(false);
  expect(modeSchema.safeParse('demo').success).toBe(false);
  for (const league of leagues) {
    for (const capability of ['automation', 'retention', 'modelling', 'display'] as const) {
      expect(requirePermission('fixture', league, 'synthetic', capability).credit).toBe('Synthetic example');
      expect(() => requirePermission('fixture', league, 'unknown', capability)).toThrow('denied');
      expect(() => requirePermission('private', league, 'synthetic', capability)).toThrow('denied');
      expect(() => requirePermission('public', league, 'synthetic', capability)).toThrow('denied');
      for (const provider of ['onice', 'balldontlie', 'pwhl']) {
        const publicDisplay = capability === 'display' &&
          ((league === 'nhl' && provider === 'onice') || (league === 'nba' && provider === 'balldontlie') ||
            (league === 'pwhl' && provider === 'pwhl'));
        if (publicDisplay) expect(requirePermission('public', league, provider, capability).credit).toBeTruthy();
        else expect(() => requirePermission('public', league, provider, capability)).toThrow('denied');
      }
      if (league !== 'nhl') expect(() => requirePermission('private', league, 'onice', capability)).toThrow('denied');
      if (league !== 'nba') expect(() => requirePermission('private', league, 'balldontlie', capability)).toThrow('denied');
      if (league !== 'pwhl') expect(() => requirePermission('private', league, 'pwhl', capability)).toThrow('denied');
    }
  }
  for (const capability of ['probe', 'automation', 'retention', 'modelling', 'display'] as const) {
    expect(requirePermission('private', 'nhl', 'onice', capability).credit).toContain('onice.dev');
    expect(requirePermission('private', 'nba', 'balldontlie', capability).credit).toContain('BALLDONTLIE');
    expect(requirePermission('private', 'pwhl', 'pwhl', capability).credit).toContain('HockeyTech');
  }
  for (const capability of ['automation', 'retention', 'modelling', 'display'] as const) {
    expect(() => requirePermission('private', 'nhl', 'balldontlie', capability)).toThrow('denied');
    expect(() => requirePermission('private', 'nba', 'onice', capability)).toThrow('denied');
    expect(() => requirePermission('private', 'nhl', 'pwhl', capability)).toThrow('denied');
    expect(() => requirePermission('private', 'pwhl', 'onice', capability)).toThrow('denied');
  }
  expect(requirePermission('public', 'nhl', 'onice', 'display').credit).toContain('onice.dev');
  expect(requirePermission('public', 'nba', 'balldontlie', 'display').credit).toContain('BALLDONTLIE');
  expect(requirePermission('public', 'pwhl', 'pwhl', 'display').credit).toContain('HockeyTech');
  for (const capability of ['probe', 'automation', 'retention', 'modelling'] as const) {
    expect(() => requirePermission('public', 'nhl', 'onice', capability)).toThrow('denied');
    expect(() => requirePermission('public', 'nba', 'balldontlie', capability)).toThrow('denied');
    expect(() => requirePermission('public', 'pwhl', 'pwhl', capability)).toThrow('denied');
  }
  expect(requirePermission('private', 'nfl', 'balldontlie', 'probe').capabilities).toEqual(['probe']);
  expect(() => requirePermission('private', 'nfl', 'balldontlie', 'modelling')).toThrow('denied');
});

it('requires separate database URLs and rejects fixture access in production', () => {
  expect(databaseUrl('fixture', env)).toBe(fixture);
  expect(databaseUrl('private', env)).toBe(live);
  expect(databaseUrl('public', { ...env, NODE_ENV: 'production' })).toBe(live);
  expect(() => databaseUrl('fixture', { ...env, NODE_ENV: 'production' })).toThrow('production');
  expect(() => databaseUrl('fixture', { DATABASE_URL: live })).toThrow('DATABASE_URL_FIXTURE');
  expect(() => databaseUrl('public', { DATABASE_URL_FIXTURE: fixture })).toThrow('DATABASE_URL');
  expect(() => databaseUrl('fixture', { DATABASE_URL_FIXTURE: live })).toThrow('Invalid');
  expect(() => databaseUrl('private', { DATABASE_URL: fixture })).toThrow('Invalid');
  expect(() => databaseUrl('public', { DATABASE_URL: 'not-a-url' })).toThrow('Invalid');
});

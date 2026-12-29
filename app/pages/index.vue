<script setup lang="ts">
import { launchTeams } from '../../src/domain/games';
import type { ResponseFor } from '../../src/domain/contracts';

useHead({ title: 'Minnesota game previews' });
const zone = useZone();
const route = useRoute();
const router = useRouter();
const slug = computed(() => String(route.query.team ?? ''));
const period = computed(() => String(route.query.date ?? 'week'));
const missingLogos = reactive(new Set<string>());
const periods = { today: 'Today', tomorrow: 'Tomorrow', week: 'Next 7 days' };

const { data: feed, refresh } = await useAsyncData('schedule', async () => {
  const info = await $fetch<ResponseFor<'teams'>>('/api/v1/teams');
  const today = localDay(info.generatedAt, zone.value);
  const from = period.value === 'tomorrow' ? addDays(today, 1)
    : /^\d{4}-\d\d-\d\d$/.test(period.value) ? period.value : today;
  const to = period.value === 'week' ? addDays(today, 6) : from;
  const slots = launchTeams.filter(t => !slug.value || t.slug === slug.value).map(team => ({
    ...team, id: info.teams.find(t => t.slug === team.slug)?.id,
  }));
  const [schedule, resultsRes, ...next] = await Promise.all([
    slots.length && (!slug.value || slots[0]?.id)
      ? $fetch<ResponseFor<'games'>>('/api/v1/games', { query: { from, to, tz: zone.value, teamId: slug.value ? slots[0]?.id : undefined } }).catch(() => null)
      : null,
    slots.length && (!slug.value || slots[0]?.id)
      ? $fetch<ResponseFor<'results'>>('/api/v1/results', { query: slug.value ? { teamId: slots[0]?.id } : undefined }).catch(() => null)
      : null,
    ...slots.map(t => t.id
      ? $fetch<ResponseFor<'teams/{teamId}/next'>>(`/api/v1/teams/${t.id}/next`).catch(() => null)
      : null),
  ] as const);
  // shortcut: /api/v1/results returns the latest 30 finals globally; add distinct-per-league there if an offseason team drops out.
  const lastResults = slots.flatMap(team => {
    const result = resultsRes?.results.find(r => r.league === team.league);
    if (!result) return [];
    const mnHome = result.home.name.startsWith('Minnesota ');
    const day = result.startsAt ? localDay(result.startsAt, zone.value) : result.date;
    return [{
      team,
      result,
      mnScore: mnHome ? result.homeScore : result.awayScore,
      oppScore: mnHome ? result.awayScore : result.homeScore,
      opp: mnHome ? result.away : result.home,
      venuePrefix: result.venue === 'neutral' ? 'vs' : mnHome ? 'vs' : '@',
      outcome: resultOutcome(result),
      suffix: result.finishType === 'overtime' ? 'OT' : result.finishType === 'shootout' ? 'SO' : '',
      dateLabel: relativeDay(day, today) || shortDate(day, zone.value),
      to: result.hasPreview
        ? { path: `/games/${result.league}/${result.gameId}`, query: route.query }
        : { path: '/results', query: { team: team.slug } },
    }];
  });
  const seen = new Set<string>();
  const cards = slots.flatMap((team, i) => {
    const game = next[i]?.game;
    if (game && seen.has(game.id)) return [];
    if (game) seen.add(game.id);
    const note = next[i]?.status === 'Next confirmed game' ? 'Next confirmed game'
      : game?.startsAt && localDay(game.startsAt, zone.value) > addDays(today, 6) ? 'Beyond the next 7 days' : '';
    return [{ team, game, note, status: next[i]?.status ?? 'Schedule unavailable' }];
  }).sort((a, b) => (a.game?.startsAt ?? 'Z').localeCompare(b.game?.startsAt ?? 'Z'));
  const groups: Record<string, ResponseFor<'games'>['games']> = {};
  for (const card of [...schedule?.games ?? [], ...schedule?.tbd ?? []]) {
    if (seen.has(card.id)) continue;
    const date = card.startsAt ? localDay(card.startsAt, zone.value) : card.date;
    (groups[date] ??= []).push(card);
  }
  const previews = [...cards.map(c => c.game).filter(Boolean), ...Object.values(groups).flat()];
  const sourceMap = new Map((slug.value && previews.length ? [] : info.sources).map(source => [source.label, source]));
  for (const card of previews) for (const source of card!.sources) sourceMap.set(source.label, source);
  const sources = [...sourceMap.values()];
  const nextUp = cards.find(c => c.game?.startsAt)?.game ?? null;
  const nextSummary = (() => {
    if (!nextUp?.startsAt) return null;
    const mnHome = nextUp.home.name.startsWith('Minnesota ');
    const mn = (mnHome ? nextUp.home.name : nextUp.away.name).replace('Minnesota ', '');
    const opp = (mnHome ? nextUp.away.name : nextUp.home.name).split(/\s+/).at(-1);
    const day = localDay(nextUp.startsAt, zone.value);
    const when = relativeDay(day, today) || shortDate(day, zone.value);
    return {
      league: nextUp.league,
      text: `${mn} ${mnHome ? 'vs' : 'at'} ${opp}`,
      time: `${when}, ${stamp(nextUp.startsAt, zone.value, true)}`,
    };
  })();
  const stale = info.leagueStates.filter(s => s.coverage !== 'ready');
  const live = sources.some(source => source.label !== 'Synthetic example');
  return {
    cards, groups, lastResults, today, info, failed: !schedule, sources, nextSummary, stale, live,
  };
}, { watch: [zone, slug, period] });

function filter(key: 'team' | 'date', value: string) {
  router.push({ query: { ...route.query, [key]: value && value !== 'week' ? value : undefined } });
}
function isoDay(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function disabledDate(d: Date) {
  if (!feed.value) return false;
  const day = isoDay(d);
  return day < feed.value.today || day > addDays(feed.value.today, 13);
}
useScheduleRefresh(() => feed.value?.cards[0]?.game?.startsAt, () => refresh());
</script>

<template>
  <section v-if="feed?.lastResults.length" class="scoreboard" aria-label="Latest results">
    <div class="section-meta">
      <span class="section-kicker">Latest results</span>
      <NuxtLink class="text-link" :to="{ path: '/results', query: slug ? { team: slug } : undefined }">
        All results <span aria-hidden="true">→</span>
      </NuxtLink>
    </div>
    <div class="score-grid" :class="{ single: feed.lastResults.length === 1 }">
      <NuxtLink
        v-for="item in feed.lastResults"
        :key="item.team.slug"
        class="score-item"
        :class="item.team.league"
        :to="item.to"
      >
        <div class="score-top">
          <img
            v-if="!missingLogos.has(item.team.league)"
            class="score-crest"
            :src="teamLogo(item.team.league, 'MIN')"
            alt=""
            @error="missingLogos.add(item.team.league)"
          >
          <span v-else class="sched-crest-fallback" aria-hidden="true">MIN</span>
          <span class="score-team">{{ item.team.name.slice(10) }}</span>
          <span class="score-date">{{ item.dateLabel }}</span>
        </div>
        <div class="score-bottom">
          <strong class="score-num">{{ item.mnScore }}–{{ item.oppScore }}<span v-if="item.suffix" class="score-ot">{{ item.suffix }}</span></strong>
          <span class="score-opp">{{ item.venuePrefix }} {{ item.opp.abbr }}</span>
          <span
            class="score-outcome"
            :class="item.outcome.toLowerCase()"
            :title="outcomeLabel(item.outcome)"
            :aria-label="outcomeLabel(item.outcome)"
          >{{ item.outcome }}</span>
        </div>
      </NuxtLink>
    </div>
  </section>

  <header class="page-head">
    <div class="head-copy">
      <h1>Minnesota matchups</h1>
      <p v-if="feed" class="page-deck">
        <template v-if="feed.nextSummary">
          Next up:
          <strong :class="feed.nextSummary.league" class="deck-team">{{ feed.nextSummary.text }}</strong>
          · {{ feed.nextSummary.time }}
          <span class="deck-sep" aria-hidden="true">—</span>
        </template>
        <span>Experimental Elo forecasts</span>
      </p>
    </div>
  </header>

  <div class="tab-bar" aria-label="Team filter" role="group">
    <button type="button" class="tab-btn" :aria-pressed="!slug" @click="filter('team', '')">All Minnesota</button>
    <button
      v-for="team in launchTeams"
      :key="team.slug"
      type="button"
      class="tab-btn"
      :class="team.league"
      :aria-pressed="slug === team.slug"
      @click="filter('team', team.slug)"
    >{{ team.name.slice(10) }}</button>
  </div>

  <template v-if="feed">
    <ElAlert v-if="feed.stale.length" type="warning" show-icon :closable="false" class="stale-alert">
      <template v-for="(s, i) in feed.stale" :key="s.league">
        <template v-if="i"> · </template>
        {{ s.league.toUpperCase() }} schedule {{ s.coverage }}
        <template v-if="s.checkedAt"> (checked {{ stamp(s.checkedAt, zone) }}, {{ stamp(s.checkedAt, zone, true) }})</template>
      </template>
    </ElAlert>

    <section class="matchup-list" aria-label="Next matchups">
      <template v-for="slot in feed.cards" :key="slot.team.slug">
        <GameCard v-if="slot.game" :game="slot.game" :note="slot.note" :today="feed.today" featured/>
        <div v-else class="panel empty-slot"><h2>{{ slot.team.name }}</h2><p>{{ slot.status }}</p></div>
      </template>
    </section>

    <p v-if="!feed.cards.length" class="empty">Unknown team. <NuxtLink to="/">Show all Minnesota games</NuxtLink></p>

    <section class="upcoming-section">
      <div class="upcoming-head">
        <div>
          <h2>More upcoming games</h2>
          <p class="section-sub">Previews open after each team’s next game</p>
        </div>
        <div class="date-controls">
          <div class="date-tabs" role="group" aria-label="Date range">
            <button
              v-for="(label, value) in periods"
              :key="value"
              type="button"
              class="date-btn"
              :aria-pressed="period === value"
              @click="filter('date', value)"
            >{{ label }}</button>
          </div>
          <ElDatePicker
            class="date-picker"
            :class="{ active: period.includes('-') }"
            type="date"
            aria-label="Choose a date"
            placeholder="Choose a date"
            :model-value="period.includes('-') ? period : ''"
            :format="isEuropeanZone(zone) ? 'D.M.YYYY' : 'MMM D, YYYY'"
            value-format="YYYY-MM-DD"
            :default-value="new Date(`${feed.today}T00:00:00`)"
            :disabled-date="disabledDate"
            @update:model-value="filter('date', $event ?? '')"
          />
        </div>
      </div>

      <p v-if="feed.failed" class="empty">Schedule unavailable</p>
      <p v-else-if="!Object.keys(feed.groups).length" class="empty">No other games in this period.</p>
      <template v-for="date in Object.keys(feed.groups).sort()" :key="date">
        <h3 class="date-group-head">{{ formatGroupDate(date, feed.today, zone) }}</h3>
        <div class="sched-table">
          <GameCard v-for="game in feed.groups[date]" :key="game.id" :game="game" hide-date/>
        </div>
      </template>
    </section>
  </template>
  <p v-else class="empty" role="status">Schedule unavailable. <ElButton type="primary" @click="refresh()">Retry</ElButton></p>
  <SiteFooter :sources="feed?.sources" :updated-at="feed?.info.generatedAt" :live="feed?.live" />
</template>

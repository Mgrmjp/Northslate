<script setup lang="ts">
import { launchTeams } from '../../src/domain/games';
import type { ResponseFor } from '../../src/domain/contracts';

useHead({ title: 'Minnesota results' });
const zone = useZone();
const route = useRoute();
const router = useRouter();
const slug = computed(() => String(route.query.team ?? ''));
const missing = reactive(new Set<string>());
const featuredTeam = (league: string, name: string) => launchTeams.find(t => t.league === league && t.name === name);

const { data: feed, refresh } = await useAsyncData('results', async () => {
  const info = await $fetch<ResponseFor<'teams'>>('/api/v1/teams');
  const today = localDay(info.generatedAt, zone.value);
  const selected = slug.value ? info.teams.find(t => t.slug === slug.value) : null;
  if (slug.value && !selected) {
    const live = info.sources.some(s => s.label !== 'Synthetic example');
    return {
      groups: {} as Record<string, ResponseFor<'results'>['results']>,
      today, info, unknown: true, sources: info.sources, live,
    };
  }
  const res = await $fetch<ResponseFor<'results'>>('/api/v1/results', {
    query: selected ? { teamId: selected.id } : undefined,
  });
  const groups: Record<string, ResponseFor<'results'>['results']> = {};
  for (const r of res.results) {
    const day = r.startsAt ? localDay(r.startsAt, zone.value) : r.date;
    (groups[day] ??= []).push(r);
  }
  const live = res.sources.some(s => s.label !== 'Synthetic example');
  return {
    groups, today, info, unknown: false, sources: res.sources, live,
  };
}, { watch: [zone, slug] });

function filter(team: string) {
  router.push({ query: { ...route.query, team: team || undefined } });
}

function finishTag(finishType: string | null) {
  if (!finishType || finishType === 'regulation') return 'Final';
  if (finishType === 'overtime') return 'Final · OT';
  if (finishType === 'shootout') return 'Final · SO';
  return `Final · ${finishType}`;
}
</script>

<template>
  <header class="page-head">
    <div class="head-copy">
      <h1>Minnesota results</h1>
      <p class="page-deck">Completed regular-season finals across NHL, NBA, NFL and PWHL</p>
    </div>
  </header>

  <div class="tab-bar" aria-label="Team filter" role="group">
    <button type="button" class="tab-btn" :aria-pressed="!slug" @click="filter('')">All Minnesota</button>
    <button
      v-for="team in launchTeams"
      :key="team.slug"
      type="button"
      class="tab-btn"
      :class="team.league"
      :aria-pressed="slug === team.slug"
      @click="filter(team.slug)"
    >{{ team.name.slice(10) }}</button>
  </div>

  <template v-if="feed">
    <p v-if="feed.unknown" class="empty">Unknown team. <NuxtLink to="/results">Show all Minnesota results</NuxtLink></p>
    <p v-else-if="!Object.keys(feed.groups).length" class="empty">No completed games recorded yet.</p>
    <section v-else class="results-list">
      <div v-for="date in Object.keys(feed.groups).sort().reverse()" :key="date" class="day-group">
        <h3 class="date-group-head">{{ formatGroupDate(date, feed.today, zone) }}</h3>
        <div class="sched-table">
          <div v-for="r in feed.groups[date]" :key="r.gameId" class="result-row" :class="r.league">
            <div class="result-meta">
              <LeagueMark :league="r.league" />
              <span class="status-tag">{{ finishTag(r.finishType) }}</span>
            </div>
            <div class="result-teams">
              <div
                v-for="side in (['away', 'home'] as const)"
                :key="side"
                class="result-side"
                :class="{
                  winner: (side === 'home' ? r.homeScore > r.awayScore : r.awayScore > r.homeScore),
                  featured: Boolean(featuredTeam(r.league, r[side].name)),
                }"
              >
                <img
                  v-if="!missing.has(`${r.league}:${r[side].abbr}`)"
                  class="sched-crest"
                  :src="teamLogo(r.league, r[side].abbr)"
                  alt=""
                  @error="missing.add(`${r.league}:${r[side].abbr}`)"
                >
                <span v-else class="sched-crest-fallback" aria-hidden="true">{{ r[side].abbr }}</span>
                <span class="result-team-name">{{ r[side].name.replace('Minnesota ', '') }}</span>
                <span class="side-tag">
                  <VenueIcon :kind="r.venue === 'neutral' ? 'neutral' : side === 'home' ? 'home' : 'road'" :label="r.venue === 'neutral' ? 'Neutral' : side === 'home' ? 'Home' : 'Away'" />
                </span>
                <strong class="result-score">{{ side === 'home' ? r.homeScore : r.awayScore }}</strong>
              </div>
            </div>
            <div class="result-end">
              <span
                class="score-outcome"
                :class="resultOutcome(r).toLowerCase()"
                :title="outcomeLabel(resultOutcome(r))"
                :aria-label="outcomeLabel(resultOutcome(r))"
              >{{ resultOutcome(r) }}</span>
              <NuxtLink v-if="r.hasPreview" class="text-link" :to="{ path: `/games/${r.league}/${r.gameId}`, query: route.query }">
                Preview <span aria-hidden="true">↗</span>
              </NuxtLink>
            </div>
          </div>
        </div>
      </div>
    </section>
  </template>
  <p v-else class="empty" role="status">Results unavailable. <ElButton type="primary" @click="refresh()">Retry</ElButton></p>
  <SiteFooter :sources="feed?.sources" :updated-at="feed?.info.generatedAt" :live="feed?.live" />
</template>

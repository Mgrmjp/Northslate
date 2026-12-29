<script setup lang="ts">
import type { ResponseFor } from '../../../../src/domain/contracts';
const route = useRoute();
const zone = useZone();
const id = String(route.params.id);
const { data: game, error, refresh } = await useAsyncData(`preview-${id}`, () =>
  $fetch<ResponseFor<'games/{gameId}'>>(`/api/v1/games/${encodeURIComponent(id)}`));
if (!game.value || game.value.league !== route.params.league) {
  throw createError({ statusCode: error.value?.statusCode ?? 404, statusMessage: 'Preview unavailable' });
}
useHead({ title: `${game.value.away.name} at ${game.value.home.name}` });
const copied = ref('');
async function share() {
  try {
    await navigator.clipboard.writeText(window.location.href);
    copied.value = 'Link copied';
  } catch { copied.value = 'Copy the address from your browser.'; }
}
const metrics: Record<string,string> = { points: 'points', receivingYards: 'receiving yards', passingYards: 'passing yards', rushingYards: 'rushing yards' };
const live = computed(() => game.value?.sources.some(source => source.label !== 'Synthetic example') ?? false);
const spot = computed(() => game.value?.spotlight ?? null);
const spotGlossary = computed(() => (spot.value && game.value ? spotlightGlossary(spot.value, game.value.league) : []));
const spotMissing = ref(false);
const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]!.toUpperCase()).join('');
const oppClub = computed(() => {
  if (!game.value || !spot.value) return null;
  return game.value.away.abbr === spot.value.opponentAbbr ? game.value.away : game.value.home;
});
const minSide = computed<'home' | 'away' | null>(() => {
  if (!game.value) return null;
  if (game.value.home.name.startsWith('Minnesota ')) return 'home';
  if (game.value.away.name.startsWith('Minnesota ')) return 'away';
  return null;
});
useScheduleRefresh(() => game.value?.startsAt, () => refresh());
</script>

<template>
  <article v-if="game" :key="game.revision" class="detail preview" :class="game.league">
    <div class="page-head">
      <NuxtLink :to="{ path: '/', query: route.query }">← Schedule</NuxtLink>
      <div><span role="status">{{ copied }}</span> <ElButton @click="share">
        <template #icon><ElIconCopyDocument /></template>Copy link
      </ElButton></div>
    </div>
    <div class="eyebrow"><LeagueMark :league="game.league" /> · {{ game.historical ? 'Historical preview' : 'Regular season' }} · {{ live ? 'Live preview' : 'Demo data' }}</div>
    <h1><span :class="{ featured: game.away.name.startsWith('Minnesota ') }">{{ game.away.name }}</span>
      <em> at </em><span :class="{ featured: game.home.name.startsWith('Minnesota ') }">{{ game.home.name }}</span></h1>
    <p><time v-if="game.startsAt" :datetime="game.startsAt">{{ stamp(game.startsAt, zone) }} · {{ stamp(game.startsAt, zone, true) }} {{ zone }}</time>
      <span v-else>{{ formatDate(game.date, zone) }} · TBD</span>{{ game.venue === 'neutral' ? ' · Neutral site' : '' }}</p>
    <div class="estimate">
      <Chances :game="game"/>
      <div v-if="game.forecast">
        <h2>Why this estimate?</h2>
        <p>{{ game.away.abbr }} rating {{ game.forecast.awayRating.toFixed(1) }} · {{ game.home.abbr }} rating {{ game.forecast.homeRating.toFixed(1) }}.
          {{ game.forecast.bonus ? `Net venue and rest adjustment: ${game.forecast.bonus > 0 ? `+${game.forecast.bonus}` : game.forecast.bonus} points to ${game.home.abbr}.` : `No venue or rest adjustment.` }}
          Lineups, injuries and travel are excluded.
        </p>
        <small>Experimental · <time :datetime="game.updatedAt">{{ stamp(game.updatedAt, zone) }} {{ stamp(game.updatedAt, zone, true) }}</time> ·
          <template v-for="source in game.sources" :key="source.label">
            <a v-if="source.url" :href="source.url" target="_blank" rel="noopener">{{ source.label }}</a>
            <span v-else>{{ source.label }}</span>
          </template> / Elo</small>
      </div>
    </div>
    <h2>Players to watch</h2>
    <section v-if="spot" class="spotlight-panel">
      <div class="spot-photo" aria-hidden="true">
        <img
          v-if="spot.headshotUrl && !spotMissing"
          :src="spot.headshotUrl"
          :alt="spot.name"
          referrerpolicy="no-referrer"
          @error="spotMissing = true"
        >
        <span v-else class="spot-initials">{{ initials(spot.name) }}</span>
      </div>
      <div class="spot-detail">
        <span class="spot-eyebrow">
          {{ spot.scope === 'vs_opponent'
            ? `Top vs ${oppClub?.name ?? spot.opponentAbbr} · ${spot.games} games (${spot.seasonSpan})`
            : `Season advanced-stat leader · Limited history vs ${oppClub?.name ?? spot.opponentAbbr} (${spot.games} meetings)` }}
        </span>
        <h3>
          {{ spot.name }}
          <small v-if="spot.position || spot.jersey">{{ [spot.position, spot.jersey ? `#${spot.jersey}` : ''].filter(Boolean).join(' · ') }}</small>
        </h3>
        <p class="spot-blurb">{{ spot.blurb }}</p>
        <div class="spot-grid">
          <div class="spot-cell primary">
            <span class="spot-val">{{ spot.primary.value }}</span>
            <span class="spot-lbl" :title="metricExplanation(spot.primary.label, game.league) ?? undefined">{{ spot.primary.label }} vs {{ spot.opponentAbbr }}</span>
          </div>
          <div v-if="spot.baseline" class="spot-cell">
            <span class="spot-val">{{ spot.baseline.value }}</span>
            <span class="spot-lbl">vs other teams</span>
            <span class="spot-delta-sub">{{ spot.baseline.delta }}</span>
          </div>
          <div v-for="m in spot.secondary" :key="m.label" class="spot-cell">
            <span class="spot-val">{{ m.value }}</span>
            <span class="spot-lbl" :title="metricExplanation(m.label, game.league) ?? undefined">{{ m.label }}</span>
          </div>
        </div>
        <details v-if="spotGlossary.length">
          <summary>Stat definitions</summary>
          <ul class="spot-glossary">
            <li v-for="g in spotGlossary" :key="g.label"><strong>{{ g.label }}</strong> — {{ g.text }}</li>
          </ul>
        </details>
        <small class="spot-source">Ranked among active healthy players (excludes Out/IR/questionable) across up to 5 regular seasons · Data: {{ spot.sourceLabel }}.</small>
      </div>
    </section>
    <p v-if="!spot && !game.players.length">Not enough head-to-head meetings between these teams yet to highlight a player matchup.</p>
    <div v-if="game.players.length" class="halves">
      <section v-for="p in game.players" :key="p.playerId">
        <div>
          <small>{{ p.rosterBasis === 'recent' ? 'Recently played for' : 'Active roster ·' }} {{ p.teamId === game.home.id ? game.home.name : game.away.name }}</small>
          <h3>{{ p.name }}</h3>
          <p>{{ p.opponentSum }} {{ metrics[p.metric] }} in {{ p.opponentCount }} games against {{ p.opponentId === game.home.id ? game.home.name : game.away.name }}.</p>
          <div class="numbers">
            <span><b>{{ p.opponentMean.toFixed(2) }}</b> vs opponent · {{ p.opponentCount }}</span>
            <span><b>{{ p.otherMean.toFixed(2) }}</b> vs others · {{ p.otherCount }}</span>
          </div>
          <small>{{ metrics[p.metric] }} · {{ p.qualifyingCondition }}</small>
        </div>
        <div>
          <small>{{ formatDate(p.windowStart.slice(0,10), zone) }} to {{ formatDate(p.windowEnd.slice(0,10), zone) }} · Last meeting {{ formatDate(p.lastMeetingAt.slice(0,10), zone) }}</small>
          <FactRows :game-id="game.id" :fact-id="p.factId" :revision="game.revision" :label="`Show ${p.opponentCount} meetings`" :limit="p.opponentCount"/>
          <FactRows :game-id="game.id" :fact-id="p.factId" :revision="game.revision" label="All comparison games"/>
        </div>
      </section>
      <template v-for="side in (['home','away'] as const)" :key="side">
        <small v-if="game.playerCoverage[side] !== 'qualified' && !(spot && side === minSide)" class="coverage">
          {{ game[side].name }}: {{ game.playerCoverage[side] === 'unavailable' ? 'Player history unavailable.' : 'No player stands out over enough meetings.' }}
        </small>
      </template>
    </div>
    <p><small>Past performance only. Rosters do not confirm a starting lineup.</small></p>
    <template v-if="game.stories.length">
      <h2>Did you know?</h2>
      <div class="stories">
        <FactRows v-for="s in game.stories" :key="s.factId" :game-id="game.id" :fact-id="s.factId" :revision="game.revision"
          :label="(() => { const f = formatHeadline(s.headline, zone); return f.meta ? `${f.text.replace(/\.$/, '')} (${f.meta}).` : f.text; })()"/>
      </div>
    </template>
    <h2>Recent results</h2>
    <div class="grid">
      <section v-for="side in (['away','home','meetings'] as const)" :key="side">
        <h3>{{ side === 'meetings' ? 'Head to head' : game[side].name }}
          <small v-if="side !== 'meetings' && game[side].standing" class="standing-meta">#{{ game[side].standing.rank }} · {{ game[side].standing.record }}</small>
        </h3>
        <ul class="results">
          <li v-for="r in side === 'meetings' ? game.meetings : game.form[side]" :key="r.gameId">
            <time :datetime="r.date">{{ formatDate(r.date, zone) }}</time>
            <span>{{ r.away.abbr }} {{ r.venue === 'neutral' ? 'vs' : '@' }} {{ r.home.abbr }}</span>
            <b>{{ r.awayScore }}–{{ r.homeScore }}
              <template v-if="side !== 'meetings'">
                <span
                  class="score-outcome"
                  :class="sideOutcome(game.league, game[side].id, r).toLowerCase()"
                  :title="outcomeLabel(sideOutcome(game.league, game[side].id, r))"
                  :aria-label="outcomeLabel(sideOutcome(game.league, game[side].id, r))"
                >{{ sideOutcome(game.league, game[side].id, r) }}</span>
              </template>
              <span v-if="r.finishType === 'shootout'" class="results-finish">SO</span>
              <span v-else-if="r.finishType === 'overtime' && (side === 'meetings' || sideOutcome(game.league, game[side].id, r) !== 'OTL')" class="results-finish">OT</span>
              <span v-else-if="r.finishType && r.finishType !== 'regulation' && r.finishType !== 'overtime'" class="results-finish">{{ r.finishType }}</span>
            </b>
          </li>
        </ul>
      </section>
    </div>
  </article>
  <SiteFooter :sources="game?.sources" :updated-at="game?.updatedAt" :live="live" />
</template>

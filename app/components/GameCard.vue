<script setup lang="ts">
import { NuxtLink } from '#components';
import { launchTeams } from '../../src/domain/games';
import type { ResponseFor } from '../../src/domain/contracts';

const props = defineProps<{
  game: ResponseFor<'games'>['games'][number];
  note?: string;
  today?: string;
  hideDate?: boolean;
  featured?: boolean;
}>();
const zone = useZone();
const route = useRoute();
const missing = reactive(new Set<string>());
const hasPreview = computed(() => props.game.revision > 0 && !props.game.flags.includes('upcoming'));
const showFeature = computed(() => Boolean(props.featured) || hasPreview.value);
const isFeatured = (name: string) => launchTeams.some(t => t.league === props.game.league && t.name === name);
const featuredAway = computed(() => isFeatured(props.game.away.name));
const dateText = computed(() => {
  if (!props.game.startsAt) return formatDate(props.game.date, zone.value);
  const formatted = stamp(props.game.startsAt, zone.value);
  const rel = props.today ? relativeDay(localDay(props.game.startsAt, zone.value), props.today) : '';
  return rel ? `${rel} · ${formatted}` : formatted;
});
const odds = computed(() => {
  const f = props.game.forecast;
  if (!hasPreview.value || !f) return null;
  const home = Math.round(f.home * 100);
  const away = props.game.league === 'nfl' ? Math.round(f.away * 100) : 100 - home;
  const tie = f.tie > 0 ? (f.tie * 100).toFixed(1) : null;
  return {
    home, away, tie,
    barAway: f.away * 100,
    barTie: f.tie * 100,
    barHome: f.home * 100,
  };
});
const insight = computed(() => {
  if (!hasPreview.value) return null;
  if (props.game.headline) {
    const f = formatHeadline(props.game.headline, zone.value);
    return {
      kicker: f.kicker,
      text: f.meta ? `${f.text.replace(/\.$/, '')} (${f.meta}).` : f.text,
    };
  }
  return props.note ? { kicker: 'Note', text: props.note } : null;
});
const role = (side: 'home' | 'away') => props.game.venue === 'neutral' ? 'Neutral' : side === 'home' ? 'Home' : 'Away';
const shortRecord = (rec?: string) => rec?.split(' · ')[0] ?? '';
const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]!.toUpperCase()).join('');
const spot = computed(() => hasPreview.value ? props.game.spotlight ?? null : null);
const mnVenue = computed(() => props.game.venue === 'neutral' ? 'Neutral' : featuredAway.value ? 'Road' : 'Home');
const mnVenueKind = computed<'home' | 'road' | 'neutral'>(() =>
  props.game.venue === 'neutral' ? 'neutral' : featuredAway.value ? 'road' : 'home');
const ariaLabel = computed(() => {
  if (!hasPreview.value) return undefined;
  const matchup = `${props.game.away.name} ${props.game.venue === 'neutral' ? 'vs' : 'at'} ${props.game.home.name}`;
  return `Open preview for ${matchup}`;
});
</script>

<template>
  <component
    :is="hasPreview ? NuxtLink : 'div'"
    v-if="showFeature"
    class="card matchup-card"
    :class="game.league"
    :to="hasPreview ? { path: `/games/${game.league}/${game.id}`, query: route.query } : undefined"
    :aria-label="ariaLabel"
  >
    <div class="card-bg" aria-hidden="true">
      <img
        v-if="!missing.has(`bg:${game.league}`)"
        class="crest-bg"
        :src="teamLogo(game.league, 'MIN')"
        alt=""
        @error="missing.add(`bg:${game.league}`)"
      >
    </div>
    <LeagueMark :league="game.league" />

    <div class="kickoff">
      <div class="kickoff-top">
        <span class="kickoff-time">{{ game.startsAt ? stamp(game.startsAt, zone, true) : 'TBD' }}</span>
        <span class="kickoff-sep" aria-hidden="true">·</span>
        <time v-if="game.startsAt" class="kickoff-date" :datetime="game.startsAt">{{ dateText }}</time>
        <span v-else class="kickoff-date">{{ dateText }}</span>
      </div>
    </div>

    <div class="matchup-block">
      <div class="matchup-rows">
        <div
          v-for="side in (['away', 'home'] as const)"
          :key="side"
          class="team-row"
          :class="{ featured: side === 'away' ? featuredAway : !featuredAway }"
        >
          <img
            v-if="!missing.has(game[side].abbr)"
            class="team-crest"
            :src="teamLogo(game.league, game[side].abbr)"
            alt=""
            @error="missing.add(game[side].abbr)"
          >
          <span v-else class="team-crest-fallback" aria-hidden="true">{{ game[side].abbr }}</span>
          <span class="team-role">
            <VenueIcon :kind="game.venue === 'neutral' ? 'neutral' : side === 'home' ? 'home' : 'road'" :label="role(side)" />
          </span>
          <span class="team-name">{{ game[side].name.replace('Minnesota ', '') }}</span>
          <span
            v-if="game[side].standing"
            class="team-rank"
            :title="`#${game[side].standing.rank} of ${game[side].standing.teams} in ${game.league.toUpperCase()} (${game[side].standing.record})`"
          >#{{ game[side].standing.rank }}</span>
          <span v-if="odds" class="mob-prob" :class="{ featured: side === 'away' ? featuredAway : !featuredAway }">
            {{ side === 'away' ? odds.away : odds.home }}%
          </span>
        </div>
      </div>
      <p v-if="insight" class="card-insight">
        <span class="insight-kicker">{{ insight.kicker }}</span> — {{ insight.text }}
      </p>
    </div>

    <div class="prob-block">
      <template v-if="odds">
        <div class="prob-teams">
          <span class="prob-side" :class="{ featured: featuredAway }">
            <span class="prob-abbr">{{ game.away.abbr }}</span>
            <strong class="prob-pct">{{ odds.away }}%</strong>
          </span>
          <span class="prob-side right" :class="{ featured: !featuredAway }">
            <span class="prob-abbr">{{ game.home.abbr }}</span>
            <strong class="prob-pct">{{ odds.home }}%</strong>
          </span>
        </div>
        <div class="prob-bar" :class="{ 'featured-away': featuredAway }" aria-hidden="true">
          <i class="seg-away" :style="{ width: odds.barAway + '%' }"/>
          <i v-if="odds.barTie > 0" class="seg-tie" :style="{ width: odds.barTie + '%' }"/>
          <i class="seg-home" :style="{ width: odds.barHome + '%' }"/>
        </div>
        <div class="prob-foot">
          <span>Experimental Elo<template v-if="odds.tie"> · Tie {{ odds.tie }}%</template></span>
          <span v-if="hasPreview" class="preview-cue">Preview <span aria-hidden="true">→</span></span>
        </div>
      </template>
      <span v-else class="pending-note">{{ hasPreview ? 'Forecast unavailable' : 'Preview pending' }}</span>
      <div v-if="spot" class="card-spotlight">
        <span class="spot-avatar" aria-hidden="true">
          <img
            v-if="spot.headshotUrl && !missing.has(`spot:${spot.playerId}`)"
            :src="spot.headshotUrl"
            alt=""
            referrerpolicy="no-referrer"
            loading="lazy"
            @error="missing.add(`spot:${spot.playerId}`)"
          >
          <span v-else class="spot-initials">{{ initials(spot.name) }}</span>
        </span>
        <div class="spot-body">
          <span class="spot-kicker">Top vs {{ spot.opponentAbbr }} · {{ spot.games }} games</span>
          <div class="spot-name-row">
            <span class="spot-name">{{ spot.name }}</span>
            <span v-if="spot.position" class="spot-pos">{{ spot.position }}</span>
          </div>
          <div class="spot-stats">
            <strong class="spot-primary" :title="metricExplanation(spot.primary.label, game.league) ?? undefined">{{ spot.primary.value }} <em>{{ spot.primary.label }}</em></strong>
            <template v-if="spot.baseline">
              <span class="spot-sep" aria-hidden="true">·</span>
              <span class="spot-delta" :title="`Compared to ${spot.baseline.value} vs other teams`">{{ spot.baseline.delta }}</span>
            </template>
            <template v-else-if="spot.secondary[0]">
              <span class="spot-sep" aria-hidden="true">·</span>
              <span class="spot-sec" :title="metricExplanation(spot.secondary[0].label, game.league) ?? undefined">{{ spot.secondary[0].value }} {{ spot.secondary[0].label }}</span>
            </template>
          </div>
        </div>
      </div>
    </div>
  </component>

  <div v-else class="card sched-row" :class="game.league">
    <div class="sched-time">
      <time v-if="game.startsAt" :datetime="game.startsAt">{{ stamp(game.startsAt, zone, true) }}</time>
      <span v-else>TBD</span>
      <span v-if="!hideDate" class="sched-date">{{ dateText }}</span>
    </div>
    <LeagueMark :league="game.league" />
    <div class="sched-team away" :class="{ featured: featuredAway }">
      <span
        v-if="game.away.standing"
        class="sched-meta"
        :title="`#${game.away.standing.rank} of ${game.away.standing.teams} in ${game.league.toUpperCase()} (${game.away.standing.record})`"
      >
        <span class="sched-rank">#{{ game.away.standing.rank }}</span>
        <span class="sched-rec">{{ shortRecord(game.away.standing.record) }}</span>
      </span>
      <span class="sched-name"><span class="sr">Away: </span>{{ game.away.name.replace('Minnesota ', '') }}</span>
      <img
        v-if="!missing.has(game.away.abbr)"
        class="sched-crest"
        :src="teamLogo(game.league, game.away.abbr)"
        alt=""
        @error="missing.add(game.away.abbr)"
      >
      <span v-else class="sched-crest-fallback" aria-hidden="true">{{ game.away.abbr }}</span>
    </div>
    <span class="sched-at" aria-hidden="true">{{ game.venue === 'neutral' ? 'vs' : '@' }}</span>
    <div class="sched-team home" :class="{ featured: !featuredAway }">
      <img
        v-if="!missing.has(game.home.abbr)"
        class="sched-crest"
        :src="teamLogo(game.league, game.home.abbr)"
        alt=""
        @error="missing.add(game.home.abbr)"
      >
      <span v-else class="sched-crest-fallback" aria-hidden="true">{{ game.home.abbr }}</span>
      <span class="sched-name"><span class="sr">Home: </span>{{ game.home.name.replace('Minnesota ', '') }}</span>
      <span
        v-if="game.home.standing"
        class="sched-meta"
        :title="`#${game.home.standing.rank} of ${game.home.standing.teams} in ${game.league.toUpperCase()} (${game.home.standing.record})`"
      >
        <span class="sched-rec">{{ shortRecord(game.home.standing.record) }}</span>
        <span class="sched-rank">#{{ game.home.standing.rank }}</span>
      </span>
    </div>
    <span class="sched-venue" :class="{ home: mnVenue === 'Home' }">
      <VenueIcon :kind="mnVenueKind" :label="mnVenue === 'Home' ? 'Home game' : mnVenue === 'Road' ? 'Road game' : 'Neutral site'" />
    </span>
  </div>
</template>

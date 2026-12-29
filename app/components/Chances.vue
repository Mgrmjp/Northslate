<script setup lang="ts">
import { displayPercentages, percentageLabel } from '../../src/domain/forecast';
import { launchTeams } from '../../src/domain/games';
import type { ResponseFor } from '../../src/domain/contracts';
const props = withDefaults(defineProps<{ game: ResponseFor<'games'>['games'][number]; showForecast?: boolean }>(), { showForecast: true });
const missing = reactive(new Set<string>());
const featuredTeam = (name: string) => launchTeams.find(t => t.league === props.game.league && t.name === name);
const featuredAway = computed(() => Boolean(featuredTeam(props.game.away.name)));
const percentages = computed(() => props.showForecast && props.game.forecast && displayPercentages(props.game.league, props.game.forecast));
function label(side: 'home' | 'away' | 'tie') {
  return percentageLabel(props.game.league, percentages.value![side], props.game.forecast![side]);
}
function role(side: 'home' | 'away') {
  if (props.game.venue === 'neutral') return 'Neutral';
  return side === 'home' ? 'Home' : 'Away';
}
</script>

<template>
  <div class="chances" :class="{ 'featured-away': featuredAway }">
    <div v-for="side in (['away','home'] as const)" :key="side" class="team-line" :class="side">
      <img
        v-if="!missing.has(game[side].abbr)"
        class="detail-crest"
        :src="teamLogo(game.league, game[side].abbr)"
        alt=""
        @error="missing.add(game[side].abbr)"
      >
      <span v-else class="team-crest-fallback" aria-hidden="true">{{ game[side].abbr }}</span>
      <span class="team-name">{{ game[side].name.replace('Minnesota ', '') }}</span>
      <span class="side-tag">
        <VenueIcon :kind="game.venue === 'neutral' ? 'neutral' : side === 'home' ? 'home' : 'road'" :label="role(side)" />
      </span>
      <strong v-if="percentages">{{ label(side) }}</strong>
    </div>
    <template v-if="percentages">
      <div class="prob-bar" :class="{ 'featured-away': featuredAway }" aria-hidden="true">
        <i class="seg-away" :style="{ width: percentages.away + '%' }"/>
        <i v-if="percentages.tie > 0" class="seg-tie" :style="{ width: percentages.tie + '%' }"/>
        <i class="seg-home" :style="{ width: percentages.home + '%' }"/>
      </div>
      <div class="caption">
        <span>{{ percentages.home === percentages.away ? 'Even matchup · Experimental Elo' : 'Experimental Elo' }}</span>
        <span v-if="game.league === 'nfl'" :aria-label="`Tie ${game.forecast!.tie * 100}%`">Tie {{ label('tie') }}</span>
      </div>
    </template>
    <small v-else-if="showForecast">Forecast unavailable</small>
  </div>
</template>

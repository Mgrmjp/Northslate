<script setup lang="ts">
import type { ResponseFor } from '../../src/domain/contracts';
const props = defineProps<{ gameId: string; revision: number; factId: string; label: string; limit?: number }>();
const zone = useZone();
const fact = ref<ResponseFor<'games/{gameId}/evidence/{factId}'>>();
const problem = ref('');
const busy = ref(false);
async function load() {
  if (busy.value || (fact.value && !fact.value.nextCursor)) return;
  busy.value = true;
  try {
    const result = await $fetch<ResponseFor<'games/{gameId}/evidence/{factId}'>>(
      `/api/v1/games/${props.gameId}/evidence/${props.factId}`,
      { query: { revision: props.revision, cursor: fact.value?.nextCursor } });
    result.rows = [...fact.value?.rows ?? [], ...result.rows];
    fact.value = result;
    problem.value = '';
  } catch {
    problem.value = 'Evidence unavailable or updated. Reload this preview.';
  } finally { busy.value = false; }
}
</script>

<template>
  <details @toggle="($event.target as HTMLDetailsElement).open && !fact && load()">
    <summary>{{ label }}</summary>
    <p v-if="problem" role="alert">{{ problem }}</p>
    <template v-if="fact">
      <ul class="results">
        <li v-for="(row, i) in (fact.rows.slice(0,limit) as any[])" :key="i">
          <time :datetime="row.date">{{ formatDate(row.date, zone) }}</time>
          <template v-if="row.team"><span>{{ row.team.abbr }} vs {{ row.opponent.abbr }}</span><b>{{ row.value }}</b></template>
          <template v-else-if="row.line"><span>{{ row.line.position }}</span>
            <b>{{ row.line.points ?? row.line.goals ?? row.line.receivingYards ?? row.line.rushingYards ?? row.line.passingYards }}
              <template v-if="row.line.assists != null"> · {{ row.line.assists }} AST</template>
              <template v-if="row.line.rebounds != null"> · {{ row.line.rebounds }} REB</template>
            </b>
          </template>
          <template v-else-if="row.home"><span>{{ row.away.abbr }} at {{ row.home.abbr }}</span><b>{{ row.awayScore }}–{{ row.homeScore }}</b></template>
          <template v-else>{{ row.scheduled ? 'Scheduled' : 'Final' }}</template>
        </li>
      </ul>
      <ElButton v-if="!limit && fact.nextCursor" type="primary" text :loading="busy" @click="load">More games</ElButton>
      <small>{{ fact.sources[0]?.label }} · Preview revision {{ revision }}</small>
    </template>
    <span v-if="busy" role="status">Loading games…</span>
  </details>
</template>

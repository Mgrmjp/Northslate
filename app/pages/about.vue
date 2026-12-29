<script setup lang="ts">
import type { ResponseFor } from '../../src/domain/contracts';
useHead({ title: 'Methodology and sources' });
const zone = useZone();
const { data } = await useAsyncData('method', () => $fetch<ResponseFor<'method'>>('/api/v1/method'));
const live = computed(() => data.value?.sources.some(source => source.label !== 'Synthetic example') ?? false);
</script>

<template>
  <article class="detail">
    <div class="eyebrow">Northslate · {{ live ? 'Live preview' : 'Demo data' }}</div>
    <h1>Methodology &amp; sources</h1>
    <p v-if="live">Schedules and results come from the sources listed below. Forecasts are experimental Elo estimates; player history is shown only where eligible player lines have been imported.</p>
    <p v-else>All games, scores, rosters and player statistics are synthetic. These experimental forecasts are for demonstration only.</p>
    <template v-if="data">
      <h2>Sources</h2>
      <ul>
        <li v-for="source in data.sources" :key="source.label">
          <a v-if="source.url" :href="source.url" target="_blank" rel="noopener">{{ source.label }}</a>
          <span v-else>{{ source.label }}</span>
        </li>
      </ul>
      <h2>Win probability</h2>
      <p v-for="line in data.assumptions" :key="line">{{ line }}</p>
      <p>Win chances use the Elo rating difference plus home advantage and rest adjustments (NHL/PWHL/NBA back-to-backs and NFL bye weeks). Rating updates scale by margin of victory with autocorrelation dampening, and NHL/PWHL overtime/shootout outcomes receive dampened credit. Each season retains part of the previous rating difference, with NHL ratings seeded from prior MoneyPuck regular-season history (goals + xG). NFL tie probability is (ties + 1) / (finals + 200), shared by all matchups.</p>
      <div class="grid">
        <section v-for="m in data.models" :key="m.league" class="panel">
          <h3>{{ m.version }}</h3>
          <p>Home +{{ m.bonus }} · K {{ m.k }} · Retain {{ m.retention * 100 }}%</p>
          <p v-if="!m.evaluation">Evaluation pending.</p>
          <template v-else>
            <p>{{ m.evaluation.reconstructed ? 'Reconstructed backtest' : 'Synthetic replay' }} · {{ m.evaluation.predicted }} of {{ m.evaluation.eligible }} games predicted
              ({{ (m.evaluation.scores.coverage * 100).toFixed(1) }}%).</p>
            <small>{{ formatDate(m.evaluation.fromDate, zone) }} to {{ formatDate(m.evaluation.toDate, zone) }}</small>
            <table>
              <thead><tr><th>Model</th><th>Brier</th><th>Log loss</th></tr></thead>
              <tbody><tr v-for="(score, label) in { Elo: m.evaluation.scores, Equal: m.evaluation.baselines.equal, Rolling: m.evaluation.baselines.rolling }" :key="label">
                <th scope="row">{{ label }}</th><td>{{ score.brier?.toFixed(3) ?? '—' }}</td><td>{{ score.logLoss?.toFixed(3) ?? '—' }}</td>
              </tr></tbody>
            </table>
            <details>
              <summary>Home-win calibration</summary>
              <table>
                <thead><tr><th>Chance</th><th>Games</th><th>Won</th></tr></thead>
                <tbody><tr v-for="bin in m.evaluation.bins" :key="bin.lower">
                  <th scope="row">{{ bin.lower * 100 }}–{{ bin.lower * 100 + 10 }}%</th>
                  <td>{{ bin.count }}{{ bin.sparse ? '*' : '' }}</td>
                  <td>{{ bin.observed === null ? '—' : `${(bin.observed * 100).toFixed(1)}%` }}</td>
                </tr></tbody>
              </table>
              <small>* Sparse: fewer than 30 games.</small>
            </details>
          </template>
        </section>
      </div>
      <p>Lower scores are better. The equal baseline splits decisive outcomes evenly; the rolling baseline uses previous home wins. Both reserve the same NFL tie probability as Elo. A league needs at least 200 evaluated games for release, and reconstructed backtests do not replace recorded live performance.</p>
      <h2>Players to watch</h2>
      <p>We compare production against the next opponent with the same player’s production against everyone else, including games for previous clubs. Hockey and basketball require four meetings and 30 other games. Football requires three and 12, with minimum workloads.</p>
      <p>A player needs a lift of at least 15% and at least half the meetings above their baseline. Larger samples carry more weight. A selection does not predict a lineup or a scoring outcome.</p>
    </template>
    <p v-else>Model information unavailable.</p>
  </article>
  <SiteFooter />
</template>

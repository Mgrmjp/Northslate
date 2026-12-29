<script setup lang="ts">
defineProps<{
  sources?: { label: string; url: string | null }[];
  updatedAt?: string | null;
  live?: boolean;
}>();
const zone = useZone();
</script>

<template>
  <footer class="site-footer">
    <div class="foot-main">
      <span class="foot-brand">
        <svg class="star-mark" width="11" height="11" viewBox="0 0 16 16" aria-hidden="true">
          <path fill="currentColor" d="M8 0l1.9 6.1L16 8l-6.1 1.9L8 16l-1.9-6.1L0 8l6.1-1.9z"/>
        </svg>
        <strong>Northslate</strong>
        <span class="foot-desc">Minnesota sports schedule &amp; experimental Elo</span>
      </span>
      <span class="foot-links">
        <NuxtLink to="/">Schedule</NuxtLink>
        <NuxtLink to="/results">Results</NuxtLink>
        <NuxtLink to="/about">Methodology <span aria-hidden="true">↗</span></NuxtLink>
      </span>
    </div>
    <div v-if="sources?.length || updatedAt" class="foot-meta">
      <div v-if="live && sources?.length" class="foot-sources">
        <span class="foot-label">Data</span>
        <ul class="source-list">
          <li v-for="source in sources" :key="source.label">
            <a v-if="source.url" :href="source.url" target="_blank" rel="noopener">{{ source.label.replace(/^Data:\s*/i, '') }}</a>
            <span v-else>{{ source.label.replace(/^Data:\s*/i, '') }}</span>
          </li>
        </ul>
      </div>
      <span v-else-if="sources?.length">Demo data · Fictional games &amp; forecasts</span>
      <time v-if="updatedAt" class="foot-updated" :datetime="updatedAt">
        Updated {{ stamp(updatedAt, zone) }}, {{ stamp(updatedAt, zone, true) }}
      </time>
    </div>
  </footer>
</template>

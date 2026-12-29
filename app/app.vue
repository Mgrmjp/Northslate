<script setup lang="ts">
const zone = useZone();
const zones = ref([zone.value]);
function saveZone() {
  localStorage.setItem('northslate-zone', zone.value);
}
onMounted(() => {
  const browser = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const saved = localStorage.getItem('northslate-zone');
  zones.value = [...new Set([browser, 'Europe/Helsinki', 'America/Chicago', 'UTC', ...Intl.supportedValuesOf('timeZone')])];
  if (saved && zones.value.includes(saved)) zone.value = saved;
  else if (browser) zone.value = browser;
});
</script>

<template>
  <header class="mast">
    <div class="wrap mast-inner">
      <NuxtLink class="brand" to="/" aria-label="Northslate home">
        <svg width="28" height="28" viewBox="0 0 40 40" aria-hidden="true">
          <path fill="#d8c38a" d="M20 0l4 14 11-9-9 12 14 3-14 3 9 12-11-9-4 14-4-14-11 9 9-12-14-3 14-3L5 5l11 9z"/>
          <path fill="#0c0e11" d="M20 10l3 13-3-2-3 2z"/>
        </svg>
        <span class="wordmark">Northslate</span>
      </NuxtLink>
      <nav aria-label="Main">
        <NuxtLink to="/">Schedule</NuxtLink>
        <NuxtLink to="/results">Results</NuxtLink>
        <NuxtLink to="/about">Methodology</NuxtLink>
      </nav>
      <label class="zone">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">
          <circle cx="12" cy="12" r="10"/><ellipse cx="12" cy="12" rx="4" ry="10"/><path d="M2 12h20"/>
        </svg>
        <select v-model="zone" aria-label="Time zone" @change="saveZone">
          <option v-for="name in zones" :key="name" :value="name">{{ name.replaceAll('_', ' ') }}</option>
        </select>
      </label>
    </div>
  </header>
  <main class="wrap"><NuxtPage /></main>
</template>

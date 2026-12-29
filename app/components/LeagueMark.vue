<script setup lang="ts">
defineProps<{ league: string }>();
const failed = ref(false);
</script>

<template>
  <img
    v-if="!failed"
    class="league-mark"
    :class="`is-${league}`"
    :src="leagueLogo(league)"
    :alt="league.toUpperCase()"
    :title="league.toUpperCase()"
    @error="failed = true"
  >
  <span v-else class="league-tag">{{ league.toUpperCase() }}</span>
</template>

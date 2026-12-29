<script setup lang="ts">
const props = defineProps<{ kind: 'home' | 'road' | 'neutral'; label?: string }>();
const text = computed(() => props.label ?? { home: 'Home', road: 'Road', neutral: 'Neutral' }[props.kind]);
</script>

<template>
  <span class="venue-icon" :class="kind" :title="text">
    <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path v-if="kind === 'home'" d="M12 3.5 3.5 11H6v9h4.5v-5.5h3V20H18v-9h2.5L12 3.5z"/>
      <path v-else-if="kind === 'road'" d="M12 3a1.5 1.5 0 0 1 1.5 1.5v4.3l7.5 4.7v2l-7.5-2.1v4.4l2.2 1.6V21l-3.7-1-3.7 1v-1.6l2.2-1.6v-4.4L3 15.5v-2l7.5-4.7V4.5A1.5 1.5 0 0 1 12 3z"/>
      <path v-else fill-rule="evenodd" d="M12 3a7 7 0 0 0-7 7c0 4.8 7 11 7 11s7-6.2 7-11a7 7 0 0 0-7-7zm0 9.5a2.5 2.5 0 1 1 0-5 2.5 2.5 0 0 1 0 5z"/>
    </svg>
    <span class="sr">{{ text }}</span>
  </span>
</template>

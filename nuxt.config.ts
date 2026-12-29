export default defineNuxtConfig({
  compatibilityDate: '2026-12-01',
  devtools: { enabled: false },
  modules: ['@element-plus/nuxt'],
  app: { head: { htmlAttrs: { lang: 'en', class: 'dark' }, titleTemplate: '%s · Northslate' } },
  css: [
    '@fontsource-variable/anybody/standard.css',
    '@fontsource-variable/schibsted-grotesk',
    '@fontsource-variable/schibsted-grotesk/wght-italic.css',
    'element-plus/theme-chalk/dark/css-vars.css',
    '~/assets/theme.css',
    '~/assets/main.css',
  ],
});

# Northslate

Northslate shows schedules, results and game previews for the Minnesota Wild, Timberwolves, Vikings and Frost. Previews include Elo win probabilities and player spotlights when data is available.

## Stack

- **Frontend:** Nuxt 4, Vue 3, TypeScript and Element Plus.
- **Backend:** Nuxt’s Nitro server exposes a read-only API. A TypeScript CLI imports sports data and builds previews.
- **Database:** PostgreSQL 18 with Drizzle ORM and Drizzle Kit migrations. Docker Compose runs separate local databases for live and synthetic data.
- **Tooling:** Node.js 26 and pnpm 12.
- **Testing:** Vitest for unit and integration tests, Playwright for browser tests.

[Demo data setup](TODO.md#demo-data-setup) · [Data sources and attribution](PROVIDERS.md)

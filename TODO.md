# Northslate TODO

## Open work

- [ ] Confirm public use and attribution for the [data sources](PROVIDERS.md), including PWHL, MoneyPuck and player spotlights.
- [ ] Check final scores and player stats against independent sources. Verify NFL final status separately and find an authorized NBA box-score source. Include zero values, team changes and corrected results.
- [ ] Add resumable backfills, scheduled updates and freshness checks. Verify how postponements and corrections affect published previews and locked forecasts.
- [ ] Measure forecast coverage and accuracy by league using predictions recorded before each game. Keep these results separate from the reconstructed backtests on `/about`.
- [ ] Verify production rate limits, monitoring, scheduled backups and restores.

## Demo data setup

Use the Node version in `.nvmrc` and pnpm version in `package.json`. Set `DATABASE_URL_FIXTURE` in `.env` from [.env.example](.env.example). Keep the fixture database separate from live data.

```sh
pnpm install --frozen-lockfile
docker compose up -d --wait db-fixture
DATABASE_URL="$(node --env-file=.env -p 'process.env.DATABASE_URL_FIXTURE || ""')" pnpm db migrate
pnpm sports fixtures --league all --output ./tmp/fixtures
pnpm sports import --path ./tmp/fixtures --mode fixture
pnpm sports build --league all --mode fixture
pnpm sports evaluate --league all --mode fixture --walk-forward
NORTHSLATE_MODE=fixture pnpm dev
```

The demo covers the Wild, Timberwolves, Vikings and Frost at a fixed time (26 December 2026, 14:00 UTC). If older fixtures differ, use a fresh directory for both generation and import. Advancing `build --at` can permanently lock forecasts; use `--dry-run` to test a different cutoff.

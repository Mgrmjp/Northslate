# Northslate data sources

The [worker permissions](src/providers/permissions.ts) allow private imports and modelling for all four leagues. Public mode allows display only. The [web API](server/api/v1/%5B...path%5D.get.ts) defaults to private mode in development and public mode in production. Production rejects [synthetic fixtures](TODO.md#demo-data-setup).

## Schedules and results

| League | Source and access | Coverage and limits |
|---|---|---|
| NHL · Wild | [onice](https://onice.dev/docs/api/) · `ONICE_API_KEY` | Free: latest two seasons, 100 credits/day, 3,000/month, 30 calls/minute. No bulk player logs. [MoneyPuck](https://moneypuck.com/data.htm) supplies earlier results and expected goals for starting Elo ratings. |
| NBA · Timberwolves | [BALLDONTLIE](https://docs.balldontlie.io/) · `BALLDONTLIE_API_KEY` | Free: five requests/minute. The import covers regular-season games. Player game stats and active rosters require additional access. |
| NFL · Vikings | [nflverse releases](https://github.com/nflverse/nflverse-data/releases) · no key | Schedules, weekly player stats and roster data. Final status is inferred from scores. BALLDONTLIE is available for a private score check; source independence is unverified. |
| PWHL · Frost | [HockeyTech / LeagueStat](src/providers/pwhl.ts) · optional `PWHL_API_KEY` override | Regular-season schedules and scores, including overtime and shootouts. Seasons use the start year. |

The [CLI](src/cli/index.ts) defaults to two seasons. For example, `pnpm sports backfill --mode private --league nhl --output ./tmp/live/nhl` fetches data, writes a bundle and imports it into the live database. `--dry-run` rolls back the database import but still makes requests and writes files.

Historical final times are estimated. NHL and NBA imports treat games as home fixtures even at neutral sites. See `/about` for reconstructed forecast results.

## Player spotlights

[Private preview builds](src/db/build.ts) fetch [spotlight data](src/providers/spotlight.ts) separately from schedule imports:

- **Wild:** NHL roster and MoneyPuck skater game logs.
- **Timberwolves:** ESPN roster and opponent splits.
- **Vikings:** nflverse rosters and player stats.
- **Frost:** HockeyTech roster and game data.

ESPN also supplies injury reports for the Wild, Timberwolves and Vikings. `NODE_ENV=production` disables new spotlight fetches. Previously saved previews can still contain spotlight data.

## Usage and attribution

Terms and free-plan limits last checked 28 December 2026 for onice and BALLDONTLIE. Keep keys server-side and use official APIs within plan limits.

- **onice:** [Non-commercial use](https://onice.dev/terms/) requires a [visible link beside the data](https://onice.dev/developers/attribution/): [Data: onice.dev](https://onice.dev/). Label NHL data unofficial. The terms do not explicitly address modelling.
- **BALLDONTLIE:** [Terms §§6–7 and 11](https://www.balldontlie.io/terms) allow storage, analysis and display of entitled data. No mandatory credit. Third-party rights still apply.
- **nflverse:** Credit [nflverse contributors and Lee Sharpe](https://github.com/nflverse/nflverse-data), link [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) and describe modifications. Verify upstream rights separately.
- **PWHL:** Use “Official statistics provided by [Professional Women's Hockey League](https://www.thepwhl.com/) · Powered by HockeyTech.com”. Confirm public usage rights for this feed, MoneyPuck, NHL roster data and ESPN before publication.

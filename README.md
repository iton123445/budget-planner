# Budget planner

A private planner for one person: income, salary days, bills with reminders, spending and savings. It shows what is really free to spend.

- **Phone:** open [the latest release](../../releases/latest) on Android 8 or newer, download `budget-planner.apk` and open it. Your phone asks once to allow installs from your browser.
- **Website:** a Cloudflare Worker with a D1 database. Set it up there first, then log in on the phone with the same password.

## Put the website online
In `web/`: `npm ci`, `npx wrangler login`, `npx wrangler d1 create budget-planner` (put its id in `wrangler.jsonc`),
`npx wrangler d1 execute budget-planner --remote --file schema.sql`, `npx wrangler deploy`, `npx wrangler secret put SETUP_CODE`.

The first account is the owner's. Anyone can ask for an account at `/#join`, but it stays locked until the owner approves it under People, where they can also pause or remove accounts and make password reset links. Everyone's entries are separate. Set up before approval existed? Run `upgrade-to-approval.sql` once. Set up before accounts existed? Run `schema.sql`, then `upgrade-to-accounts.sql`.

Updating from an older version? Run `schema.sql` again; it only adds what is missing.

Three wrong passwords in a row lock login for 30 seconds, and each one after that for longer, up to 2 hours.

For your own phone app, add the website's address as the `SITE_URL` secret on GitHub, so people only type a username and password.

Keep the setup code: it also resets a forgotten password. Lost it? Run `npx wrangler secret put SETUP_CODE` again.

## Work on it
- Website: in `web/`, put `SETUP_CODE=...` in `.dev.vars`, run the schema with `--local`, then `npm run dev`. Tests: `npm test`.
- Phone app: `gradle testDebugUnitTest assembleDebug` in `android/` (Java 17, Android SDK 36).
- The money rules exist twice, in `web/public/calc.js` and `Calc.kt`. Change both, and add the case to `shared/cases.json`.

Font: Plus Jakarta Sans (OFL). Icons: Lucide (ISC).

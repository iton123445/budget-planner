# Budget Planner Implementation Plan

> Executed inline with superpowers:executing-plans (owner said go ahead).

**Goal:** A private budget planner on Android and the web that always shows what is free to spend.
**Architecture:** Every entry is a record; clients keep all records locally and sync them through one Worker endpoint. Each client computes totals itself from the same rules, checked by `shared/cases.json`.
**Tech Stack:** Kotlin + Jetpack Compose + WorkManager; Cloudflare Worker + D1; plain JS modules (no build step); GitHub Actions.
**Spec:** `docs/superpowers/specs/2026-12-31-budget-planner-design.md`

## Global Constraints
- Money is whole cents; dates are local `YYYY-MM-DD`; months `YYYY-MM`.
- Record: `{id, type, updatedAt(ms), deleted, data}`.
- Data: income `{name,cents,date,received}`; bill `{name,cents,due,monthly}`; payment `{billId,name,cents,month,paidOn}` id `billId:month`; expense `{cents,category,note,date}`; saving `{cents,date,leftover}` (negative = taken out); settings id `settings` `{currency,savingsPlan,goalName,goalCents}`; rollover id `rollover:month` `{choice}`.
- No secrets, keys or personal data in the repo.

## Review Focus
- Month ends and year change (31st in February, December to January): due date clamps, nothing lost.
- Same record edited on two devices: newest wins, older upload never overwrites it.
- Taking money out of savings: becomes free to spend.
- Names containing HTML: shown as text.
- Login expires while offline entries wait: entries stay and sync after login.

## Tasks
1. **Calculation (web)**: `web/public/calc.js` exports `summary(records, month)`, `billsFor(records, month)`, `reminders(records, today)`, `leftoverPrompt(records, today)`, `parseCents(text)`. Test: `web/test/calc.test.js` runs `shared/cases.json`.
2. **Server**: `web/src/index.js`, `web/schema.sql`. `GET /api/status`, `POST /api/setup {code,password}`, `/api/login {password}`, `/api/logout`, `/api/sync {since,changes}` -> `{cursor,changes}`. Bearer tokens. Test: `web/test/api.test.js` on local D1.
3. **Website**: `web/public/{index.html,style.css,app.js,store.js}`; checked in a browser at desktop and phone width.
4. **Android**: `android/` with `Calc.kt` (same functions, same cases), `Store.kt`, `Sync.kt`, `ReminderWorker.kt`, Compose screens.
5. **CI**: `.github/workflows/build.yml` tests both, builds the signed APK, attaches it to a release.
6. **Publish**: owner signs in to GitHub and Cloudflare; push, deploy, check live.

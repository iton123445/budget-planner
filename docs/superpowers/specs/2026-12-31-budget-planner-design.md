# Budget planner: design (approved 2026-12-31)

**Why:** know at any moment how much can be spent without touching bill money.

**Goals:** track income, bills, spending and savings; bill reminders; the same data on phone and web; APK from GitHub; site on Cloudflare.
**Non-goals:** bank connections, moving money, several users, iOS.
**Failure would be:** showing bill money as free, or losing entries made offline.

## Approaches
1. **Native Kotlin app + small Cloudflare site and database (chosen).** Real notifications and offline use. The calculation exists twice, so both sides run the same test cases.
2. Website wrapped as an app: less code, but weak reminders and not Kotlin.
3. Kotlin Multiplatform for both: one calculation, but a heavy web download and harder builds.

## Decided by the owner
- Synced, with one private login. Public repo `iton123445/budget-planner`.
- Only received income counts; the rest shows as expected.
- Leftover: ask each month, move to savings or carry over. Unpaid bills carry over as overdue.
- Reminders 3 days before, 1 day before, on the due date, and while overdue until paid.
- Owner chooses the currency.

## Builder's calls
- Amounts are whole cents. Dates are local `YYYY-MM-DD`.
- Leftover carries over by default until the question is answered, so money never disappears.
- A monthly bill due on the 31st falls on the last day of shorter months.
- Deleting a bill keeps its past payments.
- Records: `income`, `bill`, `payment` (id `billId:YYYY-MM`), `expense`, `saving`, `settings`, `rollover`.
- Sync: newest edit wins per record; deletions are kept as markers.
- Server: Cloudflare Worker + D1. First-time setup needs a secret setup code so nobody else can claim the site. Password hashed; login attempts limited.
- Phone: Compose; local JSON file; WorkManager daily check. GitHub Actions builds and signs the APK.

## Tested at
Shared calculation cases (web and Kotlin), the HTTP API (login, sync), and the site in a browser.

## Added by the owner on 2026-12-31
- Modern look; green for money in, red for money out or overdue, amber for low; animations and Undo.
- Salary days in Settings: any weekdays or dates, each with an amount and a phone reminder. Shown under Income as expected.
- Total salary per month, with the last six months.

Builder's calls: the salary reminder comes on the day and for two days after, until marked received. Record type `payday` `{name,cents,notify,unit,interval,days,from}`; its income ids are `paydayId:date`.
- Months that haven't started can't be opened. Spending, savings and received income can't have a future date. Bill due dates, expected income and salary start dates can.
- Tapping the month name opens a year view to jump to any older month.
- Backup to a file and restore on both; change password on the website; reset it with the setup code (logs out other devices).
- The website opens without internet and keeps entries in IndexedDB.
- Separate accounts. Anyone can ask for one; it stays locked until the owner (the first account) approves it. The owner can approve, decline, pause and remove people and make one-day, one-use password reset links, but the app never shows them anyone's entries.
- A bill can run for a set number of months (`months` on the bill, 0 or missing means no end, counted from the first due date). Bills shows how many are paid and left; reminders say when it is the last payment.
- One encouraging line on Home, chosen from how the month is really going (`cheer` in both calc files, checked by the shared cases).
- Clear data works for one month, one year or everything, and needs DELETE typed in. For a month or year, salary days, repeating bills and unpaid bills stay; a repeating bill's payment becomes a hidden payment of 0 (`skipped`) so it isn't overdue again. Entries become empty deleted ones, so their details leave the server and other devices follow. Login and currency stay.
- Own spending categories live in the settings entry (`categories`, at most 20). Removed usual ones are listed in `hidden`. Removing one keeps past spending.
- Bills can repeat every 1, 2, 3, 6 or 12 months (`every`). Reminder days are in settings (`remind`, days before; default 3, 1 and 0). Overdue always reminds.

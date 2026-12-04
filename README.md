# Funds
https://aguin005.github.io/Funds/
A minimal monthly budget app for credit cards, pay later plans (Affirm, Klarna, Afterpay), loans, bills and subscriptions. Black and lime, mobile first, and it works offline. All data stays in your browser's localStorage.

## Features

- **Monthly budget** with month-by-month navigation. A month without its own budget uses the most recent one.
  - Tap **+** or **−** next to Budget to add or subtract for that month only, such as a bonus, a refund or a surprise cost. Tap Budget to see or remove those changes, or to change the monthly budget.
- **Home screen** with what's left to spend as a large number and a chart of money left through the month. Drag across it (or use the arrow keys) to read any day; 3M, 6M and 1Y show the months ahead.
- **Expenses by type:** credit card, pay later, loan, housing, bill, subscription, savings, Roth IRA, other.
  - Credit cards and loans track balance, APR and credit limit, and show a payoff estimate.
  - Credit cards can track a cash back rate. The reward (the rate times the month's card spending, or times the payment if spending is left blank) is added to that month's budget, with a switch to leave it out. A warning appears when interest on a carried balance cancels the reward out.
  - Pay later plans count down the payments left and drop off automatically when finished.
  - Choose whether a pay later plan counts in a given month. Turn it off when the first payment is next month, or to skip a month; the remaining payments move back one month.
  - Bills and subscriptions can repeat monthly or be one time.
  - Subscriptions can be billed monthly or yearly. A yearly plan counts in its renewal month, shows up in other months under a "renews in other months" toggle, and gets a reminder the month before.
  - Savings (a high-yield account, or brokerage cash like buying power) tracks a monthly transfer, the balance and the APY. Only the transfer counts toward the budget; the balance is shown with the interest it earns.
  - Roth IRA contributions track progress toward the IRS yearly limit ($7,500 for 2026 and 2027, plus $1,100 at age 50 or older), including lump sums entered as other contributions for the year.
- **Mark paid** for each month, with "still due" totals and past due flags.
- **Sort** expenses by due date, highest or lowest amount, name or type, with an option to keep paid items at the bottom. The choice is remembered.
- **Recommendations** that update as you go:
  - Over budget and thin margin warnings
  - Debt payments as a share of your budget
  - Which balance to pay first (avalanche or snowball) and how much sooner an extra payment pays it off
  - Payments too low to cover interest
  - Credit utilization above 30%
  - Too many pay later plans at once, and when the next one finishes
  - Payments due in the next 7 days or overdue
  - Subscription totals per month and per year
  - Savings suggestions when you have room
  - Roth IRA: how much a month maxes out the year, warnings before going over the limit, high-interest debt to weigh against investing, and the April 15 deadline for last year's contributions
- **Calendar reminders:** tap Calendar to download an `.ics` file with an event on every due date and a reminder (on the day, 1 day, 3 days or 1 week before). Card, loan and bill events repeat monthly; pay later plans get one event per remaining payment.
  - iPhone: tap Download, open the file, then tap Add All.
  - Android: open the file with your calendar app, or import it at calendar.google.com (Settings, Import and export).
  - Google Calendar uses its own default notifications instead of the reminder in the file.
- **Breakdown** of spending by type. Tap a type to see the expenses in it.
- **Backup:** export and import a JSON file. Erase all data.
- **Installable** as a home screen app (PWA) with offline support.

## Run it on GitHub Pages

1. Merge this code into the `main` branch.
2. In the repository, open **Settings > Pages**.
3. Under **Build and deployment**, choose **Deploy from a branch**, pick `main` and `/ (root)`, then **Save**.
4. After a minute the app is live at `https://<your-username>.github.io/<repo-name>/`.

## Run it locally

Any static file server works, for example:

```bash
python3 -m http.server 8000
```

Then open http://localhost:8000.

## About your data

Everything is saved in this browser only. Nothing is sent to a server.

- Data does not sync between devices or browsers.
- Clearing browser data erases it, so export a backup now and then.
- On iPhone, Safari can clear data for sites you have not visited in a while. Adding Funds to your home screen (Share, then Add to Home Screen) keeps it safe from that.

## Files

| File | Purpose |
| --- | --- |
| `index.html` | Page layout and dialogs |
| `styles.css` | Black and lime theme, responsive layout |
| `app.js` | UI, localStorage, import and export |
| `logic.js` | Month math, payoff math and the recommendation rules |
| `calendar.js` | Builds the `.ics` calendar file for due date reminders |
| `sw.js` | Offline caching |
| `manifest.webmanifest`, `icons/` | Home screen install |

When the IRS announces a new year's IRA limit (usually in November), add it to `IRA_LIMITS` in `logic.js`. Until then, later years use the most recent known limit, and you can set your own in Settings.

**Releasing an update:** raise the version number everywhere it appears, so phones never mix old and new files: `?v=7` in `index.html`, `app.js` and `calendar.js`, and `CACHE` and `V` in `sw.js`. For example, from 7 to 8:

```bash
sed -i 's/?v=7/?v=8/g' index.html app.js calendar.js && sed -i "s/funds-v7/funds-v8/; s/const V = '7'/const V = '8'/" sw.js
```

If the app ever fails to start, it shows a **Reload Funds** button that clears the saved app files (not your budget data) and reloads.

# Funds
https://aguin005.github.io/Funds/
A minimal monthly budget app for credit cards, pay later plans (Affirm, Klarna, Afterpay), loans, bills and subscriptions. Black and lime, mobile first, and it works offline. All data stays in your browser's localStorage.

## Features

- **Monthly budget** with month-by-month navigation. A month without its own budget uses the most recent one.
- **Expenses by type:** credit card, pay later, loan, housing, bill, subscription, other.
  - Credit cards and loans track balance, APR and credit limit, and show a payoff estimate.
  - Pay later plans count down the payments left and drop off automatically when finished.
  - Bills and subscriptions can repeat monthly or be one time.
- **Mark paid** for each month, with "still due" totals and past due flags.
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
- **Breakdown** of spending by type.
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
| `sw.js` | Offline caching |
| `manifest.webmanifest`, `icons/` | Home screen install |

After changing any file, bump `CACHE` in `sw.js` (for example `funds-v2`) so installed copies pick up the update.

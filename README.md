# Website:
https://aguin005.github.io/Funds/ 

# Funds

A minimal monthly budget app for credit cards, pay later plans (Affirm, Klarna, Afterpay), loans, bills, subscriptions and everyday spending. Black and lime, mobile first, and it works offline. All data stays in your browser's localStorage.

## Features

### Getting around
- **Four tabs:** Home, Expenses, Insights and Settings, along the bottom on a phone and across the top on a computer.
- **Swipe between months:** swipe the top of the screen left or right, or use the arrows. The big number rolls to its new value and the chart draws in.
- **Hide amounts:** tap the big number (or the eye next to it) to hide every dollar amount, for checking your budget in public. Remembered on that device.
- **Undo instead of pop-ups:** removing, erasing and importing happen right away with an **Undo** button, in place of the browser's confirm boxes.

### Home
- **Left after expenses** as a large number: your budget minus bills and everything you have logged this month.
- **Chart** of money left through the month, stepping down on each due date and purchase. Drag across it (or use the arrow keys) to read any day; 3M, 6M and 1Y show the months ahead.
- **Budget, Spent and Still due** rows. Tap **+** or **−** next to Budget to add or subtract for that month only, with a large keypad.
- The three most urgent recommendations.

### Expenses
- **Bills:** credit card, pay later, loan, housing, bill, subscription, savings, Roth IRA, other.
  - **Swipe a bill right** to mark it paid. **Swipe left** for Edit and Remove, or swipe all the way to remove it.
  - **Name suggestions:** typing Netflix, Affirm, Rent, Chase and other common names suggests them and fills in the type.
  - **Balances update themselves:** marking a card or loan paid in the current month takes the payment, minus a month of interest, off its balance. Marking a savings transfer done adds the transfer and a month of interest. Unmarking puts it back.
  - Credit cards and loans track balance, APR and credit limit, and show a payoff estimate. Cards can track cash back, which is added to the month's budget.
  - Pay later plans count down the payments left; you can choose whether one counts in a given month.
  - Subscriptions can be billed monthly or yearly. Yearly plans count in their renewal month and get a reminder the month before.
  - Savings track a monthly transfer, the balance and the APY. Roth IRA contributions track the IRS yearly limit ($7,500 for 2026 and 2027, plus $1,100 at age 50 or older).
  - Sort by due date, amount, name or type. Calendar reminders export due dates as an `.ics` file.
- **Spending:** log groceries, gas, eating out and other purchases in two taps with the large keypad (the **Log** button). Group them in categories with an optional monthly limit, like "Dining: $120 of $300". Swipe a purchase left to remove it.

### Insights
- **All recommendations:** over budget, debt load, what to pay first, interest, utilization, pay later plans, due dates, subscriptions, savings and emergency fund coverage, Roth IRA, cash back, and spending limits (over the limit, or on pace to go over).
- **Debt-free plan:** one plan across all cards and loans using your avalanche or snowball choice, like "Debt-free by April 2029", with a chart, the order they get paid off, and how much an extra monthly amount saves.
- **Paychecks:** set your pay schedule (twice a month, every 2 weeks, weekly or monthly) to see which bills each paycheck covers and what is left from each.
- **Goals:** for example "Emergency fund: $9,000 of $10,000", following a Savings account's balance or an amount you enter, with the monthly amount needed to reach it by a date.
- **Breakdown** by type. Tap a type to see what is in it.

### Settings
- Payoff strategy, hide amounts, pay schedule, currency and Roth IRA limit.
- **Move to another device with a QR code:** tap **Send with QR code** and point the other phone's camera at it, then tap the link. Larger data is split into several codes that are scanned one after another. You can also copy the data as text and paste it under **Receive**, which is the way to bring it into Funds installed on an iPhone home screen (camera links open in Safari). On Android, **Receive** can scan the code inside the app. Nothing is uploaded: the data travels inside the code, in the part of the link that browsers never send to a website.
- Backup file export and import, and erase all data.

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

- Data does not sync between devices or browsers on its own. Use the QR code or a backup file to move it.
- Clearing browser data erases it, so export a backup now and then.
- On iPhone, Safari can clear data for sites you have not visited in a while. Adding Funds to your home screen (Share, then Add to Home Screen) keeps it safe from that.

## Files

| File | Purpose |
| --- | --- |
| `index.html` | Page layout, tabs and sheets |
| `styles.css` | Black and lime theme, responsive layout |
| `app.js` | UI, localStorage, import and export |
| `logic.js` | Month math, spending, payoff math and the recommendation rules |
| `plan.js` | Debt-free plan, paychecks, goals and balance updates |
| `calendar.js` | Builds the `.ics` calendar file for due date reminders |
| `chart.js` | The line chart you can drag across |
| `keypad.js` | The large amount keypad |
| `swipe.js` | Swipe actions on list rows |
| `suggest.js` | Common bill names and their types |
| `qr.js` | QR code generator (written for this app, no outside code) |
| `transfer.js` | Packs data for QR codes and puts it back together |
| `sw.js` | Offline caching |
| `manifest.webmanifest`, `icons/` | Home screen install |

When the IRS announces a new year's IRA limit (usually in November), add it to `IRA_LIMITS` in `logic.js`. Until then, later years use the most recent known limit, and you can set your own in Settings.

**Releasing an update:** raise the version number everywhere it appears, so phones never mix old and new files: `?v=8` in `index.html`, `app.js`, `calendar.js` and `plan.js`, and `CACHE` and `V` in `sw.js`. For example, from 8 to 9:

```bash
sed -i 's/?v=8/?v=9/g' index.html app.js calendar.js plan.js && sed -i "s/funds-v8/funds-v9/; s/const V = '8'/const V = '9'/" sw.js
```

If the app ever fails to start, it shows a **Reload Funds** button that clears the saved app files (not your budget data) and reloads.

// Builds an .ics calendar file with an all-day event for each payment due date.
// Works with Apple Calendar, Google Calendar, Outlook and most phone calendar apps.

import {
  TYPES, addMonths, monthDiff, daysInMonth, ordinal, isSkipped, bnplEndMonth, isYearly, nextRenewal,
} from './logic.js?v=10';

// Alarm offsets for all-day events, measured from midnight at the start of the due date.
export const REMINDERS = {
  '1d': { label: '1 day before, 9 AM', trigger: '-PT15H' },
  '3d': { label: '3 days before, 9 AM', trigger: '-P2DT15H' },
  '7d': { label: '1 week before, 9 AM', trigger: '-P6DT15H' },
  same: { label: 'On the due date, 9 AM', trigger: 'PT9H' },
  none: { label: 'No reminder', trigger: null },
};

const pad = (n) => String(n).padStart(2, '0');

// Due date in month m as YYYYMMDD. Days past the end of a short month move to its last day.
export const dueDate = (m, day) => `${m.replace('-', '')}${pad(Math.min(day, daysInMonth(m)))}`;

function nextDay(ymd) {
  const d = new Date(Date.UTC(+ymd.slice(0, 4), +ymd.slice(4, 6) - 1, +ymd.slice(6, 8) + 1));
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}`;
}

// Recurrence day rule. The 29th to 31st fall back to the last day of shorter months.
function byMonthDay(day) {
  if (day <= 28) return [`BYMONTHDAY=${day}`];
  if (day === 31) return ['BYMONTHDAY=-1'];
  const days = [];
  for (let d = 28; d <= day; d += 1) days.push(d);
  return [`BYMONTHDAY=${days.join(',')}`, 'BYSETPOS=-1'];
}

// Which months an expense needs calendar events for, starting at month `from`.
export function calendarPlan(e, from) {
  if (!e.dueDay) return null;
  const first = monthDiff(e.start, from) > 0 ? from : e.start;
  if (e.end && monthDiff(e.end, first) > 0) return null;

  if (e.type === 'bnpl') {
    const last = bnplEndMonth(e);
    const months = [];
    for (let k = first; monthDiff(k, last) >= 0; k = addMonths(k, 1)) {
      if (e.end && monthDiff(e.end, k) > 0) break;
      if (!isSkipped(e, k)) months.push(k);
    }
    return months.length ? { kind: 'list', months } : null;
  }

  if (isYearly(e)) {
    const renewal = nextRenewal(e, first);
    if (e.end && monthDiff(e.end, renewal) > 0) return null;
    return { kind: 'yearly', first: renewal, until: e.end || null, exclude: [] };
  }

  if (!e.recurring) {
    if (monthDiff(from, e.start) < 0 || isSkipped(e, e.start)) return null;
    return { kind: 'list', months: [e.start] };
  }

  return {
    kind: 'monthly',
    first,
    until: e.end || null,
    exclude: (e.skip || []).filter((k) => monthDiff(first, k) >= 0),
  };
}

const escText = (s) => String(s)
  .replace(/\\/g, '\\\\')
  .replace(/;/g, '\\;')
  .replace(/,/g, '\\,')
  .replace(/\r?\n/g, '\\n');

// Lines longer than 75 bytes must be folded onto continuation lines that start with a space.
const encoder = new TextEncoder();
function fold(line) {
  if (encoder.encode(line).length <= 75) return line;
  const out = [];
  let cur = '';
  let bytes = 0;
  for (const ch of line) {
    const b = encoder.encode(ch).length;
    const limit = out.length ? 74 : 75;
    if (bytes + b > limit) {
      out.push(cur);
      cur = '';
      bytes = 0;
    }
    cur += ch;
    bytes += b;
  }
  out.push(cur);
  return out.join('\r\n ');
}

function pushEvent(lines, o) {
  lines.push(
    'BEGIN:VEVENT',
    `UID:${o.uid}`,
    `DTSTAMP:${o.stamp}`,
    `DTSTART;VALUE=DATE:${o.start}`,
    `DTEND;VALUE=DATE:${nextDay(o.start)}`,
  );
  if (o.rrule) lines.push(`RRULE:${o.rrule}`);
  if (o.exdates && o.exdates.length) lines.push(`EXDATE;VALUE=DATE:${o.exdates.join(',')}`);
  lines.push(
    `SUMMARY:${escText(o.summary)}`,
    `DESCRIPTION:${escText(o.description)}`,
    'TRANSP:TRANSPARENT',
  );
  if (o.trigger) {
    lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${escText(o.summary)}`, `TRIGGER:${o.trigger}`, 'END:VALARM');
  }
  lines.push('END:VEVENT');
}

/**
 * expenses: the expenses to include
 * from: first month to add events for (YYYY-MM)
 * reminder: a key of REMINDERS
 * fmt: money formatter
 * Returns { ics, count } where count is the number of expenses written.
 */
export function buildICS(expenses, { from, reminder = '1d', fmt, now = new Date() }) {
  const stamp = now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const trigger = (REMINDERS[reminder] || REMINDERS['1d']).trigger;
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Funds//Budget//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'X-WR-CALNAME:Funds due dates',
  ];
  let count = 0;

  for (const e of expenses) {
    const plan = calendarPlan(e, from);
    if (!plan) continue;
    // Contributions and transfers are optional, so they read as actions rather than bills.
    const verb = { roth: ['contribute', 'contribution'], savings: ['transfer', 'transfer'] }[e.type];
    const summary = verb ? `${e.name}: ${verb[0]} ${fmt(e.payment)}` : `${e.name} due: ${fmt(e.payment)}`;
    const kind = TYPES[e.type]?.label || 'Expense';
    const what = verb ? verb[1] : 'payment';
    const yearly = plan.kind === 'yearly';
    const monthName = yearly ? new Date(2000, e.renewMonth - 1, 1).toLocaleDateString(undefined, { month: 'long' }) : '';

    if (plan.kind === 'monthly' || yearly) {
      const rule = yearly
        ? ['FREQ=YEARLY', `BYMONTH=${e.renewMonth}`, ...byMonthDay(e.dueDay)]
        : ['FREQ=MONTHLY', ...byMonthDay(e.dueDay)];
      // Until the last day of the final month, so the last occurrence is kept.
      if (plan.until) rule.push(`UNTIL=${dueDate(plan.until, 31)}`);
      pushEvent(lines, {
        uid: `${e.id}@funds`,
        stamp,
        start: dueDate(plan.first, e.dueDay),
        rrule: rule.join(';'),
        exdates: plan.exclude.map((k) => dueDate(k, e.dueDay)),
        summary,
        description: yearly
          ? `Yearly ${kind.toLowerCase()} of ${fmt(e.payment)}, renews every ${monthName} ${e.dueDay}. Added from Funds.`
          : `${kind} ${what} of ${fmt(e.payment)}, ${verb ? 'on' : 'due on'} the ${ordinal(e.dueDay)} each month. Added from Funds.`,
        trigger,
      });
    } else {
      plan.months.forEach((k, i) => {
        const after = plan.months.length - i - 1;
        const description = e.type === 'bnpl'
          ? `Pay later payment of ${fmt(e.payment)}. ${after ? `${after} more after this one.` : 'Last payment.'} Added from Funds.`
          : `One time ${what} of ${fmt(e.payment)}. Added from Funds.`;
        pushEvent(lines, {
          uid: `${e.id}-${k}@funds`,
          stamp,
          start: dueDate(k, e.dueDay),
          summary,
          description,
          trigger,
        });
      });
    }
    count += 1;
  }

  lines.push('END:VCALENDAR');
  return { ics: `${lines.map(fold).join('\r\n')}\r\n`, count };
}

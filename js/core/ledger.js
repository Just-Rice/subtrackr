/* ledger.js — what everything costs and when it is charged. Pure functions of
 * the saved state; the calendar, overview, budgets and alerts all read from it.
 *
 * Totals are carried in USD and converted for display. A subscription split
 * with others (shareCount) counts only your share everywhere.
 */

(function (ST) {
'use strict';

const M = ST.money, D = ST.dates, U = ST.util;

function share(sub) { return Math.max(1, sub.shareCount || 1); }

/* one charge, your share */
function chargeUsd(sub) { return M.toUsd(sub.amount, sub.cur) / share(sub); }
function monthlyUsd(sub) { return chargeUsd(sub) * M.cycle(sub.cycle).perMonth; }

function activeSubs(st) { return st.subs.filter(function (s) { return s.active; }); }
function subsMonthlyUsd(st) { return U.sum(activeSubs(st), monthlyUsd); }

/* the date a schedule hangs from; a trial with no payment date starts when it ends */
function anchor(sub) { return sub.nextDate || sub.trialEnds || ''; }

function nextCharge(sub) {
  const a = anchor(sub);
  if (!sub.active || !a) return null;
  const from = sub.trialEnds && sub.trialEnds > D.todayStr() ? sub.trialEnds : D.todayStr();
  return D.nextOnOrAfter(a, sub.cycle, from);
}

/* Every charge in [from, to]. The saved date is the next payment, so earlier ones
   this month are worked out backwards: something due on the 5th of January was
   paid on the 5th of December, unless its first payment or free trial says
   otherwise. Nothing is guessed further back than the start of this month. */
function chargeDates(sub, from, to) {
  const a = anchor(sub);
  if (!a) return [];
  const floor = [from, D.monthBounds(D.monthKey(D.todayStr())).from].sort()[1];
  const day = D.parseYmd(a).getDate();
  const back = [];
  let d = D.stepBack(a, sub.cycle, day);
  let guard = 0;
  while (d >= floor && guard++ < 400) { if (d <= to) back.unshift(d); d = D.stepBack(d, sub.cycle, day); }
  return back.concat(D.occurrences(a, sub.cycle, from, to)).filter(function (x) {
    return (!sub.trialEnds || x >= sub.trialEnds) && (!sub.since || x >= sub.since);
  });
}

function subSpendCat(sub) { return sub.group ? groupSpendCat(sub.group) : 'subscriptions'; }

/* ── expenses ── */

function expenseUsd(e) { return M.toUsd(e.amount, e.cur); }

function expensesBetween(st, from, to) {
  return st.expenses.filter(function (e) { return e.date >= from && e.date <= to; });
}

/* An expense linked to a subscription on the bill is that subscription's charge
   showing up on a statement, and counting both would double it. Once the
   subscription is off the bill nothing else counts it, so the line does. A
   charge that was refunded cost nothing. */
function looseExpenses(list, st) {
  const on = {};
  if (st) st.subs.forEach(function (s) { if (s.active) on[s.id] = true; });
  return list.filter(function (e) { return e.claim !== 'refunded' && (!e.subId || (!!st && !on[e.subId])); });
}

function monthSpendUsd(st, key) {
  const b = D.monthBounds(key);
  return U.sum(looseExpenses(expensesBetween(st, b.from, b.to), st), expenseUsd);
}

/* { rootCategory: usd } for a month: loose expenses plus each active
   subscription's monthly equivalent */
function categoryTotals(st, key, opts) {
  const o = opts || {};
  const out = {};
  function add(cat, v) { const r = spendRoot(cat); out[r] = (out[r] || 0) + v; }
  const b = D.monthBounds(key);
  looseExpenses(expensesBetween(st, b.from, b.to), st).forEach(function (e) { add(e.cat, expenseUsd(e)); });
  if (!o.expensesOnly) activeSubs(st).forEach(function (s) { add(subSpendCat(s), monthlyUsd(s)); });
  return out;
}

/* ── events ── */

const KIND_ORDER = { trial: 0, credit: 1, fee: 2, charge: 3 };

/* everything dated in [from, to]:
   { date, kind: charge|fee|credit|trial, title, detail, usd, color, ref: { type, id } } */
function events(st, from, to) {
  let out = [];
  activeSubs(st).forEach(function (s) {
    chargeDates(s, from, to).forEach(function (d) {
      out.push({ date: d, kind: 'charge', title: s.name, detail: s.tierName || M.cycle(s.cycle).label,
                 usd: chargeUsd(s), color: s.color, ref: { type: 'sub', id: s.id } });
    });
    /* the last day you can cancel is the day before the first charge */
    if (s.trialEnds) {
      const cancelBy = D.addDays(s.trialEnds, -1);
      if (cancelBy >= from && cancelBy <= to) {
        out.push({ date: cancelBy, kind: 'trial', title: s.name + ' trial', detail: 'Last day to cancel',
                   usd: chargeUsd(s), color: s.color, ref: { type: 'sub', id: s.id } });
      }
    }
  });
  if (ST.cardvalue) out = out.concat(ST.cardvalue.events(st, from, to));
  return out.sort(function (a, b) {
    return a.date < b.date ? -1 : a.date > b.date ? 1 : KIND_ORDER[a.kind] - KIND_ORDER[b.kind];
  });
}

/* the next n money-moving events from today */
function upcoming(st, n, days) {
  const from = D.todayStr();
  return events(st, from, D.addDays(from, days || 60))
    .filter(function (e) { return e.kind === 'charge' || e.kind === 'fee'; })
    .slice(0, n);
}

ST.ledger = { share: share, chargeUsd: chargeUsd, monthlyUsd: monthlyUsd, activeSubs: activeSubs,
              subsMonthlyUsd: subsMonthlyUsd, nextCharge: nextCharge, chargeDates: chargeDates, subSpendCat: subSpendCat,
              expenseUsd: expenseUsd, expensesBetween: expensesBetween, looseExpenses: looseExpenses,
              monthSpendUsd: monthSpendUsd, categoryTotals: categoryTotals, events: events, upcoming: upcoming };

})(window.ST = window.ST || {});

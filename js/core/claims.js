/* claims.js — charges that should not have happened.
 *
 * Cancelling with a service and being charged anyway is the worst thing this
 * app can find, so it is looked for on every statement import. A claim is not
 * a record of its own: it is an expense linked to a subscription that was off
 * the bill when the money went out. expense.claim says how far it has got:
 * nothing yet, 'sent' (the refund message has gone), 'refunded', or 'settled'
 * (let go).
 */

(function (ST) {
'use strict';

const D = ST.dates, M = ST.money, L = ST.ledger;

/* cards post a charge a day or three after it is made */
const POSTING_DAYS = 3;

function offDate(sub) { return sub.active ? '' : (sub.cancelledAt || sub.pausedAt || ''); }

/* a charge made before the cancellation that only reached the statement after it */
function latePosting(sub, off, date) {
  return D.daysBetween(off, date) <= POSTING_DAYS &&
    L.chargeDates(sub, D.addDays(date, -POSTING_DAYS), off).length > 0;
}

/* → [{ expense, sub, kind: 'cancelled' | 'paused', status: 'new' | 'sent' }], newest first */
function list(st) {
  const byId = {};
  st.subs.forEach(function (s) { byId[s.id] = s; });
  return st.expenses.filter(function (e) {
    const sub = byId[e.subId];
    if (!sub || e.amount <= 0 || e.claim === 'refunded' || e.claim === 'settled') return false;
    const off = offDate(sub);
    return !!off && e.date > off && !latePosting(sub, off, e.date);
  }).map(function (e) {
    const sub = byId[e.subId];
    return { expense: e, sub: sub, kind: sub.cancelledAt ? 'cancelled' : 'paused', status: e.claim === 'sent' ? 'sent' : 'new' };
  }).sort(function (a, b) { return a.expense.date < b.expense.date ? 1 : -1; });
}

function day(s) { return D.fmtDate(s, { day: 'numeric', month: 'long' }); }

/* "four days after you cancelled" */
const WORDS = ['', 'the day', 'two days', 'three days', 'four days', 'five days', 'six days', 'a week'];
function gap(c) {
  const n = D.daysBetween(offDate(c.sub), c.expense.date);
  return (WORDS[n] || n + ' days') + ' after you cancelled';
}

/* the message to send the service, ready to paste */
function letter(c) {
  const s = c.sub, e = c.expense;
  const amount = M.fmtMoney(e.amount, e.cur);
  const trial = s.trialEnds && s.cancelledAt < s.trialEnds ? ', before my free trial ended on ' + day(s.trialEnds) : '';
  return 'I cancelled ' + s.name + (s.tierName ? ' ' + s.tierName : '') + ' on ' + day(s.cancelledAt) + trial +
    '. You charged me ' + amount + ' on ' + day(e.date) + '. Please refund the ' + amount +
    ' and confirm that the subscription is closed.';
}

/* incoming statement lines that pay an open claim back → those claims */
function paidBack(st, refunds) {
  const done = [];
  (refunds || []).forEach(function (r) {
    const hit = list(st).filter(function (c) {
      return c.expense.cur === r.cur && Math.abs(c.expense.amount - r.amount) < 0.01 && r.date >= c.expense.date &&
        !done.some(function (d) { return d.expense === c.expense; }) && ST.csv.matchSub({ subs: [c.sub] }, r.merchant);
    })[0];
    if (hit) done.push(hit);
  });
  return done;
}
function settle(st, refunds) {
  const done = paidBack(st, refunds);
  done.forEach(function (c) { c.expense.claim = 'refunded'; });
  return done;
}

ST.claims = { offDate: offDate, list: list, letter: letter, gap: gap, paidBack: paidBack, settle: settle };

})(window.ST = window.ST || {});

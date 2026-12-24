/* insights.js — things worth a notification, most urgent first.
 *
 * Priority: a charge after cancelling, a trial ending, a card credit about to
 * lapse, a budget overspent, a catalogue price change, then a renewal due.
 * Each alert has a stable id so a dismissal sticks. The words are written for a
 * lock screen: what happened, to what, by when. The decision slip on the bill
 * asks its own questions (questions.js) but shares these ids where it can, so
 * answering in one place silences the other.
 */

(function (ST) {
'use strict';

const D = ST.dates, L = ST.ledger, M = ST.money;

function claimAlerts(st) {
  if (!ST.claims) return [];
  return ST.claims.list(st).filter(function (c) { return c.status === 'new'; }).map(function (c) {
    const amount = M.fmtMoney(c.expense.amount, c.expense.cur);
    return {
      id: 'claim:' + c.expense.id, priority: 0, tone: 'warn', date: c.expense.date,
      title: c.sub.name + ' charged you ' + amount + (c.kind === 'cancelled' ? ' after you cancelled' : ' while it was paused'),
      body: c.kind === 'cancelled' ? 'The message to get it back is ready to send.' : 'Pausing in Subtrackr does not cancel it with ' + c.sub.name + '.',
      action: { route: '#/overview' }
    };
  });
}

function trialAlerts(st) {
  return L.activeSubs(st).filter(function (s) {
    const d = s.trialEnds ? D.daysUntil(s.trialEnds) : null;
    return d != null && d >= 0 && d <= 14;
  }).map(function (s) {
    const d = D.daysUntil(s.trialEnds);
    return {
      id: 'trial:' + s.id + ':' + s.trialEnds, priority: 1, tone: 'warn', date: s.trialEnds,
      title: s.name + ' stops being free ' + (d < 7 ? D.sayDay(s.trialEnds) : 'on ' + D.sayDay(s.trialEnds)),
      body: d === 0 ? 'It is ' + M.fmtMoney(s.amount, s.cur) + ' ' + M.every(s.cycle) + ' from today.'
        : 'Cancel by ' + (d === 1 ? 'tonight' : D.fmtLong(D.addDays(s.trialEnds, -1))) + ' or it takes ' + M.fmtMoney(s.amount, s.cur) + ' ' + M.every(s.cycle) + '.',
      action: { type: 'sub', id: s.id }
    };
  });
}

function renewalAlerts(st) {
  return L.activeSubs(st).map(function (s) { return { sub: s, date: L.nextCharge(s) }; })
    .filter(function (x) { return x.date && D.daysUntil(x.date) <= 2; })
    .map(function (x) {
      return {
        id: 'renew:' + x.sub.id + ':' + x.date, priority: 5, tone: 'info', date: x.date,
        title: x.sub.name + ' takes ' + M.fmtMoney(x.sub.amount, x.sub.cur) + ' ' + D.sayDay(x.date),
        body: x.sub.tierName || M.cycle(x.sub.cycle).label,
        action: { type: 'sub', id: x.sub.id }
      };
    });
}

/* every provider, filtered for dismissals, most urgent first */
function alerts(st) {
  let list = claimAlerts(st).concat(trialAlerts(st));
  if (ST.cardvalue) list = list.concat(ST.cardvalue.alerts(st));
  if (ST.budgets) list = list.concat(ST.budgets.alerts(st));
  if (ST.priceWatch) list = list.concat(ST.priceWatch.alerts(st));
  list = list.concat(renewalAlerts(st));
  return list.filter(function (a) { return !st.dismissed[a.id]; })
    .sort(function (a, b) { return a.priority - b.priority || (a.date < b.date ? -1 : 1); });
}

ST.insights = { alerts: alerts };

})(window.ST = window.ST || {});

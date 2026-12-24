/* questions.js — the decision slip: one keep-or-cancel question at a time.
 *
 * Everything the app could nag about is gathered here, put in order, and asked
 * once. Each question carries its own answer: what happens on yes, what is
 * remembered on no, and the sentence that says what just happened. Saying no
 * is stored in state.dismissed under the question's id, so it is not asked
 * again until something changes.
 */

(function (ST) {
'use strict';

const D = ST.dates, L = ST.ledger, M = ST.money, U = ST.util;

const LOW_USE = 4;           /* uses a month at or under which a subscription is worth asking about */

function site(sub) {
  const svc = SERVICE_BY_ID[sub.serviceId];
  return svc && svc.site ? svc.site : '';
}
function until(date) { return D.daysUntil(date) < 7 ? D.sayDay(date) : D.fmtDate(date, { day: 'numeric', month: 'long' }); }

/* ── what an answer does ── */

function cancel(sub, today) {
  sub.active = false;
  sub.cancelledAt = today || D.todayStr();
  delete sub.pausedAt;
}
function pause(sub, today) {
  sub.active = false;
  sub.pausedAt = today || D.todayStr();
  delete sub.cancelledAt;
}
function resume(sub) {
  sub.active = true;
  delete sub.cancelledAt;
  delete sub.pausedAt;
}

/* ── the questions ── */

function list(st) {
  const usd = function (v, o) { return M.fmtUsdAs(v, st.settings.currency, o); };
  const today = D.todayStr();
  const thisMonth = D.monthKey(today);
  const out = [];
  const asked = {};                     /* one question per subscription at a time */
  const subById = {};
  st.subs.forEach(function (s) { subById[s.id] = s; });

  function add(q) {
    if (st.dismissed[q.id] || (q.sub && asked[q.sub.id])) return;
    if (q.sub) asked[q.sub.id] = true;
    out.push(q);
  }
  function cancelQ(id, sub, rank, title, body, kept, extra) {
    add(Object.assign({ id: id, kind: 'cancel', rank: rank, sub: sub, title: title, body: body, site: site(sub),
      yes: 'I cancelled it', no: 'Keep it', yearUsd: L.monthlyUsd(sub) * 12,
      did: sub.name + ' is off your bill. We will watch for new charges.', kept: kept,
      apply: function () { cancel(sub); } }, extra));
  }

  /* charged for something that is only paused here */
  if (ST.claims) ST.claims.list(st).filter(function (c) { return c.kind === 'paused'; }).forEach(function (c) {
    add({ id: 'q:paused:' + c.expense.id, kind: 'paused', rank: 0, sub: c.sub, site: site(c.sub),
      title: c.sub.name + ' still charged you ' + M.fmtMoney(c.expense.amount, c.expense.cur) + '.',
      body: 'It went out on ' + D.fmtDate(c.expense.date, { day: 'numeric', month: 'long' }) + '. You paused it here, and that does not cancel it with ' + c.sub.name + '.',
      yes: 'I cancelled it now', no: 'Put it back on my bill', yearUsd: L.monthlyUsd(c.sub) * 12,
      did: c.sub.name + ' is cancelled. We will watch for new charges.', kept: c.sub.name + ' is back on your bill.',
      apply: function () { c.expense.claim = 'settled'; cancel(c.sub); },
      refuse: function () { resume(c.sub); } });
  });

  /* a free trial about to turn into a charge */
  L.activeSubs(st).filter(function (s) {
    const d = s.trialEnds ? D.daysUntil(s.trialEnds) : null;
    return d != null && d >= 0 && d <= 14;
  }).sort(function (a, b) { return a.trialEnds < b.trialEnds ? -1 : 1; }).forEach(function (s) {
    const d = D.daysUntil(s.trialEnds), price = M.fmtMoney(s.amount, s.cur) + ' ' + M.every(s.cycle);
    cancelQ('trial:' + s.id + ':' + s.trialEnds, s, 1,
      d === 0 ? s.name + ' stops being free today.' : s.name + ' is free until ' + until(s.trialEnds) + '.',
      (d === 0 ? 'It is ' + price + ' from now on.' : 'Then it is ' + price + '. The last day to cancel is ' +
        (d === 1 ? 'today.' : D.fmtLong(D.addDays(s.trialEnds, -1)) + '.')),
      'Kept ' + s.name + '. The first ' + M.fmtMoney(s.amount, s.cur) + ' goes out ' + (d === 0 ? 'today' : d === 1 ? 'tomorrow' : 'on ' + until(s.trialEnds)) + '.');
  });

  /* card credits about to lapse, as one question */
  if (ST.cardvalue) {
    const c = ST.cardvalue.claimable(st);
    if (c.soonUsd > 0 && c.soonDays <= 14) add({ id: 'q:credits:' + c.soonest, kind: 'go', rank: 2, yearUsd: 0,
      title: 'Your cards owe you ' + usd(c.soonUsd) + '.',
      body: 'It is gone after ' + D.fmtLong(c.soonest) + '.' + (c.soonNames.length ? ' That is ' + ST.bill.names(c.soonNames) + '.' : ''),
      yes: 'Show me', no: 'Not this time', kept: 'Fine. We will ask again when the next credits are running out.', go: '#/cards' });
  }

  /* the publisher changed the price */
  if (ST.priceWatch) L.activeSubs(st).forEach(function (s) {
    const ch = ST.priceWatch.changeFor(st, s);
    if (!ch) return;
    const up = ch.diffUsd > 0, now = M.fmtMoney(ch.now.amount, ch.now.cur), mine = M.fmtMoney(s.amount, s.cur);
    add({ id: 'price:' + s.id + ':' + ch.now.amount, kind: 'price', rank: 3, sub: s, yearUsd: 0,
      title: s.name + (up ? ' went up to ' : ' came down to ') + now + '.',
      body: 'It was ' + M.fmtMoney(ch.was.amount, ch.was.cur) + ' when you added it. That is about ' + usd(Math.abs(ch.yearUsd), { dec: 0 }) + ' a year ' + (up ? 'more.' : 'less.'),
      yes: 'I pay ' + now + ' now', no: 'I still pay ' + mine,
      did: s.name + ' is ' + now + ' on your bill now.', kept: s.name + ' stays at ' + mine + '.',
      apply: function () { ST.priceWatch.accept(s, ch, true); },
      refuse: function () { ST.priceWatch.accept(s, ch, false); } });
  });

  /* something regular on the statements that is not on the bill */
  if (ST.budgets) ST.budgets.recurring(st).forEach(function (r) {
    add({ id: 'recur:' + r.key, kind: 'track', rank: 3, yearUsd: 0, track: r.key,
      title: r.merchant + ' charges you ' + M.fmtMoney(r.amount, r.cur) + ' ' + M.every(r.cycle) + '.',
      body: 'It has done that ' + r.count + ' times, and it is not on your bill. A year of it is ' + usd(r.yearUsd, { dec: 0 }) + '.',
      yes: 'Put it on my bill', no: 'Not a subscription', kept: 'Left ' + r.merchant + ' in your spending.' });
  });

  /* an annual fee the card has not earned back */
  if (ST.cardvalue) st.cards.filter(function (c) { return c.active && c.feeDate && c.fee > 0; }).forEach(function (c) {
    const next = D.nextOnOrAfter(c.feeDate, 'yearly', today);
    if (D.daysBetween(today, next) > 30) return;
    const v = ST.cardvalue.value(st, c, today), back = v.creditsUsed + v.rewardsEarned + v.perks;
    if (back >= c.fee) return;
    add({ id: 'fee:' + c.id + ':' + next, kind: 'card', rank: 3, yearUsd: Math.max(0, M.toUsd(c.fee - back, c.cur)),
      title: c.name + ' wants ' + M.fmtMoney(c.fee, c.cur, { dec: 0 }) + ' ' + (D.daysUntil(next) < 2 ? D.sayDay(next) : 'on ' + until(next)) + '.',
      body: 'It has given you ' + M.fmtMoney(back, c.cur, { dec: 0 }) + ' back this year, so it is ' + M.fmtMoney(c.fee - back, c.cur, { dec: 0 }) + ' short of paying for itself.',
      yes: 'I closed it', no: 'Keep the card', did: c.name + ' is closed, and its fee is off your bill.', kept: 'Kept ' + c.name + '.',
      apply: function () { c.active = false; } });
  });

  /* over budget: nothing to undo, only worth knowing */
  if (ST.budgets) ST.budgets.status(st, thisMonth).filter(function (b) { return b.over; }).forEach(function (b) {
    add({ id: 'budget:' + b.budget.cat + ':' + thisMonth, kind: 'go', rank: 3, yearUsd: 0,
      title: b.cat.name + ' is ' + usd(-b.leftUsd, { dec: 0 }) + ' over budget.',
      body: 'You have spent ' + usd(b.spentUsd, { dec: 0 }) + ' of ' + usd(b.limitUsd, { dec: 0 }) + ' this month.',
      yes: 'See what it was', no: 'I know', kept: 'We will say no more about it this month.', go: '#/spending' });
  });

  /* barely used, or two of the same thing */
  L.activeSubs(st).forEach(function (s) {
    const n = s.uses[thisMonth];
    if (!n || n > LOW_USE) return;
    const each = L.monthlyUsd(s) / n;
    if (each < 3) return;
    cancelQ('q:use:' + s.id + ':' + thisMonth, s, 4,
      'You used ' + s.name + ' ' + (n === 1 ? 'once' : n === 2 ? 'twice' : n + ' times') + ' this month.',
      'That works out at ' + usd(each) + ' a time. Without it you keep ' + usd(L.monthlyUsd(s) * 12) + ' a year.',
      'Kept ' + s.name + '. We will ask again if next month is as quiet.');
  });
  const byGroup = {};
  L.activeSubs(st).forEach(function (s) { if (s.group) (byGroup[s.group] = byGroup[s.group] || []).push(s); });
  Object.keys(byGroup).forEach(function (g) {
    const same = byGroup[g];
    if (same.length < 2 || g === 'connect.mobile' || g === 'connect.home') return;
    const least = same.slice().sort(function (a, b) { return L.monthlyUsd(a) - L.monthlyUsd(b); })[0];
    if (L.monthlyUsd(least) <= 0) return;
    cancelQ('q:same:' + same.map(function (s) { return s.id; }).sort().join('+'), least, 4,
      'You are paying for ' + ST.bill.names(same.map(function (s) { return s.name; })) + '.',
      (same.length === 2 ? 'Both are ' : 'They are all ') + GROUP_BY_ID[g].name.toLowerCase() + '. ' + least.name + ' is the easiest to lose, at ' + usd(L.monthlyUsd(least) * 12) + ' a year.',
      same.length === 2 ? 'Kept both.' : 'Kept them all.',
      { yes: 'I cancelled ' + least.name, no: same.length === 2 ? 'Keep both' : 'Keep them all' });
  });

  /* paid with a card that gives nothing back for it, while another would */
  if (ST.cardvalue) L.activeSubs(st).forEach(function (s) {
    const cov = ST.cardvalue.coverFor(st, s);
    if (!cov || s.paidWith === cov.card.id) return;
    const other = st.cards.filter(function (c) { return c.id === s.paidWith; })[0];
    add({ id: 'q:cover:' + s.id + ':' + cov.card.id, kind: 'move', rank: 5, sub: s, yearUsd: cov.yearUsd,
      title: other ? s.name + ' is on the wrong card.' : 'Pay for ' + s.name + ' with ' + cov.card.name + '.',
      body: cov.card.name + ' pays back ' + usd(cov.yearUsd, { dec: 0 }) + ' of it a year.' + (other ? ' ' + other.name + ' has no credit for it.' : ''),
      yes: 'I moved it', no: 'Leave it', did: s.name + ' is on ' + cov.card.name + ' now.', kept: 'Left ' + s.name + ' where it is.',
      apply: function () { s.paidWith = cov.card.id; } });
  });

  return out.map(function (q, i) { return { q: q, i: i }; })
    .sort(function (a, b) { return a.q.rank - b.q.rank || a.i - b.i; }).map(function (x) { return x.q; });
}

/* → the sentence for the status strip */
function answer(st, q, yes) {
  if (yes) { if (q.apply) q.apply(); if (q.kind === 'go') st.dismissed[q.id] = true; return q.did || ''; }
  if (q.refuse) q.refuse(); else st.dismissed[q.id] = true;
  return q.kept;
}

/* "3 things to decide" */
function count(n) { return n === 1 ? 'One thing to decide' : U.plural(n, 'thing') + ' to decide'; }

ST.questions = { list: list, answer: answer, count: count, cancel: cancel, pause: pause, resume: resume };

})(window.ST = window.ST || {});

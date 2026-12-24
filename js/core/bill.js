/* bill.js — a month as one bill: what has gone out, what is still to go, and
 * the lines that were struck off. Pure functions of the saved state.
 */

(function (ST) {
'use strict';

const D = ST.dates, L = ST.ledger, M = ST.money, U = ST.util;

/* charged less often than monthly, so it makes its month an expensive one */
function rare(cycle) { return M.cycle(cycle).perMonth < 1; }

/* → { key, due, paid, undated, undatedRare, dueUsd, paidUsd, undatedUsd, totalUsd }
   row: { date, kind: 'sub' | 'fee', name, tier, usd, big, cut: '' | 'cancelled' | 'paused', color, ref } */
function month(st, key) {
  const b = D.monthBounds(key);
  const today = D.todayStr();
  const out = { key: key, due: [], paid: [], undated: [], undatedRare: [] };

  st.subs.forEach(function (s) {
    const off = ST.claims.offDate(s);
    if (!s.active && (!off || off < b.from)) return;       /* already off the bill when this month began */
    const row = function (date) {
      return { date: date, kind: 'sub', name: s.name, tier: s.tierName, usd: L.chargeUsd(s), big: rare(s.cycle),
               cut: '', color: s.color, ref: { type: 'sub', id: s.id } };
    };
    if (!s.nextDate && !s.trialEnds) {
      if (s.active) (rare(s.cycle) ? out.undatedRare : out.undated).push(Object.assign(row(''), rare(s.cycle) ? {} : { usd: L.monthlyUsd(s) }));
      return;
    }
    L.chargeDates(s, b.from, b.to).forEach(function (d) {
      const r = row(d);
      if (!s.active && d > off) {
        /* struck through for the month it was cancelled in, gone from the next */
        if (D.monthKey(off) !== key) return;
        r.cut = s.cancelledAt ? 'cancelled' : 'paused';
        out.due.push(r);
      } else (d < today ? out.paid : out.due).push(r);
    });
  });

  if (ST.cardvalue) {
    ST.cardvalue.events(st, b.from, b.to).filter(function (e) { return e.kind === 'fee'; }).forEach(function (e) {
      const r = { date: e.date, kind: 'fee', name: e.title, tier: e.detail, usd: e.usd, big: true, cut: '', color: e.color, ref: e.ref };
      (e.date < today ? out.paid : out.due).push(r);
    });
  }

  out.due.sort(function (x, y) { return x.date < y.date ? -1 : x.date > y.date ? 1 : 0; });
  out.paid.sort(function (x, y) { return x.date > y.date ? -1 : x.date < y.date ? 1 : 0; });   /* the latest first */
  const add = function (list) { return U.sum(list, function (r) { return r.cut ? 0 : r.usd; }); };
  out.dueUsd = add(out.due);
  out.paidUsd = add(out.paid);
  out.undatedUsd = add(out.undated);
  out.totalUsd = out.dueUsd + out.paidUsd + out.undatedUsd;
  return out;
}

function months(st, n) {
  const first = D.monthKey(D.todayStr());
  const out = [];
  for (let i = 0; i < n; i++) out.push(month(st, D.shiftMonth(first, i)));
  return out;
}

function names(list) {
  return list.length < 2 ? list.join('') : list.slice(0, -1).join(', ') + ' and ' + list[list.length - 1];
}
function nth(date) {
  const n = Number(date.slice(8, 10));
  const s = n % 100 > 10 && n % 100 < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th';
  return n + s;
}
function uniq(list) { return Array.from(new Set(list)); }

/* the sentence under the total */
function note(st, bill) {
  const usd = function (v) { return M.fmtUsdAs(v, st.settings.currency); };
  const live = bill.due.filter(function (r) { return !r.cut; });
  const day = function (d) { return D.fmtDate(d, { day: 'numeric', month: 'long' }); };
  if (bill.key !== D.monthKey(D.todayStr())) {
    const big = live.filter(function (r) { return r.big; });
    if (!live.length && !bill.undated.length) return 'Nothing is due this month.';
    if (!big.length) return 'A normal month. Nothing yearly lands in it.';
    const sum = usd(U.sum(big, function (r) { return r.usd; }));
    if (big.length > 1) return names(uniq(big.map(function (r) { return r.name; }))) + ' all land this month. Together they are ' + sum + ' of it.';
    return (big[0].kind === 'fee' ? 'The ' + big[0].name + ' lands on the ' + nth(big[0].date) + '. '
      : big[0].name + ' lands on the ' + nth(big[0].date) + ', and not again for a while. ') + 'It is ' + sum + ' of this bill.';
  }
  const left = bill.dueUsd + bill.undatedUsd;
  if (!bill.totalUsd) return 'Nothing is going out this month.';
  if (left <= 0) return 'All of it has gone out already.';
  const last = live.length ? live[live.length - 1].date : '';
  if (bill.paidUsd <= 0) {
    if (bill.undated.length) return 'None of it has gone out yet, as far as Subtrackr knows.';
    return live[0].date === last ? 'It all goes out on ' + day(last) + '.' : 'Nothing has gone out yet. The last charge is on ' + day(last) + '.';
  }
  return usd(bill.paidUsd) + ' has gone out already. The other ' + usd(left) +
    (bill.undated.length || !last ? ' is still to come.' : last === D.todayStr() ? ' goes today.' : ' goes by ' + day(last) + '.');
}

/* what to keep an eye on: credits running out and trials to cancel */
function watch(st, key) {
  const b = D.monthBounds(key), today = D.todayStr();
  return L.events(st, b.from < today ? today : b.from, b.to)
    .filter(function (e) { return e.kind === 'credit' || e.kind === 'trial'; });
}

ST.bill = { month: month, months: months, note: note, watch: watch, names: names, rare: rare };

})(window.ST = window.ST || {});

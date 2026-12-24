/* views/overview.js — the bill: the month as one figure, what has gone out and
 * what is still to go, and the pink slip that asks one question at a time.
 * The two other states it can be in are the first day (nothing on the bill
 * yet) and the bad day (a charge after cancelling), which goes on top.
 */

(function (ST) {
'use strict';

const U = ST.util, D = ST.dates, L = ST.ledger, M = ST.money, B = ST.bill, Q = ST.questions, UI = ST.ui;
const $ = UI.$, esc = U.esc;

function st() { return ST.app.state; }

const PAID_SHOWN = 5;
let monthAt = 0;                 /* 0 is this month */
let span = 3;                    /* months in the bars: 3, or a whole year */
let allPaid = false;
let starting = false;            /* the first-day screen stays up while the first few are added */
let answered = { n: 0, savedUsd: 0 };
let lastTotal = null;            /* so the figure rolls from what it was */
let questions = [];
let turn = 0;                    /* restarts the slip's feed animation */

/* ─────────────────────────────  lines  ───────────────────────────── */

function when(date) {
  if (!date) return '';
  const n = D.daysUntil(date);
  return n === 0 ? 'Today' : D.fmtDate(date, { weekday: 'short', day: 'numeric' });
}

function line(r, isPaid) {
  const cls = 'line' + (isPaid ? ' is-paid' : '') + (r.cut ? ' is-cut' : '') + (r.big && !r.cut && !isPaid ? ' is-big' : '');
  const under = r.cut === 'cancelled' ? 'Cancelled, watching for a charge' : r.cut === 'paused' ? 'Paused here only' : r.tier;
  return '<li><button class="' + cls + '" type="button" data-ref="' + esc(r.ref.type + ':' + r.ref.id) + '">' +
    '<span class="line-when">' + esc(when(r.date)) + '</span>' + UI.eventLogo(st(), r.ref, r.color, 28) +
    '<span class="line-main"><span class="line-name">' + esc(r.name) + '</span> <span class="line-sub">' + esc(under || '') + '</span></span>' +
    '<span class="line-amt">' + (r.cut ? '<span class="sr-only">not charged: </span>' : '') + UI.usd(r.usd) + '</span></button></li>';
}

function group(title, usd, rows, isPaid, after) {
  return '<section class="bill-group"><div class="bill-head"><h2>' + esc(title) + '</h2>' + (usd == null ? '' : '<strong>' + UI.usd(usd) + '</strong>') + '</div>' +
    '<ul class="lines">' + rows.map(function (r) { return line(r, isPaid); }).join('') + '</ul>' + (after || '') + '</section>';
}

function lists(b) {
  const out = [];
  if (b.due.length) out.push(group('To pay', b.dueUsd, b.due, false));
  if (b.undated.length) out.push(group('Some time this month', b.undatedUsd, b.undated, false,
    '<p class="muted">Open one and add its next payment date to see it on the right day.</p>'));
  if (b.paid.length) out.push(group('Paid', b.paidUsd, allPaid ? b.paid : b.paid.slice(0, PAID_SHOWN), true,
    b.paid.length > PAID_SHOWN ? '<button class="link-btn" type="button" data-allpaid>' + (allPaid ? 'Show fewer' : 'Show all ' + b.paid.length) + '</button>' : ''));
  if (b.undatedRare.length) out.push(group('No date yet', null, b.undatedRare, false,
    '<p class="muted">Not in the total, because Subtrackr does not know which month ' + (b.undatedRare.length === 1 ? 'it lands' : 'they land') + ' in.</p>'));
  const watch = B.watch(st(), b.key);
  if (watch.length) {
    out.push('<section class="bill-group"><div class="bill-head"><h2>Dates to watch</h2></div><ul class="lines">' + watch.map(function (e) {
      return '<li><button class="line" type="button" data-ref="' + esc(e.ref.type + ':' + e.ref.id) + '"><span class="line-when">' + esc(when(e.date)) + '</span>' +
        UI.eventLogo(st(), e.ref, e.color, 28) + '<span class="line-main"><span class="line-name">' + esc(e.kind === 'trial' ? e.title.replace(/ trial$/, '') : e.title) + '</span> ' +
        '<span class="line-sub">' + esc(e.kind === 'trial' ? 'Last day to cancel the free trial' : 'Gone after this day: ' + e.detail) + '</span></span>' +
        '<span class="line-amt">' + UI.usd(e.usd) + '</span></button></li>';
    }).join('') + '</ul></section>');
  }
  return out.length ? out.join('') : '<section class="bill-group"><div class="bill-head"><h2>To pay</h2><strong>' + UI.usd(0) + '</strong></div><p class="muted">Nothing is due.</p></section>';
}

/* ─────────────────────────────  months  ───────────────────────────── */

function bars(list) {
  const top = Math.max.apply(null, list.map(function (b) { return b.totalUsd; }).concat(1));
  return '<div class="bill-months" role="group" aria-label="Month">' + list.map(function (b, i) {
    const name = D.fmtDate(b.key + '-01', { month: 'long' }) + (i && b.key.slice(5) === '01' && span > 3 ? ' ' + b.key.slice(0, 4) : '');
    return '<button type="button" class="month-bar" data-month="' + i + '" aria-pressed="' + (i === monthAt) + '">' +
      '<span class="month-top"><span>' + esc(name) + '</span><span class="num">' + UI.usd(b.totalUsd) + '</span></span>' +
      '<span class="month-fill" style="width:' + (b.totalUsd / top * 100).toFixed(1) + '%"></span></button>';
  }).join('') + '<button class="link-btn" type="button" data-span>' + (span > 3 ? 'Show three months' : 'Show the whole year') + '</button></div>';
}

/* ─────────────────────────────  the slip  ───────────────────────────── */

function slip() {
  const q = questions[0];
  if (!q) {
    if (!answered.n) return '<p class="wrap quiet-line">Nothing to decide today. We ask here when a free trial ends, a price changes or something goes unused.</p>';
    return '<section class="slip" aria-label="Decide"><div class="wrap slip-row"><div class="slip-text"><h2 tabindex="-1" id="slipTitle">Nothing left to decide.</h2>' +
      '<p>' + (answered.savedUsd > 0 ? 'You took ' + UI.usd(answered.savedUsd) + ' a year off your bills.' : answered.n === 1 ? 'You looked at it and changed nothing. That counts.' : 'You looked at all ' + answered.n + ' and kept everything. That counts.') + '</p></div></div></section>';
  }
  return '<section class="slip" aria-label="Decide"><div class="wrap slip-row feed-' + (turn % 2) + '"><div class="slip-text">' +
      '<p class="slip-count">' + esc(Q.count(questions.length)) + '</p><h2 tabindex="-1" id="slipTitle">' + esc(q.title) + '</h2><p>' + esc(q.body) +
      (q.site ? ' <a href="https://' + esc(q.site) + '" target="_blank" rel="noopener">Open ' + esc(q.site) + '</a> to cancel it there first.' : '') + '</p></div>' +
    '<div class="slip-btns"><button class="btn btn-primary" type="button" data-answer="yes">' + esc(q.yes) + '</button>' +
      '<button class="btn" type="button" data-answer="no">' + esc(q.no) + '</button></div></div></section>';
}

function answer(yes) {
  const q = questions[0];
  if (!q) return;
  if (yes && q.track) return ST.views.spending.track(q.track);
  if (yes && q.go) { st().dismissed[q.id] = true; ST.app.save(q.title); ST.app.go(q.go); return; }
  const was = Object.assign({}, answered);
  turn++;
  ST.app.change('', function (s) {
    answered.n++;
    if (yes) answered.savedUsd += q.yearUsd || 0;
    return Q.answer(s, q, yes);
  }, { onUndo: function () { answered = was; turn++; } });
  const h = $('#slipTitle');
  if (h) h.focus({ preventScroll: true });
}

/* ─────────────────────────────  the bad day  ───────────────────────────── */

function claimPanel(c, more) {
  const e = c.expense, amount = M.fmtMoney(e.amount, e.cur), name = esc(c.sub.name);
  const sent = c.status === 'sent';
  return '<section class="claim" data-claim="' + esc(e.id) + '" aria-labelledby="claimTitle"><div class="wrap claim-row">' +
    '<div class="claim-what"><p class="big bad">' + amount + '</p>' +
      '<h2 id="claimTitle">' + (sent ? 'Now give ' + name + ' a few days.' : 'You cancelled ' + name + '. It charged you anyway.') + '</h2>' +
      '<p>' + (sent ? 'If they say no, ask your bank to dispute the ' + amount + '. This stays at the top until you have it back.'
        : 'It went out on ' + esc(D.fmtLong(e.date)) + ', ' + esc(ST.claims.gap(c)) + '.') + '</p>' +
      (more ? '<p class="muted">' + U.plural(more, 'more charge') + ' like this after you deal with this one.</p>' : '') + '</div>' +
    '<div class="slip slip-in claim-letter"><h3>' + (sent ? 'What you sent' : 'Send ' + name + ' this') + '</h3><p id="claimLetter">' + esc(ST.claims.letter(c)) + '</p>' +
      '<div class="slip-btns">' + (sent
        ? '<button class="btn btn-primary" type="button" data-claim-act="refunded">I got the refund</button><button class="btn" type="button" data-claim-act="settled">Let it go</button><button class="btn" type="button" data-claim-act="copy">Copy it again</button>'
        : '<button class="btn btn-primary" type="button" data-claim-act="copy">Copy the message</button><button class="btn" type="button" data-claim-act="forgot">I forgot to cancel</button>') + '</div></div>' +
    '</div></section>';
}

function claimAct(id, act) {
  const c = ST.claims.list(st()).filter(function (x) { return x.expense.id === id; })[0];
  if (!c) return;
  const name = c.sub.name;
  if (act === 'copy') {
    const blocked = function () {
      const p = $('#claimLetter'), sel = getSelection(), r = document.createRange();
      r.selectNodeContents(p); sel.removeAllRanges(); sel.addRange(r);
      UI.toast('Copying is blocked here. Press and hold the message to copy it.');
    };
    if (!navigator.clipboard) return blocked();
    navigator.clipboard.writeText(ST.claims.letter(c)).then(function () {
      if (c.status === 'sent') return UI.toast('Message copied again.');
      ST.app.change('Message copied. Send it to ' + name + '.', function () { c.expense.claim = 'sent'; });
    }, blocked);
  } else if (act === 'forgot') {
    ST.app.change('No harm done. ' + name + ' is back on your bill.', function () { Q.resume(c.sub); });
  } else if (act === 'refunded') {
    ST.app.change('Refund noted. This is settled.', function () { c.expense.claim = 'refunded'; });
  } else if (act === 'settled') {
    ST.app.change('Let go. It stays in your spending for the month.', function () { c.expense.claim = 'settled'; });
  }
}

/* ─────────────────────────────  the first day  ───────────────────────────── */

const POPULAR = [['netflix', 'Standard'], ['spotify', 'Individual'], ['ytpremium', 'Individual'], ['chatgpt', 'Plus'], ['amazonprime'], ['icloud'], ['disneyplus']];

function popular() {
  const region = UI.settings().region;
  return POPULAR.map(function (p) {
    const svc = SERVICE_BY_ID[p[0]];
    if (!svc || !ST.pricing.soldHere(svc, region)) return null;
    const cheap = ST.pricing.cheapestPaidTier(svc, region);
    const tier = (p[1] && ST.pricing.findTier(svc, p[1])) || (cheap && cheap.tier);
    const ch = tier && ST.pricing.tierCharge(tier, region);
    return ch && ch.amount > 0 ? { svc: svc, tier: tier, ch: ch } : null;
  }).filter(Boolean).slice(0, 4);
}

function firstDay() {
  const s = st(), n = s.subs.length, total = L.subsMonthlyUsd(s);
  const figure = '<span class="sr-only">' + UI.usd(total) + '</span><span aria-hidden="true" id="bigFigure"></span>';
  return '<div class="wrap first-day">' + UI.hero({ id: 'h-overview', title: n ? 'Your bill so far' : 'Your first bill', figure: figure,
      note: n ? 'That is ' + UI.usd(total * 12) + ' a year. Anything else?' : 'It is blank for now. Add what you remember. You can fix it later.' }) +
    '<section><h2>' + (n ? 'Add another you know you pay for' : 'Start with one you know you pay for') + '</h2><ul class="lines">' + popular().map(function (p) {
      const have = s.subs.some(function (x) { return x.serviceId === p.svc.id; });
      return '<li class="line">' + UI.logo(p.svc.name, p.svc.color, 32, p.svc.id) + '<span class="line-main"><span class="line-name">' + esc(p.svc.name) + '</span> <span class="line-sub">' + esc(p.tier.name) + '</span></span>' +
        '<span class="line-amt">' + UI.amt(p.ch.amount, p.ch.cur) + '</span><button class="btn" type="button" data-first="' + esc(p.svc.id) + '" aria-pressed="' + have + '" aria-label="' + esc(p.svc.name) + '">' + (have ? 'Added' : 'Add') + '</button></li>';
    }).join('') + '</ul><div class="row-btns">' +
      (n ? '<button class="btn btn-primary" type="button" data-first-done>Show me my bill</button><a class="btn" href="#/subs/browse">Search all ' + CATALOG.length + ' services</a>'
         : '<a class="btn btn-primary" href="#/subs/browse">Search all ' + CATALOG.length + ' services</a><button class="btn" type="button" data-add>Add something else</button>') + '</div></section></div>';
}

function toggleFirst(id) {
  const p = popular().filter(function (x) { return x.svc.id === id; })[0];
  if (!p) return;
  const have = st().subs.filter(function (x) { return x.serviceId === id; })[0];
  ST.app.change(have ? p.svc.name + ' is off your bill.' : p.svc.name + ' is on your bill.', function (s) {
    if (have) s.subs = s.subs.filter(function (x) { return x.serviceId !== id; });
    else s.subs.push(ST.store.cleanSub({ serviceId: p.svc.id, tierName: p.tier.name, name: p.svc.name, company: p.svc.company, group: p.svc.group, color: p.svc.color,
      amount: p.ch.amount, cur: p.ch.cur, cycle: p.ch.cycle, benefits: p.tier.benefits.slice(),
      quoted: { amount: p.ch.amount, cur: p.ch.cur, at: D.todayStr(), region: UI.settings().region } }));
  });
  const b = $('[data-first="' + id + '"]');
  if (b) b.focus();
}

/* ─────────────────────────────  the screen  ───────────────────────────── */

function render() {
  const s = st(), root = $('#billRoot');
  if (!s.subs.length) starting = true;
  if (starting) {
    root.innerHTML = firstDay();
    const now = L.subsMonthlyUsd(s);
    UI.roll($('#bigFigure'), lastTotal, now, function (v) { return UI.usd(v); });
    lastTotal = now;
    return;
  }
  const list = B.months(s, span);
  if (monthAt >= list.length) monthAt = 0;
  const b = list[monthAt];
  const name = D.fmtDate(b.key + '-01', { month: 'long' });
  questions = Q.list(s);
  const claims = ST.claims.list(s).filter(function (c) { return c.kind === 'cancelled'; });

  root.innerHTML = (claims.length ? claimPanel(claims[0], claims.length - 1) : '') +
    '<div class="wrap bill">' +
      UI.hero({ id: 'h-overview', title: 'Your ' + name + ' bill', note: esc(B.note(s, b)),
        figure: '<span class="sr-only">' + UI.usd(b.totalUsd) + '</span><span aria-hidden="true" id="bigFigure"></span>',
        extra: '<button class="link-btn" type="button" data-ai-action="ask" hidden>Ask about your money</button>' }) +
      bars(list) + '<div class="bill-lists">' + lists(b) + '</div><div class="bill-slip">' + slip() + '</div></div>';
  UI.roll($('#bigFigure'), lastTotal, b.totalUsd, function (v) { return UI.usd(v); });
  lastTotal = b.totalUsd;
}

function wire() {
  $('#billRoot').addEventListener('click', function (e) {
    const t = e.target;
    const m = t.closest('[data-month]');
    if (m) {
      monthAt = Number(m.dataset.month); allPaid = false; render();
      if (ST.ai) ST.ai.refresh();
      $('[data-month="' + monthAt + '"]').focus();
      return;
    }
    if (t.closest('[data-span]')) { span = span > 3 ? 3 : 12; if (monthAt >= span) monthAt = 0; ST.app.render(); $('[data-span]').focus(); return; }
    if (t.closest('[data-allpaid]')) { allPaid = !allPaid; ST.app.render(); return; }
    const a = t.closest('[data-answer]');
    if (a) return answer(a.dataset.answer === 'yes');
    const c = t.closest('[data-claim-act]');
    if (c) return claimAct(c.closest('[data-claim]').dataset.claim, c.dataset.claimAct);
    const f = t.closest('[data-first]');
    if (f) return toggleFirst(f.dataset.first);
    if (t.closest('[data-first-done]')) { starting = false; ST.app.render(); window.scrollTo(0, 0); $('#main').focus({ preventScroll: true }); return; }
    const ref = t.closest('[data-ref]');
    if (ref) { const i = ref.dataset.ref.indexOf(':'); ST.app.act({ type: ref.dataset.ref.slice(0, i), id: ref.dataset.ref.slice(i + 1) }); }
  });
}

ST.views = ST.views || {};
ST.views.overview = { wire: wire, render: render, leave: function () { starting = false; monthAt = 0; } };

})(window.ST = window.ST || {});

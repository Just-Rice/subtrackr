/* views/cards.js — what your cards owe you: credits to claim before they are
 * gone, then what each card has given back against its fee, and a browsable
 * list of cards for the US, UK and India.
 */

(function (ST) {
'use strict';

const U = ST.util, M = ST.money, D = ST.dates, L = ST.ledger, V = ST.cardvalue, UI = ST.ui;
const $ = UI.$, $$ = UI.$$, esc = U.esc;

function st() { return ST.app.state; }
function findCard(id) { return st().cards.filter(function (c) { return c.id === id; })[0]; }

let browseMarket = null;
let focusId = null;
let allTickets = false;
const TICKETS = 5;

function money(v, card, opts) { return M.fmtMoney(v, card.cur, opts); }

/* a card's figures in its own currency, with the display currency alongside when they differ */
function both(v, card, opts) {
  const own = money(v, card, opts);
  if (card.cur === UI.settings().currency) return own;
  return own + ' <span class="muted">(' + UI.amt(v, card.cur, opts) + ')</span>';
}

const SHORT = { 'American Express': 'Amex', 'Capital One': 'Cap One', 'Wells Fargo': 'Wells', 'Goldman Sachs': 'Apple',
                'Barclaycard': 'Barclays', 'HDFC Bank': 'HDFC', 'Axis Bank': 'Axis', 'ICICI Bank': 'ICICI', 'SBI Card': 'SBI' };
function short(issuer) { return SHORT[issuer] || String(issuer || '').split(' ')[0]; }

/* the card in its colour, with the issuer's logo on a white badge when one is bundled */
function chip(color, label, issuer) {
  const src = UI.logoSrc(issuer);
  return '<span class="cc-chip" aria-hidden="true" style="background:' + U.safeColor(color) + '">' +
    (src ? '<span class="cc-badge"><img src="' + esc(src) + '" alt="" loading="lazy" decoding="async"></span>' : esc(label || '')) + '</span>';
}

const CADENCE_LABEL = { monthly: 'a month', quarterly: 'a quarter', semiannual: 'every 6 months', yearly: 'a calendar year', cardyear: 'a card year', once: 'once' };

function periodName(now, cadence) {
  if (cadence === 'monthly') return D.fmtDate(now.from, { month: 'long' });
  if (cadence === 'quarterly') return now.key.slice(5) + ' ' + now.key.slice(0, 4);
  if (cadence === 'semiannual') return D.fmtDate(now.from, { month: 'short' }) + '–' + D.fmtDate(now.to, { month: 'short' });
  if (cadence === 'yearly') return now.key;
  if (cadence === 'cardyear') return 'this card year';
  return 'one time only';
}

/* ─────────────────────────────  your cards  ───────────────────────────── */

function ticket(x) {
  const c = x.card, cr = x.credit, days = x.now.daysLeft;
  const when = days === 0 ? 'Last day today' : days === 1 ? 'Gone after tomorrow' : 'Gone after ' + D.fmtDate(x.now.to, { day: 'numeric', month: 'long' });
  return '<li class="ticket" data-card="' + esc(c.id) + '">' + chip(c.color, short(c.issuer), c.issuer) +
    '<button class="ticket-main" type="button" data-log="' + esc(cr.id) + '"><span class="ticket-name">' + esc(cr.name) + '</span>' +
      '<span class="ticket-sub">' + esc(c.name) + '. ' + esc(when) + '.</span></button>' +
    '<span class="ticket-amt">' + money(x.now.available, c, { dec: x.now.available % 1 ? 2 : 0 }) + '</span>' +
    '<button class="btn" type="button" data-use="' + esc(cr.id) + '" aria-label="I used ' + esc(cr.name) + '">Used it</button></li>';
}

function heroFor(s, pf, owed) {
  const actions = '<div class="view-actions"><button class="btn" type="button" data-ai-action="cards" hidden>Keep or cancel?</button>' +
    '<a class="btn" href="#/cards/browse">Find a card</a></div>';
  let h;
  if (owed.items.length) h = { title: 'Your cards owe you', figure: UI.usd(owed.totalUsd, { dec: owed.totalUsd % 1 > 0.004 ? 2 : 0 }),
    note: (Math.abs(owed.soonUsd - owed.totalUsd) < 0.01 ? 'Claim it by ' : 'Claim ' + UI.usd(owed.soonUsd) + ' of it by ') +
      esc(owed.soonDays === 0 ? 'tonight' : owed.soonDays === 1 ? 'tomorrow' : D.fmtLong(owed.soonest)) + ' or it is gone.' };
  else h = { title: 'Your cards this year', figure: UI.usd(pf.netUsd, { sign: true, dec: 0 }), bad: pf.netUsd < 0,
    note: 'Nothing is about to run out. This is what they have given back so far, less their fees.' };
  return '<div class="hero-row">' + UI.hero(Object.assign({ id: 'h-cards' }, h)) + actions + '</div>';
}

function yearTable(pf) {
  const row = function (name, fee, back, left, net, cur) {
    const m = function (v, o) { return cur ? M.fmtMoney(v, cur, Object.assign({ dec: 0 }, o)) : UI.usd(v, Object.assign({ dec: 0 }, o)); };
    return '<th scope="row">' + name + '</th><td class="num">' + m(fee) + '</td><td class="num">' + m(back) + '</td><td class="num">' + m(left) + '</td>' +
      '<td class="num"><strong' + (net < 0 ? ' class="bad"' : '') + '>' + m(net, { sign: true }) + '</strong></td>';
  };
  return '<section class="card"><div class="card-head"><h2>This card year</h2></div><div class="table-wrap"><table>' +
    '<thead><tr><th>Card</th><th class="num">Fee</th><th class="num">Back so far</th><th class="num">Still to claim</th><th class="num">So far</th></tr></thead><tbody>' +
    pf.cards.map(function (v) { return '<tr>' + row(esc(v.card.name), v.fee, v.getting + v.fee, v.creditsRemaining, v.getting, v.card.cur) + '</tr>'; }).join('') +
    (pf.cards.length > 1 ? '<tr>' + row('All of them', pf.feesUsd, pf.netUsd + pf.feesUsd, pf.unclaimedUsd, pf.netUsd) + '</tr>' : '') +
    '</tbody></table></div><p class="muted" style="margin-top:10px">Use every credit and it could be ' + UI.usd(pf.potentialUsd, { sign: true, dec: 0 }) + ' by the end of the year.</p></section>';
}

function renderYours() {
  const s = st();
  const cards = s.cards.slice().sort(function (a, b) { return (b.active ? 1 : 0) - (a.active ? 1 : 0); });
  if (!cards.length) {
    return '<div class="hero-row">' + UI.hero({ id: 'h-cards', title: 'Your cards owe you', figure: UI.usd(0),
      note: 'Add a card and we list the money its fee already paid for, before it runs out.' }) +
      '<div class="view-actions"><a class="btn btn-primary" href="#/cards/browse">Find my card</a><button class="btn" type="button" data-card-custom>Mine isn’t listed</button></div></div>';
  }
  const pf = V.portfolio(s), owed = V.claimable(s);
  const shown = allTickets ? owed.items : owed.items.slice(0, TICKETS);
  return heroFor(s, pf, owed) +
    (shown.length ? '<ul class="tickets" aria-label="To claim">' + shown.map(ticket).join('') + '</ul>' +
      (owed.items.length > TICKETS ? '<button class="link-btn" type="button" data-tickets>' + (allTickets ? 'Show fewer' : 'Show all ' + owed.items.length) + '</button>' : '') : '') +
    (pf.cards.length ? yearTable(pf) : '') + cards.map(function (c) { return cardBox(c); }).join('');
}

function cardBox(c) {
  const s = st();
  const v = V.value(s, c);
  const d = V.def(c);
  const got = v.creditsUsed + v.rewardsEarned + v.perks;
  const total = Math.max(v.creditsPotential + v.rewardsProjected + v.perks, c.fee, 1);
  const feeAt = Math.min(1, c.fee / total) * 100;
  const next = v.cy.next;

  /* subscriptions its credits pay for */
  const covered = s.subs.filter(function (sub) {
    const cov = sub.active && V.coverFor(s, sub);
    return cov && cov.card.id === c.id;
  });
  /* where it is the best card you hold */
  const bestFor = SPEND_CATS.filter(function (cat) { return !cat.parent || cat.id === 'streaming'; }).filter(function (cat) {
    const b = V.bestCardFor(s, cat.id);
    return b && b.card.id === c.id && V.multiplier(c, cat.id) > 1;
  });
  const b = V.bonus(s, c);

  const credits = v.credits.filter(function (x) { return !x.credit.auto; });
  /* what needs attention first: unused this period and lapsing within a month */
  function urgent(x) { return x.now.available > 0 && (x.credit.cadence === 'monthly' || (x.now.daysLeft != null && x.now.daysLeft <= 31)); }
  const ordered = credits.slice().sort(function (a, b) {
    return (urgent(b) ? 1 : 0) - (urgent(a) ? 1 : 0) || (a.now.daysLeft == null ? 1e9 : a.now.daysLeft) - (b.now.daysLeft == null ? 1e9 : b.now.daysLeft);
  });
  const shown = ordered.filter(urgent);
  const folded = ordered.filter(function (x) { return !urgent(x); });
  function rows(list) { return list.map(creditRow).join(''); }
  function creditRow(x) {
    const cr = x.credit, now = x.now;
    const done = now.available <= 0;
    const lapse = now.daysLeft != null && !done ? (now.daysLeft === 0 ? 'last day' : U.plural(now.daysLeft, 'day') + ' left') : '';
    return '<li class="credit-row' + (done ? ' done' : '') + '">' +
      '<span class="credit-main"><span class="credit-name">' + esc(cr.name) + '</span>' +
      '<span class="credit-sub">' + money(cr.amount, c) + ' ' + esc(CADENCE_LABEL[cr.cadence]) + ', ' + esc(periodName(now, cr.cadence)) +
        (cr.note ? '. ' + esc(cr.note) : '') + '</span></span>' +
      '<span class="credit-state">' + (done ? '<span class="tag tag-good">Used</span>'
        : '<span class="num">' + money(now.available, c) + '</span> <span class="muted">' + esc(lapse) + '</span>') + '</span>' +
      '<button class="btn btn-sm" type="button" data-log="' + esc(cr.id) + '" aria-label="' + (done ? 'Change ' : 'Log use of ') + esc(cr.name) + '">' + (done ? 'Change' : 'Log use') + '</button></li>';
  }

  const auto = v.credits.filter(function (x) { return x.credit.auto; });

  return '<section class="card cardbox' + (c.active ? '' : ' paused') + '" id="card-' + esc(c.id) + '" data-card="' + esc(c.id) + '">' +
    '<div class="cardbox-head">' + chip(c.color, short(c.issuer), c.issuer) +
      '<div class="cardbox-title"><h2>' + esc(c.name) + (c.active ? '' : ' <span class="tag">Closed</span>') + '</h2>' +
        '<span class="muted">' + esc(c.issuer) + ', ' + (c.fee ? money(c.fee, c, { dec: 0 }) + ' a year' : 'no yearly fee') +
        (next ? '. The next year starts ' + esc(D.fmtDate(next, { day: 'numeric', month: 'long', year: 'numeric' })) + '.' : c.fee ? '. No fee date set.' : '.') + '</span></div>' +
      '<div class="cardbox-net"><span class="fig ' + (v.getting >= 0 ? '' : 'bad') + '">' + money(v.getting, c, { sign: true, dec: 0 }) + '</span>' +
        '<span class="muted">so far, could be ' + money(v.could, c, { sign: true, dec: 0 }) + '</span></div>' +
    '</div>' +
    '<div class="vbar" role="img" aria-label="' + esc('Returned ' + money(got, c, { dec: 0 }) + ' of a possible ' + money(total, c, { dec: 0 }) + '; the fee is ' + money(c.fee, c, { dec: 0 })) + '">' +
      '<span class="vbar-fill" style="width:' + Math.min(100, got / total * 100).toFixed(1) + '%"></span>' +
      (c.fee ? '<span class="vbar-fee" style="left:' + feeAt.toFixed(1) + '%" title="Annual fee"></span>' : '') +
    '</div>' +
    '<div class="vbar-legend"><span>Credits ' + money(v.creditsUsed, c, { dec: 0 }) + ' of ' + money(v.creditsPotential, c, { dec: 0 }) + '</span>' +
      '<span>Rewards ' + money(v.rewardsEarned, c, { dec: 0 }) + ' so far, about ' + money(v.rewardsProjected, c, { dec: 0 }) + ' a year</span>' +
      (v.perks ? '<span>Perks ' + money(v.perks, c, { dec: 0 }) + '</span>' : '') +
      (c.fee ? '<span>The red mark is the fee, ' + money(c.fee, c, { dec: 0 }) + '</span>' : '') + '</div>' +
    (v.breakEven > 0 && c.fee ? '<p class="note-warn">Use ' + money(v.breakEven, c, { dec: 0 }) + ' more in credits this card year and it pays for itself.</p>' : '') +
    (!Object.keys(c.spend).length && !L.activeSubs(s).some(function (x) { return x.paidWith === c.id; }) && !s.expenses.some(function (e) { return e.cardId === c.id; })
      ? '<p class="muted">No rewards are counted yet. They come from subscriptions and spending on this card, or from a monthly guess. <button class="link-btn" type="button" data-edit>Add a guess</button></p>' : '') +
    (credits.length ? '<h3 class="cardbox-sub">Credits this period</h3>' +
      (shown.length ? '<ul class="credit-list">' + rows(shown) + '</ul>' : '<p class="muted">Nothing runs out in the next month.</p>') +
      (folded.length ? '<details class="cardbox-more"><summary>Show ' + U.plural(folded.length, 'more credit') + '</summary>' +
        '<ul class="credit-list">' + rows(folded) + '</ul></details>' : '') : '') +
    (auto.length ? '<p class="muted">These arrive by themselves: ' + auto.map(function (x) { return esc(x.credit.name) + ' (' + money(x.credit.amount, c, { dec: 0 }) + ')'; }).join(', ') + '.</p>' : '') +
    (b ? '<div class="bonus"><div class="bar-top"><span><strong>Sign-up bonus</strong>, ' +
        (b.cash ? money(b.amount, c, { dec: 0 }) : b.amount.toLocaleString('en-US') + ' ' + esc(V.unitLabel(c))) +
        (b.cash ? '' : ', worth about ' + money(b.worth, c, { dec: 0 })) + '</span><span class="num">' + money(b.spent, c, { dec: 0 }) + ' of ' + money(b.required, c, { dec: 0 }) + '</span></div>' +
        UI.bar(b.spent / b.required) +
        '<span class="bar-note' + (!b.met && b.daysLeft != null && b.daysLeft <= 30 ? ' bad' : '') + '">' +
        (b.met ? 'Done. The bonus should land with your next statement.' :
          money(b.left, c, { dec: 0 }) + ' to go' + (b.deadline ? ' by ' + esc(D.fmtDate(b.deadline)) + ', ' + D.relDay(b.daysLeft) : '')) + '</span></div>' : '') +
    (covered.length ? '<p class="cardbox-line"><strong>Pays for:</strong> ' + covered.map(function (sub) {
        const cov = V.coverFor(s, sub);
        return esc(sub.name) + ' <span class="muted">(' + UI.usd(cov.yearUsd, { dec: 0 }) + ' a year)</span>';
      }).join(', ') + '</p>' : '') +
    (bestFor.length ? '<p class="cardbox-line"><strong>Your best card for:</strong> ' + bestFor.map(function (cat) {
        return esc(cat.name) + ' <span class="muted">(' + V.multiplier(c, cat.id) + (d && d.kind === 'cashback' ? '%' : 'x') + ')</span>';
      }).join(', ') + '</p>' : '') +
    (d && d.earnNotes.length ? '<details class="cardbox-more"><summary>Earning details</summary><ul class="benefits">' +
        d.earnNotes.map(function (n) { return '<li>' + esc(n) + '</li>'; }).join('') + '</ul></details>' : '') +
    '<div class="sub-actions">' +
      '<button class="link-btn" type="button" data-edit>Edit</button>' +
      '<button class="link-btn" type="button" data-toggle>' + (c.active ? 'I closed it' : 'It is open again') + '</button>' +
      '<button class="link-btn" type="button" data-remove>Remove</button>' +
    '</div></section>';
}

/* ─────────────────────────────  browse  ───────────────────────────── */

function earnSummary(d) {
  const pct = d.kind === 'cashback';
  return d.earn.slice().sort(function (a, b) { return b.x - a.x; }).map(function (e) {
    const name = e.cat === 'other' ? 'everything else' : (SPEND_CAT_BY_ID[e.cat] || {}).name || e.cat;
    const x = pct ? e.x + '%' : (e.x < 1 ? (e.x * 100).toFixed(e.x * 100 % 1 ? 1 : 0) + ' per 100' : e.x + 'x');
    return x + ' ' + name.toLowerCase();
  }).join(', ');
}

function creditsYear(d) {
  return U.sum(d.credits.filter(function (c) { return c.cadence !== 'once'; }), function (c) { return c.amount * V.PER_YEAR[c.cadence]; });
}

function renderBrowse() {
  const m = browseMarket || (CARD_MARKETS.indexOf(UI.settings().region) >= 0 ? UI.settings().region : 'US');
  browseMarket = m;
  const list = CARDS.filter(function (d) { return d.market === m; })
    .sort(function (a, b) { return b.fee - a.fee || a.name.localeCompare(b.name); });
  const held = {};
  st().cards.forEach(function (c) { if (c.cardId) held[c.cardId] = true; });

  return '<div class="view-head"><div><h1 id="h-cards">Find a card</h1><p class="sub">Terms as the issuers published them in October 2026. They change often, so check before you apply.</p></div>' +
    '<div class="view-actions"><button class="btn" type="button" data-card-custom>Add one that isn’t listed</button></div></div>' +
    '<div class="chips" role="group" aria-label="Country" style="margin-bottom:24px">' + CARD_MARKETS.map(function (code) {
      const r = REGION_BY_CODE[code];
      return '<button class="chip" type="button" data-market="' + code + '" aria-pressed="' + (code === m) + '">' + r.flag + ' ' + esc(r.name) + '</button>';
    }).join('') + '</div>' +
    '<div class="sub-list">' + list.map(function (d) {
      const yr = creditsYear(d);
      return '<article class="svc-card">' +
        '<div class="svc-top">' + chip(d.color, short(d.issuer), d.issuer) +
          '<div><div class="svc-name">' + esc(d.name) + (held[d.id] ? ' <span class="tag">Yours</span>' : '') +
            (d.closed ? ' <span class="tag">Closed to new applicants</span>' : '') + '</div>' +
          '<div class="svc-company">' + esc(d.issuer) + ', ' + (d.fee ? M.fmtMoney(d.fee, d.cur, { dec: 0 }) + ' a year' + (d.firstYearFree ? ', first year free' : '') : 'no yearly fee') + '</div></div>' +
        '</div>' +
        '<p class="svc-blurb">' + esc(d.blurb) + '</p>' +
        '<div class="svc-from">' + esc(earnSummary(d)) + '</div>' +
        (yr ? '<div class="svc-from">Credits worth up to <strong>' + M.fmtMoney(yr, d.cur, { dec: 0 }) + '</strong> a year</div>' : '') +
        '<div class="svc-actions">' +
          '<button class="link-btn" type="button" data-add-card="' + esc(d.id) + '" aria-label="Add ' + esc(d.name) + '"><strong>Add</strong></button>' +
          '<button class="link-btn" type="button" data-card-detail="' + esc(d.id) + '" aria-label="Details of ' + esc(d.name) + '">Details</button>' +
        '</div></article>';
    }).join('') + '</div>';
}

function openDetail(id) {
  const d = CARD_BY_ID[id];
  if (!d) return;
  UI.openModal(d.issuer + ' ' + d.name,
    '<p class="sub" style="margin-bottom:12px">' + esc(d.blurb) + '</p>' +
    '<dl class="kv"><dt>Annual fee</dt><dd>' + (d.fee ? M.fmtMoney(d.fee, d.cur, { dec: 0 }) + (d.firstYearFree ? ', first year free' : '') : 'None') + '</dd>' +
    '<dt>Rewards</dt><dd>' + esc(d.unit) + (d.kind === 'cashback' ? '' : ', valued at ' + d.cpp + (d.cur === 'INR' ? ' paise' : d.cur === 'GBP' ? 'p' : '¢') + ' each, which you can change') + '</dd>' +
    '<dt>Earning</dt><dd>' + esc(earnSummary(d)) + '</dd>' +
    (d.bonus ? '<dt>Welcome offer</dt><dd>' + (d.bonus.cash ? M.fmtMoney(d.bonus.amount, d.cur, { dec: 0 }) : d.bonus.amount.toLocaleString('en-US') + ' ' + esc(d.unit)) +
      (d.bonus.spend ? ' after ' + M.fmtMoney(d.bonus.spend, d.cur, { dec: 0 }) + ' in ' + d.bonus.months + ' months' : '') + (d.bonus.note ? '. ' + esc(d.bonus.note) : '') + '</dd>' : '') +
    '</dl>' +
    (d.earnNotes.length ? '<h3>Also</h3><ul class="benefits">' + d.earnNotes.map(function (n) { return '<li>' + esc(n) + '</li>'; }).join('') + '</ul>' : '') +
    (d.credits.length ? '<h3>Credits</h3><div class="table-wrap"><table><thead><tr><th>Credit</th><th class="num">Amount</th><th>How often</th><th class="num">A year</th></tr></thead><tbody>' +
      d.credits.map(function (c) {
        return '<tr><td>' + esc(c.name) + (c.covers.length ? ' <span class="muted">pays for ' + c.covers.map(function (sid) { return SERVICE_BY_ID[sid] ? esc(SERVICE_BY_ID[sid].name) : ''; }).filter(Boolean).join(', ') + '</span>' : '') +
          '</td><td class="num">' + M.fmtMoney(c.amount, d.cur) + '</td><td>' + esc(CADENCE_LABEL[c.cadence]) + '</td><td class="num">' +
          M.fmtMoney(c.amount * V.PER_YEAR[c.cadence], d.cur, { dec: 0 }) + '</td></tr>';
      }).join('') + '</tbody></table></div>' : '') +
    (d.perks.length ? '<h3>Perks</h3><ul class="benefits">' + d.perks.map(function (p) { return '<li>' + esc(p.name) + '</li>'; }).join('') + '</ul>' : '') +
    '<div class="modal-foot"><button class="btn" type="button" data-close>Close</button>' +
    '<button class="btn btn-primary" type="button" data-add-card="' + esc(d.id) + '">Add this card</button></div>', { wide: true });
}

/* ─────────────────────────────  add / edit  ───────────────────────────── */

function openForm(card, catalogId) {
  const editing = !!card;
  const d = catalogId ? CARD_BY_ID[catalogId] : (card ? V.def(card) : null);
  const draft = editing ? JSON.parse(JSON.stringify(card))
    : ST.store.cleanCard({ cardId: d ? d.id : '', cur: d ? d.cur : UI.region().cur });
  if (!editing && !d) draft.name = '';

  const cur = draft.cur;
  const spendCats = (function () {
    const ids = d ? d.earn.map(function (e) { return e.cat; }) : draft.customEarn.map(function (e) { return e.cat; });
    ['dining', 'groceries', 'other'].forEach(function (x) { if (ids.indexOf(x) === -1) ids.push(x); });
    Object.keys(draft.spend).forEach(function (x) { if (ids.indexOf(x) === -1) ids.push(x); });
    return ids;
  })();

  const perks = d ? d.perks : [];
  const bonusOffer = d && d.bonus && d.bonus.spend ? d.bonus : null;
  const defaultDeadline = draft.openedAt && bonusOffer ? D.addDays(addMonthsStr(draft.openedAt, bonusOffer.months), -1) : '';

  const body = '<form id="cardForm" novalidate>' +
    (d ? '<p class="sub" style="margin-bottom:14px">' + chip(d.color, short(d.issuer), d.issuer) + ' ' + esc(d.issuer) + ', ' + esc(earnSummary(d)) + '</p>' : '') +
    '<div class="field-row">' +
      '<div class="field"><label for="cName">Name</label><input id="cName" type="text" required value="' + esc(draft.name) + '" placeholder="' + (d ? esc(d.name) : 'My travel card') + '"></div>' +
      '<div class="field"><label for="cIssuer">Issuer</label><input id="cIssuer" type="text" value="' + esc(draft.issuer) + '"></div>' +
    '</div>' +
    '<div class="field-row three">' +
      '<div class="field"><label for="cFee">Yearly fee</label><input id="cFee" type="number" min="0" step="1" inputmode="decimal" value="' + esc(draft.fee) + '"></div>' +
      '<div class="field"><label for="cCur">Currency</label><select id="cCur">' + UI.currencyOptions(cur) + '</select></div>' +
      '<div class="field"><label for="cFeeDate">Next fee date</label><input id="cFeeDate" type="date" value="' + esc(draft.feeDate) + '">' +
        '<span class="field-hint">Credits start again on this day.</span></div>' +
    '</div>' +
    '<div class="field-row three">' +
      '<div class="field"><label for="cOpened">Opened</label><input id="cOpened" type="date" value="' + esc(draft.openedAt) + '"></div>' +
      '<div class="field"><label for="cCpp">Value of one ' + esc(d ? (d.kind === 'cashback' ? '% of cash back' : 'point') : 'point') + '</label>' +
        '<input id="cCpp" type="number" min="0" max="100" step="0.05" value="' + esc(draft.cpp) + '"' + (d && d.kind === 'cashback' ? ' disabled' : '') + '>' +
        '<span class="field-hint">In hundredths of the currency (cents, pence, paise).</span></div>' +
      '<div class="field"><label for="cColor">Colour</label><input id="cColor" type="color" value="' + esc(U.safeColor(draft.color, '#4a5060')) + '" style="height:44px;padding:2px;width:100%"></div>' +
    '</div>' +
    '<fieldset class="fieldset"><legend>Monthly spending you put on it</legend>' +
      '<p class="field-hint" style="margin:0 0 10px">A guess is fine. Subscriptions and spending already on this card are counted on top.</p>' +
      '<div class="field-row three">' + spendCats.map(function (cat) {
        return '<div class="field"><label for="sp-' + cat + '">' + esc((SPEND_CAT_BY_ID[cat] || {}).name || cat) +
          (d ? ' <span class="muted">' + V.multiplier(Object.assign({}, draft, { cardId: d.id }), cat) + (d.kind === 'cashback' ? '%' : 'x') + '</span>' : '') + '</label>' +
          '<input id="sp-' + cat + '" data-spend="' + cat + '" type="number" min="0" step="10" inputmode="decimal" value="' + (draft.spend[cat] || '') + '" placeholder="0"></div>';
      }).join('') + '</div></fieldset>' +
    (perks.length ? '<fieldset class="fieldset"><legend>What the perks are worth to you a year</legend><div class="field-row">' +
      perks.map(function (p) {
        return '<div class="field"><label for="pk-' + p.id + '">' + esc(p.name) + '</label><input id="pk-' + p.id + '" data-perk="' + p.id + '" type="number" min="0" step="10" value="' + (draft.perks[p.id] || '') + '" placeholder="0"></div>';
      }).join('') + '</div></fieldset>' : '') +
    (bonusOffer ? '<fieldset class="fieldset"><legend>Sign-up bonus</legend>' +
      '<label class="check"><input type="checkbox" id="cBonus"' + (draft.bonus ? ' checked' : '') + '> Track ' +
        (bonusOffer.cash ? M.fmtMoney(bonusOffer.amount, d.cur, { dec: 0 }) : bonusOffer.amount.toLocaleString('en-US') + ' ' + esc(d.unit)) +
        ' after ' + M.fmtMoney(bonusOffer.spend, d.cur, { dec: 0 }) + ' in ' + bonusOffer.months + ' months</label>' +
      '<div class="field-row"><div class="field"><label for="cBonusDeadline">Deadline</label><input id="cBonusDeadline" type="date" value="' + esc(draft.bonus && draft.bonus.deadline || defaultDeadline) + '"></div>' +
      '<div class="field"><label for="cBonusSpent">Spent so far</label><input id="cBonusSpent" type="number" min="0" step="10" value="' + esc(draft.bonus ? draft.bonus.spent : 0) + '">' +
        '<span class="field-hint">Spending logged on the card counts by itself.</span></div></div></fieldset>' : '') +
    (!d ? customFields(draft) : '') +
    '<div class="modal-foot"><button type="button" class="btn" data-close>Cancel</button>' +
    '<button type="submit" class="btn btn-primary">' + (editing ? 'Save' : 'Add this card') + '</button></div></form>';

  UI.openModal(editing ? 'Edit ' + draft.name : d ? 'Add ' + d.issuer + ' ' + d.name : 'A card that isn’t listed', body, { focus: d ? '#cFeeDate' : '#cName' });
  const form = $('#cardForm');
  form.addEventListener('input', UI.markDirty);
  if (!d) wireCustomFields();

  $('#cOpened').addEventListener('change', function () {
    const dl = $('#cBonusDeadline');
    if (dl && !dl.value && this.value && bonusOffer) dl.value = D.addDays(addMonthsStr(this.value, bonusOffer.months), -1);
  });

  form.addEventListener('submit', function (ev) {
    ev.preventDefault();
    const spend = {};
    $$('[data-spend]', form).forEach(function (i) { const n = parseFloat(i.value); if (n > 0) spend[i.dataset.spend] = n; });
    const perkVals = {};
    $$('[data-perk]', form).forEach(function (i) { const n = parseFloat(i.value); if (n > 0) perkVals[i.dataset.perk] = n; });
    const bonusOn = $('#cBonus') && $('#cBonus').checked;
    const name = $('#cName').value.trim() || (d ? d.name : '');
    if (!name) { $('#cName').focus(); UI.toast('Give the card a name.'); return; }
    const rec = ST.store.cleanCard(Object.assign({}, draft, {
      name: name,
      issuer: $('#cIssuer').value.trim(),
      fee: parseFloat($('#cFee').value) || 0,
      cur: $('#cCur').value,
      feeDate: $('#cFeeDate').value,
      openedAt: $('#cOpened').value,
      cpp: d && d.kind === 'cashback' ? 1 : parseFloat($('#cCpp').value),
      color: $('#cColor').value,
      spend: spend, perks: perkVals,
      bonus: bonusOn ? { spent: parseFloat($('#cBonusSpent').value) || 0, deadline: $('#cBonusDeadline').value, done: false } : null,
      customCredits: d ? draft.customCredits : readCustomCredits(),
      customEarn: d ? draft.customEarn : readCustomEarn()
    }));
    const isNew = !findCard(rec.id);
    UI.closeModal(true);
    /* a new card shows what it owes you first; an edited one stays in view */
    if (!isNew) focusId = rec.id;
    ST.app.change(isNew ? rec.name + ' is with your cards.' : rec.name + ' is updated.', function (s) {
      const i = s.cards.findIndex(function (x) { return x.id === rec.id; });
      if (i >= 0) s.cards[i] = rec; else s.cards.push(rec);
    }, { go: isNew ? '#/cards' : '' });
  });
}

function addMonthsStr(s, n) {
  const d = D.parseYmd(s);
  if (!d) return s;
  D.addMonths(d, n);
  return D.ymd(d);
}

/* custom cards: their own earn rates and credits */
function customFields(draft) {
  const catOpts = function (sel) { return UI.spendCatOptions(sel); };
  const cadOpts = function (sel) {
    return UI.optionList(['monthly', 'quarterly', 'semiannual', 'yearly', 'cardyear', 'once'].map(function (c) { return { value: c, label: CADENCE_LABEL[c] }; }), sel);
  };
  const earnRows = (draft.customEarn.length ? draft.customEarn : [{ cat: 'other', x: 1 }]).map(function (e) {
    return '<div class="field-row three earn-row"><div class="field"><select data-ecat aria-label="Category">' + catOpts(e.cat) + '</select></div>' +
      '<div class="field"><input data-ex type="number" min="0" step="0.25" value="' + e.x + '" aria-label="Points per unit"></div>' +
      '<div class="field"><button class="btn btn-sm" type="button" data-rm-row>Remove</button></div></div>';
  }).join('');
  const creditRows = draft.customCredits.map(function (c) {
    return '<div class="field-row three credit-edit"><div class="field"><input data-cname type="text" value="' + esc(c.name) + '" aria-label="Credit name"></div>' +
      '<div class="field"><input data-camount type="number" min="0" step="1" value="' + c.amount + '" aria-label="Amount"></div>' +
      '<div class="field"><select data-ccad aria-label="How often">' + cadOpts(c.cadence) + '</select></div></div>';
  }).join('');
  return '<fieldset class="fieldset"><legend>Earn rates</legend><p class="field-hint" style="margin:0 0 10px">Points (or % for cash back) per unit of currency, by category.</p>' +
      '<div id="earnRows">' + earnRows + '</div><button class="btn btn-sm" type="button" id="addEarn">+ Earn rate</button></fieldset>' +
    '<fieldset class="fieldset"><legend>Credits</legend><div id="creditRows">' + creditRows + '</div>' +
      '<button class="btn btn-sm" type="button" id="addCredit">+ Credit</button></fieldset>';
}

function wireCustomFields() {
  $('#addEarn').addEventListener('click', function () {
    $('#earnRows').insertAdjacentHTML('beforeend', '<div class="field-row three earn-row"><div class="field"><select data-ecat aria-label="Category">' +
      UI.spendCatOptions('dining') + '</select></div><div class="field"><input data-ex type="number" min="0" step="0.25" value="2" aria-label="Points per unit"></div>' +
      '<div class="field"><button class="btn btn-sm" type="button" data-rm-row>Remove</button></div></div>');
  });
  $('#addCredit').addEventListener('click', function () {
    $('#creditRows').insertAdjacentHTML('beforeend', '<div class="field-row three credit-edit"><div class="field"><input data-cname type="text" placeholder="Travel credit" aria-label="Credit name"></div>' +
      '<div class="field"><input data-camount type="number" min="0" step="1" placeholder="Amount" aria-label="Amount"></div>' +
      '<div class="field"><select data-ccad aria-label="How often">' +
      UI.optionList(['monthly', 'quarterly', 'semiannual', 'yearly', 'cardyear', 'once'].map(function (c) { return { value: c, label: CADENCE_LABEL[c] }; }), 'yearly') +
      '</select></div></div>');
  });
  $('#earnRows').addEventListener('click', function (e) {
    const b = e.target.closest('[data-rm-row]');
    if (b) b.closest('.earn-row').remove();
  });
}

function readCustomEarn() {
  return $$('#earnRows .earn-row').map(function (r) {
    return { cat: $('[data-ecat]', r).value, x: parseFloat($('[data-ex]', r).value) || 0 };
  });
}
function readCustomCredits() {
  return $$('#creditRows .credit-edit').map(function (r) {
    return { name: $('[data-cname]', r).value.trim(), amount: parseFloat($('[data-camount]', r).value) || 0, cadence: $('[data-ccad]', r).value };
  }).filter(function (c) { return c.name && c.amount > 0; });
}

/* ─────────────────────────────  credit logging  ───────────────────────────── */

/* v of a credit is used this period */
function logCredit(card, cr, v) {
  ST.app.change('', function (s) {
    const now = V.creditNow(card, cr), key = cr.cadence === 'once' ? 'once' : now.key;
    const log = card.creditLog[cr.id] = card.creditLog[cr.id] || {};
    if (v > 0) log[key] = Math.min(cr.amount, v); else delete log[key];
    const left = V.claimable(s).totalUsd;
    return (v > 0 ? 'Used ' + money(Math.min(cr.amount, v), card) + ' of ' + cr.name + '.' : cr.name + ' is not used yet.') +
      (left > 0 ? ' Your cards owe you ' + UI.usd(left) + '.' : ' Nothing else is about to run out.');
  });
}

function openLog(card, creditId) {
  const cr = V.credits(card).filter(function (x) { return x.id === creditId; })[0];
  if (!cr) return;
  const now = V.creditNow(card, cr);
  UI.openModal(cr.name,
    '<form id="logForm" novalidate><p class="sub" style="margin-bottom:12px">' + esc(card.name) + ' gives you ' + money(cr.amount, card) + ' ' + esc(CADENCE_LABEL[cr.cadence]) + '.' +
      (now.daysLeft != null ? ' It starts again on ' + esc(D.fmtDate(D.addDays(now.to, 1), { day: 'numeric', month: 'long' })) + '.' : '') + '</p>' +
    '<div class="field"><label for="logAmt">How much of it have you used?</label>' +
      '<input id="logAmt" type="number" min="0" max="' + cr.amount + '" step="0.01" inputmode="decimal" value="' + (now.used || cr.amount) + '"></div>' +
    '<div class="modal-foot"><button class="btn" type="button" data-close>Cancel</button>' +
      (now.used ? '<button class="btn" type="button" id="logClear">I haven’t used it</button>' : '') +
      '<button class="btn btn-primary" type="submit">Save</button></div></form>', { focus: '#logAmt' });
  function save(v) { UI.closeModal(true); logCredit(card, cr, v); }
  $('#logForm').addEventListener('submit', function (e) { e.preventDefault(); save(parseFloat($('#logAmt').value) || 0); });
  if ($('#logClear')) $('#logClear').addEventListener('click', function () { save(0); });
}

/* ─────────────────────────────  wiring  ───────────────────────────── */

function render(route) {
  const pane = route.sub === 'browse' ? 'browse' : 'yours';
  $('#cardsRoot').innerHTML = pane === 'yours' ? renderYours() : renderBrowse();
  if (focusId && pane === 'yours') {
    const el = $('#card-' + CSS.escape(focusId));
    if (el) el.scrollIntoView({ block: 'start' });
    focusId = null;
  }
}

function wire() {
  $('#cardsRoot').addEventListener('click', function (e) {
    const t = e.target;
    if (t.closest('[data-tickets]')) { allTickets = !allTickets; return ST.app.render(); }
    if (t.closest('[data-card-custom]')) return openForm(null, null);
    const add = t.closest('[data-add-card]');
    if (add) return openForm(null, add.dataset.addCard);
    const det = t.closest('[data-card-detail]');
    if (det) return openDetail(det.dataset.cardDetail);
    const mk = t.closest('[data-market]');
    if (mk) { browseMarket = mk.dataset.market; return ST.app.render(); }
    const box = t.closest('[data-card]');
    if (!box) return;
    const card = findCard(box.dataset.card);
    if (!card) return;
    const use = t.closest('[data-use]');
    if (use) { const x = V.credits(card).filter(function (y) { return y.id === use.dataset.use; })[0]; return logCredit(card, x, x.amount); }
    const log = t.closest('[data-log]');
    if (log) return openLog(card, log.dataset.log);
    if (t.closest('[data-edit]')) return openForm(card);
    if (t.closest('[data-toggle]')) return ST.app.change(card.active ? card.name + ' is closed, and its fee is off your bill.' : card.name + ' is open again.', function () { card.active = !card.active; });
    if (t.closest('[data-remove]')) ST.app.change(card.name + ' and what you logged on it are removed.', function (s) {
      s.cards = s.cards.filter(function (c) { return c.id !== card.id; });
      s.subs.forEach(function (x) { if (x.paidWith === card.id) x.paidWith = ''; });
    });
  });
  $('#modalBody').addEventListener('click', function (e) {
    const add = e.target.closest('[data-add-card]');
    if (add) { UI.closeModal(true); openForm(null, add.dataset.addCard); }
  });
}

ST.views = ST.views || {};
ST.views.cards = {
  wire: wire, render: render,
  openAdd: function () { ST.app.go('#/cards/browse'); },
  focus: function (id) { focusId = id; ST.app.render(); }
};

})(window.ST = window.ST || {});

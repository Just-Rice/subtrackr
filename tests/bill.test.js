const test = require('node:test');
const assert = require('node:assert/strict');
const { load, plain } = require('./load');

const TODAY = '2026-12-22';
function setup(state) {
  const ctx = load({ today: TODAY });
  const st = ctx.ST.store.sanitise(Object.assign({ version: 2 }, state));
  return { ST: ctx.ST, st };
}
const sub = o => Object.assign({ id: 'a', name: 'Audible', tierName: 'Premium Plus', amount: 14.95, cur: 'USD', cycle: 'monthly', active: true }, o);

test('a bill holds what has gone out and what is still to go', () => {
  const { ST, st } = setup({ subs: [
    sub({ id: 'n', name: 'Netflix', amount: 20, nextDate: '2026-12-24' }),
    sub({ id: 'd', name: 'Disney+', amount: 10, nextDate: '2027-01-05' })] });
  const b = ST.bill.month(st, '2026-12');
  assert.deepEqual(plain(b.due.map(r => [r.name, r.date])), [['Netflix', '2026-12-24']]);
  assert.deepEqual(plain(b.paid.map(r => [r.name, r.date])), [['Disney+', '2026-12-05']], 'due on 5 January means paid on 5 December');
  assert.equal(b.totalUsd, 30);
  assert.equal(ST.bill.note(st, b), '$10.00 has gone out already. The other $20.00 goes by 24 December.');
});

test('a first payment or a free trial is never shown as already paid', () => {
  const { ST, st } = setup({ subs: [
    sub({ id: 'x', nextDate: '2027-01-05', since: '2027-01-05' }),
    sub({ id: 'y', trialEnds: '2026-12-26' })] });
  const b = ST.bill.month(st, '2026-12');
  assert.equal(b.paid.length, 0);
  assert.deepEqual(plain(b.due.map(r => [r.ref.id, r.date])), [['y', '2026-12-26']], 'the trial’s first charge is on the bill');
  assert.equal(b.totalUsd, 14.95);
});

test('a month-end subscription keeps its day when worked out backwards', () => {
  const { ST } = setup({});
  ST.dates.setToday('2027-03-15');
  const dates = ST.ledger.chargeDates(sub({ nextDate: '2027-03-31' }), '2027-03-01', '2027-04-30');
  assert.deepEqual(plain(dates), ['2027-03-31', '2027-04-30']);
  assert.equal(ST.dates.stepBack('2027-03-31', 'monthly', 31), '2027-02-28');
});

test('subscriptions without a date still count, unless they are yearly', () => {
  const { ST, st } = setup({ subs: [sub({ id: 'm', amount: 10 }), sub({ id: 'y', name: 'Duolingo', amount: 84, cycle: 'yearly' })] });
  const b = ST.bill.month(st, '2026-12');
  assert.equal(b.totalUsd, 10);
  assert.deepEqual(plain(b.undatedRare.map(r => r.name)), ['Duolingo'], 'its month is unknown, so it is listed but not added');
});

test('an expensive month says why', () => {
  const { ST, st } = setup({ subs: [sub({ id: 'm', amount: 10, nextDate: '2026-12-24' }), sub({ id: 'y', name: 'Duolingo', amount: 84, cycle: 'yearly', nextDate: '2027-01-14' })] });
  const [dec, jan, feb] = ST.bill.months(st, 3);
  assert.deepEqual([dec.totalUsd, jan.totalUsd, feb.totalUsd], [10, 94, 10]);
  assert.match(ST.bill.note(st, jan), /Duolingo lands on the 14th.*\$84\.00 of this bill/);
  assert.match(ST.bill.note(st, feb), /normal month/);
});

test('cancelling strikes the line through this month and drops it from the next', () => {
  const { ST, st } = setup({ subs: [sub({ nextDate: '2026-12-24' })] });
  ST.questions.cancel(st.subs[0]);
  const again = ST.store.sanitise(st);
  assert.equal(again.subs[0].cancelledAt, TODAY, 'the date survives a save');
  const [dec, jan] = ST.bill.months(again, 2);
  assert.equal(dec.due[0].cut, 'cancelled');
  assert.equal(dec.totalUsd, 0);
  assert.equal(jan.due.length, 0);
});

test('a charge after cancelling is found, and counted as spending', () => {
  const { ST, st } = setup({
    subs: [sub({ active: false, cancelledAt: '2026-12-15', nextDate: '2026-12-20', trialEnds: '2026-12-20' })],
    expenses: [{ id: 'e', date: '2026-12-20', amount: 14.95, cur: 'USD', cat: 'streaming', merchant: 'AUDIBLE', subId: 'a', source: 'csv' }] });
  const [c] = ST.claims.list(st);
  assert.equal(c.kind, 'cancelled');
  assert.equal(ST.claims.gap(c), 'five days after you cancelled');
  assert.equal(ST.claims.letter(c), 'I cancelled Audible Premium Plus on 15 December, before my free trial ended on 20 December. ' +
    'You charged me $14.95 on 20 December. Please refund the $14.95 and confirm that the subscription is closed.');
  assert.equal(ST.ledger.monthSpendUsd(st, '2026-12'), 14.95, 'nothing else counts it once the subscription is off the bill');
  assert.match(ST.insights.alerts(st)[0].title, /Audible charged you \$14\.95 after you cancelled/);
});

test('the last charge before cancelling is not a claim, even when it posts late', () => {
  const { ST, st } = setup({
    subs: [sub({ active: false, cancelledAt: '2026-12-10', nextDate: '2026-12-09' })],
    expenses: [{ id: 'e', date: '2026-12-11', amount: 14.95, cur: 'USD', merchant: 'AUDIBLE', subId: 'a' }] });
  assert.equal(ST.claims.list(st).length, 0);
});

test('a refund on a later statement settles the claim', () => {
  const { ST, st } = setup({
    subs: [sub({ active: false, cancelledAt: '2026-12-01', nextDate: '2026-12-20' })],
    expenses: [{ id: 'e', date: '2026-12-20', amount: 14.95, cur: 'USD', merchant: 'AUDIBLE', subId: 'a' }] });
  const rows = [['Date', 'Description', 'Amount'], ['2026-12-21', 'AUDIBLE REFUND', '-14.95'], ['2026-12-21', 'TESCO', '9.00'], ['2026-12-21', 'PRET', '4.00']];
  const res = ST.csv.toExpenses(rows, ST.csv.guessMapping(rows, 'US'), { cur: 'USD', st });
  assert.equal(res.refunds.length, 1);
  assert.equal(ST.claims.settle(st, res.refunds).length, 1);
  assert.equal(ST.claims.list(st).length, 0);
  assert.equal(ST.ledger.monthSpendUsd(st, '2026-12'), 0, 'money that came back was not spent');
});

test('the slip asks the urgent thing first, and one thing per subscription', () => {
  const { ST, st } = setup({ subs: [
    sub({ id: 's', serviceId: 'spotify', group: 'audio.music', name: 'Spotify', amount: 13, uses: { '2026-12': 2 }, nextDate: '2026-12-28' }),
    sub({ id: 'm', serviceId: 'apple-music', group: 'audio.music', name: 'Apple Music', amount: 12, nextDate: '2027-01-03' }),
    sub({ trialEnds: '2026-12-26' })] });
  const qs = ST.questions.list(st);
  assert.equal(qs[0].title, 'Audible is free until Saturday.');
  assert.equal(qs[0].body, 'Then it is $14.95 a month. The last day to cancel is Friday 25 December.');
  assert.match(qs[1].title, /You used Spotify twice/);
  const subs = qs.filter(q => q.sub).map(q => q.sub.id);
  assert.equal(new Set(subs).size, subs.length);
});

test('answering the slip changes the bill, and undo puts every bit of it back', () => {
  const { ST, st } = setup({ subs: [sub({ trialEnds: '2026-12-26' })] });
  const before = JSON.stringify(st), snap = ST.store.snapshot(st);
  const said = ST.questions.answer(st, ST.questions.list(st)[0], true);
  assert.equal(said, 'Audible is off your bill. We will watch for new charges.');
  assert.equal(ST.bill.month(st, '2026-12').totalUsd, 0);
  assert.equal(ST.questions.list(st).length, 0);
  ST.store.restore(st, snap);
  assert.equal(JSON.stringify(st), before);
  ST.questions.answer(st, ST.questions.list(st)[0], false);
  assert.equal(ST.questions.list(st).length, 0, 'keeping it is remembered');
  assert.equal(st.subs[0].active, true);
});

test('records gain no fields until they are used, so sync does not see them as edited', () => {
  const { ST } = setup({});
  const s = ST.store.cleanSub(sub()), e = ST.store.cleanExpense({ amount: 1 });
  ['since', 'cancelledAt', 'pausedAt'].forEach(k => assert.ok(!(k in s), k));
  assert.ok(!('claim' in e));
});

test('an old cancelled subscription does not catch the charges of a new one', () => {
  const { ST } = setup({});
  const hit = ST.csv.matchSub({ subs: [sub({ id: 'old', active: false }), sub({ id: 'new' })] }, 'AUDIBLE.COM');
  assert.equal(hit.id, 'new');
});

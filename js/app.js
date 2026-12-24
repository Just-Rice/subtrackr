/* app.js — state, routing, settings and boot. Views live in js/views/, pure
 * logic in js/core/. Routes are hash paths (#/subs/browse) so the back button
 * and bookmarks work, and the page still runs from the filesystem.
 */

(function (ST) {
'use strict';

const S = ST.store, M = ST.money, U = ST.util, UI = ST.ui;
const $ = UI.$, $$ = UI.$$;

const VIEWS = ['overview', 'subs', 'cards', 'spending', 'calendar', 'data'];

const app = ST.app = { state: null, route: null };

/* ── saving ──
   Every change waits here until the browser has really kept it. If it will not,
   the strip says so until it does, and leaving the page asks first. */
let waiting = [];          /* what each unsaved change did, in its own words */
let failing = false;

function saved() {
  const was = failing;
  waiting = [];
  failing = false;
  if (was) { UI.clearTrouble(); UI.say('Saved. Nothing was lost.'); }
}
function notSaved() {
  const first = !failing;
  failing = true;
  UI.trouble(S.bytesUsed() ? 'Not saved yet. Keep this page open.' : 'Nothing is being saved on this device.', 'What to do', openUnsaved);
  if (first && $('#modal').hidden) openUnsaved();
}

app.save = function (what) {
  if (what) waiting.push(what);
  S.save(app.state, notSaved, saved);
  if (ST.account) ST.account.changed();
};

/* the worst moment this app has: the change is on screen and nowhere else */
function openUnsaved() {
  const s = app.state, kept = S.bytesUsed() > 0;
  const recent = waiting.slice(-4);
  UI.openModal(kept ? (waiting.length > 1 ? 'Your last ' + waiting.length + ' changes aren’t saved.' : 'Your last change isn’t saved.') : 'This browser won’t let Subtrackr save.',
    '<p class="lead">' + (kept
      ? 'Everything before ' + (waiting.length > 1 ? 'them is safe. Only these are waiting.' : 'it is safe. Only this one is waiting.')
      : 'What you add is here until you close the page, and then it is gone. A private window or blocked site data usually causes this.') + '</p>' +
    '<ul class="lines">' + recent.map(function (w) {
      return '<li class="line"><span class="line-main">' + U.esc(w) + '</span><strong class="bad">Waiting</strong></li>';
    }).join('') + (kept ? '<li class="line"><span class="line-main">Your ' + U.plural(s.subs.length, 'subscription') + ' and ' + U.plural(s.cards.length, 'card') +
      ' as they were before</span><strong>Safe</strong></li>' : '') + '</ul>' +
    '<div class="slip slip-in"><p>' + (kept ? 'Your browser may have run out of room. Clear some space and try again, or keep a copy as a file.'
      : 'Allow site data for this page and try again, or keep a copy as a file. You can load it back in Settings.') + '</p>' +
      '<div class="slip-btns"><button class="btn btn-primary" type="button" id="saveRetry">Try again</button>' +
      '<button class="btn" type="button" id="saveCopy">Save a copy as a file</button></div></div>');
  $('#saveRetry').addEventListener('click', function () {
    S.saveNowAsync(app.state).then(function (ok) {
      if (ok) { saved(); UI.closeModal(true); app.render(); } else UI.toast('Still no room. Your change is safe while this page is open.');
    });
  });
  $('#saveCopy').addEventListener('click', function () { app.downloadCopy(); });
}
app.downloadCopy = function () {
  UI.download('subtrackr-' + ST.dates.todayStr() + '.json', JSON.stringify(S.exportPayload(app.state), null, 2), 'application/json');
  UI.toast('Copy saved to your downloads. You can load it back in Settings.');
};
window.addEventListener('beforeunload', function (e) { if (failing) { e.preventDefault(); e.returnValue = ''; } });

/* ── changing things ──
   Everything a person does to their data goes through here, so every change is
   said out loud and can be taken back. fn may return the sentence instead. */
app.change = function (said, fn, opts) {
  const o = opts || {};
  const before = S.snapshot(app.state);
  const own = fn(app.state);
  const msg = typeof own === 'string' ? own : said;
  app.save(msg);
  if (o.go) app.go(o.go); else { app.render(); keepFocus(); }
  UI.say(msg, function () {
    S.restore(app.state, before);
    if (o.onUndo) o.onUndo();
    app.save('Undone');
    app.render();
    UI.say('Undone. It is back how it was.');
    keepFocus();
  });
};
/* the button that was pressed is often gone after the change */
function keepFocus() { if (document.activeElement === document.body && $('#modal').hidden) $('#main').focus({ preventScroll: true }); }

/* the same for a setting */
app.set = function (said, patch) {
  const was = {};
  Object.keys(patch).forEach(function (k) { was[k] = app.state.settings[k]; });
  function put(p) { Object.assign(app.state.settings, p); app.refreshChrome(); app.render(); }
  put(patch);
  app.save(said);
  UI.say(said, function () { put(was); app.save('Undone'); UI.say('Undone. It is back how it was.'); });
};

app.replaceState = function (next) {
  app.state = next;
  M.setRates(next.fx && next.fx.rates);
  UI.forgetUndo();
  ST.views.overview.leave();
};

/* ── where you are ── four sections, and the screens inside each */
const SECTIONS = {
  bill: [['#/overview', 'This month'], ['#/subs', 'Subscriptions'], ['#/calendar', 'Calendar'], ['#/subs/browse', 'Find a service'], ['#/subs/compare', 'Compare']],
  cards: [['#/cards', 'Your cards'], ['#/cards/browse', 'Find a card']],
  spending: [['#/spending', 'This month'], ['#/spending/budgets', 'Budgets']],
  settings: []
};
const SECTION_OF = { overview: 'bill', subs: 'bill', calendar: 'bill', cards: 'cards', spending: 'spending', data: 'settings' };
const ALIAS = { bill: 'overview', settings: 'data' };

function parseHash() {
  const h = (location.hash || '').replace(/^#\/?/, '');
  const parts = h.split('?')[0].split('/').filter(Boolean);
  const name = ALIAS[parts[0]] || parts[0];
  return { view: VIEWS.indexOf(name) >= 0 ? name : 'overview', sub: parts[1] || '',
           params: new URLSearchParams(h.split('?')[1] || '') };
}

app.go = function (hash) {
  if (location.hash === hash) onRoute(true); else location.hash = hash;
};

app.render = function () {
  const r = app.route;
  const section = SECTION_OF[r.view];
  VIEWS.forEach(function (v) { $('#view-' + v).hidden = v !== r.view; });
  $$('[data-section]').forEach(function (a) {
    if (a.dataset.section === section) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
  const tabs = SECTIONS[section];
  const here = '#/' + r.view + (r.sub && tabs.some(function (t) { return t[0] === '#/' + r.view + '/' + r.sub; }) ? '/' + r.sub : '');
  $('#subnav').hidden = !tabs.length;
  $('#subnav').innerHTML = tabs.map(function (t) {
    return '<a href="' + t[0] + '"' + (t[0] === here ? ' aria-current="page"' : '') + '>' + t[1] + '</a>';
  }).join('');
  /* on a phone the row scrolls sideways, so keep the current one in sight */
  const on = $('#subnav [aria-current]');
  if (on) $('#subnav').scrollLeft = on.offsetLeft - ($('#subnav').clientWidth - on.offsetWidth) / 2;
  const view = ST.views[r.view];
  if (view) view.render(r);
  if (ST.ai) ST.ai.refresh();
};

function onRoute(focus) {
  const from = app.route && app.route.view;
  app.route = parseHash();
  if (ST.views.overview.leave && from === 'overview' && app.route.view !== 'overview') ST.views.overview.leave();
  app.render();
  if (focus && $('#modal').hidden) {
    window.scrollTo(0, 0);
    $('#main').focus({ preventScroll: true });
  }
}

/* follow an alert or calendar item into whatever it is about */
app.act = function (ref) {
  if (!ref) return;
  if (ref.type === 'sub') {
    const sub = ST.views.subs.findSub(ref.id);
    if (sub) ST.views.subs.openForm(sub);
  } else if (ref.type === 'card') {
    app.go('#/cards');
    if (ST.views.cards.focus) ST.views.cards.focus(ref.id);
  } else if (ref.type === 'price') {
    const sub = ST.views.subs.findSub(ref.id);
    if (sub) ST.views.subs.openPriceChange(sub);
  } else if (ref.type === 'budget') {
    app.go('#/spending/budgets');
  } else if (ref.route) {
    app.go(ref.route);
  }
};

/* ── settings ── */

function buildSelects() {
  const s = app.state.settings;
  $('#regionSelect').innerHTML = REGIONS.slice().sort(function (a, b) { return a.name.localeCompare(b.name); })
    .map(function (r) {
      return '<option value="' + r.code + '"' + (r.code === s.region ? ' selected' : '') + '>' +
        r.flag + '  ' + U.esc(r.name) + '</option>';
    }).join('');
  $('#currencySelect').innerHTML = UI.currencyOptions(s.currency);
}

function applyTheme() {
  const t = app.state.settings.theme;
  document.documentElement.setAttribute('data-theme', t);
  document.documentElement.setAttribute('data-textsize', app.state.settings.textsize);
  if (ST.lock) ST.lock.savePrefs(app.state.settings);   /* so the lock screen matches */
  $('#themeSelect').value = t;
  $('#textSizeSelect').value = app.state.settings.textsize;
}

app.refreshChrome = function () { buildSelects(); applyTheme(); };

/* ── exchange rates ── */

function fxAgeHours() {
  const fx = app.state.fx;
  return fx && fx.at ? (Date.now() - fx.at) / 3600000 : Infinity;
}

app.refreshFx = function (manual) {
  if (!navigator.onLine) {
    if (manual) UI.toast('You are offline, so the built-in rates stay in use.');
    return Promise.resolve(false);
  }
  return fetch('https://open.er-api.com/v6/latest/USD')
    .then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    })
    .then(function (data) {
      /* the service answers errors with a 200 and result: "error" */
      if (!data || data.result === 'error' || !data.rates) throw new Error('bad payload');
      const keep = {};
      Object.keys(CURRENCIES).forEach(function (c) {
        if (typeof data.rates[c] === 'number' && data.rates[c] > 0) keep[c] = data.rates[c];
      });
      app.state.fx = { rates: keep, at: Date.now() };
      M.setRates(keep);
      /* saved here, but not a change to sync: every device refreshes rates on its
         own, and counting that would make two devices "both changed" every day */
      S.save(app.state, notSaved, saved);
      app.render();
      if (manual) UI.toast('Exchange rates are up to date.');
      return true;
    })
    .catch(function () {
      if (manual) UI.toast('The rate service did not answer. The rates you had are still in use.');
      return false;
    });
};

/* ── reminders and install ── */

const NOTIFIED = 'subtrackr.notified';
const ROUTE_FOR = { card: 'cards', budget: 'spending/budgets' };     /* everything else is on the bill */

/* Browsers only let a page notify while it is running, so reminders fire
   when the app is opened or brought back to the front, and at most once each. */
function notifyDue() {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  let sent = {};
  try { sent = JSON.parse(localStorage.getItem(NOTIFIED)) || {}; } catch (e) { /* storage blocked */ }
  ST.insights.alerts(app.state).filter(function (a) { return a.priority <= 3 && !sent[a.id]; }).slice(0, 3).forEach(function (a) {
    sent[a.id] = ST.dates.todayStr();
    const opts = { body: a.body, icon: 'icons/icon-192.png', tag: a.id,
                   data: { url: './#/' + (ROUTE_FOR[a.action && a.action.type] || 'overview') } };
    if (navigator.serviceWorker && navigator.serviceWorker.controller) {
      navigator.serviceWorker.ready.then(function (r) { r.showNotification(a.title, opts); });
    } else {
      try { new Notification(a.title, opts); } catch (e) { /* some browsers only allow it from a worker */ }
    }
  });
  /* forget anything older than two months */
  const cutoff = ST.dates.addDays(ST.dates.todayStr(), -60);
  Object.keys(sent).forEach(function (k) { if (sent[k] < cutoff) delete sent[k]; });
  try { localStorage.setItem(NOTIFIED, JSON.stringify(sent)); } catch (e) { /* storage blocked */ }
}

app.reminderState = function () {
  if (!('Notification' in window)) return 'unsupported';
  return Notification.permission;          /* default | granted | denied */
};
app.enableReminders = function () {
  if (!('Notification' in window)) return Promise.resolve('unsupported');
  return Notification.requestPermission().then(function (p) { if (p === 'granted') notifyDue(); return p; });
};

let installPrompt = null;
window.addEventListener('beforeinstallprompt', function (e) {
  e.preventDefault();
  installPrompt = e;
  if (app.route && app.route.view === 'data') app.render();
});
app.canInstall = function () { return !!installPrompt; };
app.install = function () {
  if (!installPrompt) return;
  installPrompt.prompt();
  installPrompt.userChoice.then(function () { installPrompt = null; app.render(); });
};

/* ── the "Add" chooser ── */

function openAddChooser() {
  const choices = [
    { id: 'catalogue', title: 'A subscription', body: 'Pick it from the list. ' + UI.region().name + ' prices are filled in.' },
    { id: 'custom', title: 'Something that isn’t listed', body: 'Rent, the gym, a local paper.' }
  ];
  if (ST.views.cards.openAdd) choices.push({ id: 'card', title: 'A credit card', body: 'Its fee, and what it owes you back.' });
  if (ST.views.spending.openExpense) choices.push({ id: 'expense', title: 'Something you bought', body: 'A one-off, typed in.' });
  if (ST.views.spending.openImport) choices.push({ id: 'statement', title: 'A bank statement', body: 'Finds charges you forgot about.' });
  UI.openModal('What are you adding?', '<div class="choice-list">' + choices.map(function (c) {
    return '<button class="choice" type="button" data-choice="' + c.id + '">' +
      '<span class="choice-text"><strong>' + U.esc(c.title) + '</strong><span>' + U.esc(c.body) + '</span></span></button>';
  }).join('') + '</div>');
}

function pickChoice(id) {
  UI.closeModal(true);
  if (id === 'catalogue') { app.go('#/subs/browse'); setTimeout(function () { $('#search').focus(); }, 0); }
  else if (id === 'custom') ST.views.subs.openForm(null);
  else if (id === 'card') { app.go('#/cards'); ST.views.cards.openAdd(); }
  else if (id === 'expense') ST.views.spending.openExpense();
  else if (id === 'statement') ST.views.spending.openImport();
}

function wire() {
  window.addEventListener('hashchange', function () { onRoute(true); });

  $('#regionSelect').addEventListener('change', function (e) {
    const r = REGION_BY_CODE[e.target.value];
    if (!r) return;
    app.set('Prices are for ' + r.name + ' now.', { region: r.code, currency: r.cur });
  });
  $('#currencySelect').addEventListener('change', function (e) {
    app.set('Totals are in ' + CURRENCIES[e.target.value].name + ' now.', { currency: e.target.value });
  });
  $('#themeSelect').addEventListener('change', function (e) {
    app.set({ auto: 'Subtrackr follows this device now.', light: 'Light it is.', dark: 'Dark it is.' }[e.target.value], { theme: e.target.value });
  });
  $('#textSizeSelect').addEventListener('change', function (e) {
    app.set('Text is ' + e.target.selectedOptions[0].textContent.toLowerCase() + ' now.', { textsize: e.target.value });
  });

  document.addEventListener('click', function (e) {
    if (e.target.closest('[data-add]')) openAddChooser();
  });
  $('#modalBody').addEventListener('click', function (e) {
    const c = e.target.closest('[data-choice]');
    if (c) pickChoice(c.dataset.choice);
  });
}

/* ── boot ── */

function boot(loaded) {
  app.state = loaded.state;
  M.setRates(app.state.fx && app.state.fx.rates);

  app.refreshChrome();
  UI.wireModal();
  UI.wireStrip();
  wire();
  VIEWS.forEach(function (v) { if (ST.views[v] && ST.views[v].wire) ST.views[v].wire(); });
  onRoute(false);

  if (loaded.from === 'v1') {
    /* write v2 straight away; the v1 key stays behind as a backup */
    S.saveNow(app.state);
    UI.say('Your subscriptions came with you to the new version.');
  } else if (loaded.from === 'blocked') {
    notSaved();
  }
  try {
    if (sessionStorage.getItem('subtrackr.erased')) { sessionStorage.removeItem('subtrackr.erased'); UI.say('Everything is erased. This is a fresh start.'); }
  } catch (e) { /* storage blocked */ }

  if (ST.account) ST.account.init();   /* only does anything for someone who signed in before */
  if (fxAgeHours() > 12) app.refreshFx(false);
  /* a tab left open for days would otherwise keep the rates it booted with */
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState !== 'visible') return;
    if (fxAgeHours() > 12) app.refreshFx(false);
    notifyDue();
    app.render();
  });
  notifyDue();
}

const first = S.load();
if (first.from === 'locked' && ST.lock) {
  /* the saved data is encrypted: nothing is shown until it is unlocked */
  ST.lock.showLockScreen(first.envelope).then(function (raw) { boot({ state: S.migrate(raw), from: 'v2' }); });
} else {
  boot(first);
  if (ST.lock && ST.lock.enabled()) ST.lock.watchIdle();
}

/* offline support — only over http(s); opening the file directly still works without it */
if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
  navigator.serviceWorker.register('sw.js').catch(function () { /* private mode, or blocked */ });
}

})(window.ST = window.ST || {});

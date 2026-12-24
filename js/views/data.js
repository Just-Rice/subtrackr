/* views/data.js — Settings below the display choices: the copy you keep, the
 * lock, sync, reminders, AI, exchange rates and how pricing works. */

(function (ST) {
'use strict';

const U = ST.util, D = ST.dates, S = ST.store, UI = ST.ui;
const $ = UI.$, esc = U.esc;

function st() { return ST.app.state; }

let pendingImport = null;

function render() {
  const s = st();
  const fx = s.fx && s.fx.at
    ? (function () {
        const h = (Date.now() - s.fx.at) / 3600000;
        const when = h < 1 ? 'less than an hour ago' : h < 48 ? U.plural(Math.round(h), 'hour') + ' ago' : Math.round(h / 24) + ' days ago';
        return 'Checked ' + esc(when) + ' with open.er-api.com.';
      })()
    : 'Using the built-in rates, which are close but not exact.';

  $('#dataRoot').innerHTML = '<div class="cols"><div class="col">' +
    '<section class="card"><div class="card-head"><h2>Your data</h2></div>' +
      '<p class="muted">' + kept(s) + ' Clearing this browser’s site data removes it, so keep a copy.</p>' +
      '<div class="row-btns">' +
        '<button class="btn" type="button" id="exportBtn">Save a copy as a file</button>' +
        '<button class="btn" type="button" id="importBtn">Load a copy</button>' +
        '<input type="file" id="importFile" accept="application/json,.json" aria-label="Load a copy" hidden>' +
        '<button class="btn btn-danger" type="button" id="wipeBtn">Erase everything</button>' +
      '</div></section>' +
    remindersHtml() +
    (ST.lock ? ST.lock.cardHtml() : '') +
    '</div><div class="col">' +
    (ST.account ? ST.account.cardHtml() : '') +
    (ST.sync ? ST.sync.cardHtml() : '') +
    (ST.ai ? ST.ai.cardHtml() : '') +
    '</div><section class="card"><div class="card-head"><h2>Exchange rates</h2></div>' +
      '<p class="muted">' + fx + ' They only change how totals are shown, never what a service costs.</p>' +
      '<div class="row-btns"><button class="btn" type="button" id="fxRefresh">Check again</button></div></section>' +
    '<section class="card"><div class="card-head"><h2>Where the prices come from</h2></div><div class="prose">' +
      '<p>Every price is the one the service publishes for the country you picked. Spotify Individual costs rupees in India and dollars in the United States, and those are two different prices, not one price converted.</p>' +
      '<p>Where there is no published local price, we work one out from the US price and what that country usually pays. Those are marked <span class="est-tag">est.</span></p>' +
      '<p>Card fees, credits and rewards are what each issuer published on the day we checked. Look at the issuer’s site before you apply.</p>' +
    '</div></section></div>';
}

/* "You have 9 subscriptions, 2 cards and 214 purchases here." */
function kept(s) {
  const parts = [[s.subs, 'subscription'], [s.cards, 'card'], [s.expenses, 'purchase'], [s.budgets, 'budget']]
    .filter(function (x) { return x[0].length; }).map(function (x) { return U.plural(x[0].length, x[1]); });
  if (!parts.length) return 'There is nothing here yet.';
  const bytes = S.bytesUsed();
  return 'You have ' + ST.bill.names(parts) + ' in this browser' + (bytes ? ', ' + Math.max(1, Math.round(bytes / 1024)) + ' KB in all.' : '.');
}

function remindersHtml() {
  const state = ST.app.reminderState();
  const status = {
    granted: 'On. When you open Subtrackr it tells you about trials ending, credits running out and charges you did not expect.',
    denied: 'Blocked in this browser’s settings for this page.',
    unsupported: 'This browser cannot show them.',
    default: 'Off.'
  }[state];
  return '<section class="card"><div class="card-head"><h2>Reminders</h2></div>' +
    '<p class="muted">' + status + ' A web page can only remind you while it is open. To be told every time, send your dates to your phone’s calendar.</p>' +
    '<div class="row-btns">' +
      (state === 'default' ? '<button class="btn" type="button" id="remindOn">Turn on reminders</button>' : '') +
      '<button class="btn" type="button" id="icsData">Send to my calendar app</button>' +
      (ST.app.canInstall() ? '<button class="btn" type="button" id="installBtn">Install as an app</button>' : '') +
    '</div></section>';
}

function confirmImport(incoming) {
  pendingImport = incoming;
  const holds = [[incoming.subs, 'subscription'], [incoming.cards, 'card'], [incoming.expenses, 'purchase']].map(function (x) { return U.plural(x[0].length, x[1]); });
  UI.openModal('Load this copy?',
    '<p class="lead">It holds ' + ST.bill.names(holds) + '.</p>' +
    '<p class="sub">Add it to what is here, or use it instead of what is here. Either way you can undo it.</p>' +
    '<div class="modal-foot">' +
      '<button class="btn" type="button" data-close>Cancel</button>' +
      '<button class="btn" type="button" data-import="replace">Use it instead</button>' +
      '<button class="btn btn-primary" type="button" data-import="merge">Add it to mine</button>' +
    '</div>', { onClose: function () { pendingImport = null; } });
}

function applyImport(mode) {
  const incoming = pendingImport;
  if (!incoming) return;
  pendingImport = null;
  UI.closeModal(true);
  if (mode === 'merge') {
    ST.app.change('', function (s) {
      const c = S.merge(s, incoming);
      return c.added + c.updated ? 'Loaded. ' + c.added + ' new and ' + c.updated + ' updated.' : 'Loaded. You already had all of it.';
    });
    return;
  }
  const before = st();
  function use(state, said, undo) {
    ST.app.replaceState(state);
    ST.app.save(said);
    ST.app.refreshChrome();
    ST.app.render();
    UI.say(said, undo);
  }
  use(incoming, 'Loaded. You have ' + U.plural(incoming.subs.length, 'subscription') + ' now.', function () { use(before, 'Undone. It is back how it was.'); });
}

function erase() {
  /* everything goes, sign-in and sync included: a device left signed in would
     upload this empty state over the copy in the account at the next change */
  (ST.account && ST.account.signedIn() ? ST.account.signOut().catch(function () { /* offline: forgotten locally anyway */ }) : Promise.resolve())
    .then(function () { return S.eraseDevice(); })
    .then(function () {
      try { sessionStorage.setItem('subtrackr.erased', '1'); } catch (e) { /* no message then */ }
      location.reload();
    });
}

function askErase() {
  UI.openModal('Erase everything?',
    '<p class="lead">' + kept(st()) + '</p>' +
    '<p>All of it goes, with your settings, the lock, and any sign-in or key kept here.' + (ST.account && ST.account.signedIn() ? ' The encrypted copy in your account stays.' : '') + '</p>' +
    '<div class="slip slip-in"><p><strong>This is the one thing Undo can’t bring back.</strong> Save a copy first and you can change your mind.</p>' +
      '<div class="slip-btns"><button class="btn btn-primary" type="button" id="eraseCopy">Save a copy first</button>' +
      '<button class="btn" type="button" id="eraseGo">Erase it all</button></div></div>');
  $('#eraseCopy').addEventListener('click', ST.app.downloadCopy);
  $('#eraseGo').addEventListener('click', erase);
}

function wire() {
  $('#dataRoot').addEventListener('click', function (e) {
    const id = e.target.closest('button') && e.target.closest('button').id;
    if (id === 'exportBtn') {
      ST.app.downloadCopy();
    } else if (id === 'importBtn') {
      $('#importFile').click();
    } else if (id === 'wipeBtn') {
      askErase();
    } else if (id === 'fxRefresh') {
      ST.app.refreshFx(true);
    } else if (id === 'remindOn') {
      ST.app.enableReminders().then(function (p) {
        UI.toast(p === 'granted' ? 'Reminders are on.' : 'This browser did not allow reminders.');
        render();
      });
    } else if (id === 'installBtn') {
      ST.app.install();
    } else if (id === 'icsData') {
      ST.ics.exportFile(st());
    }
  });

  $('#dataRoot').addEventListener('change', function (e) {
    if (e.target.id !== 'importFile') return;
    const input = e.target;
    const file = input.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = function () {
      input.value = '';
      const text = reader.result;
      if (ST.sync && ST.sync.isEncrypted(text)) {
        ST.sync.askPassphrase('What is its passphrase?').then(function (p) { return ST.sync.decrypt(text, p); })
          .then(function (payload) { confirmImport(S.parseImport(JSON.stringify(payload))); })
          .catch(function (err) { if (err.message !== 'cancelled') UI.toast(err.message); });
        return;
      }
      let incoming;
      try { incoming = S.parseImport(text); }
      catch (err) { UI.toast('That is not a Subtrackr copy. Nothing here has changed.'); return; }
      confirmImport(incoming);
    };
    reader.onerror = function () { input.value = ''; UI.toast('That file would not open. Nothing here has changed.'); };
    reader.readAsText(file);
  });

  $('#modalBody').addEventListener('click', function (e) {
    const b = e.target.closest('[data-import]');
    if (b) applyImport(b.dataset.import);
  });
  if (ST.sync) ST.sync.wire();
  if (ST.account) ST.account.wire();
  if (ST.lock) ST.lock.wire();
  if (ST.ai) ST.ai.wire();
}

ST.views = ST.views || {};
ST.views.data = { wire: wire, render: render, confirmImport: confirmImport };

})(window.ST = window.ST || {});

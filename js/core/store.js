/* store.js — the saved state: its shape, cleaning, migration, persistence,
 * import and export.
 *
 * v1 (subtrackr.v1) held subscriptions and settings side by side. v2 adds
 * cards, expenses and budgets, and nests the settings. The first load after an
 * upgrade copies v1 across and leaves the v1 key in place as a backup.
 *
 * Saved data can be hand-edited, imported from an old export, or written by a
 * future version, so every record goes through a whitelist that pins each field
 * to a known-good value before anything else reads it.
 */

(function (ST) {
'use strict';

const U = ST.util, D = ST.dates;

const KEY = 'subtrackr.v2';
const KEY_V1 = 'subtrackr.v1';
const VERSION = 2;

/* how often a card credit refills */
const CADENCES = ['monthly', 'quarterly', 'semiannual', 'yearly', 'cardyear', 'once'];
/* a charge that should not have happened: message sent, money back, or let go */
const CLAIMS = ['sent', 'refunded', 'settled'];
const TEXT_SIZES = ['small', 'medium', 'large', 'xlarge'];

function freshState() {
  return {
    version: VERSION,
    settings: { region: 'US', currency: 'USD', theme: 'auto', textsize: 'medium' },
    subs: [], cards: [], expenses: [], budgets: [],
    compare: [], csvMappings: {}, dismissed: {},
    fx: null            /* { rates: {...}, at: epochMs } */
  };
}

function arr(v) { return Array.isArray(v) ? v.filter(U.isObj) : []; }
function date(v) { return D.parseYmd(v) ? String(v) : ''; }
function cur(v, fallback) { return CURRENCIES[v] ? v : (fallback || 'USD'); }
function flag(v) { return v !== false && v !== 'false'; }

function cleanSettings(s) {
  const o = U.isObj(s) ? s : {};
  const region = REGION_BY_CODE[o.region] ? o.region : 'US';
  return {
    region: region,
    currency: cur(o.currency, REGION_BY_CODE[region].cur),
    theme: ['auto', 'light', 'dark'].indexOf(o.theme) === -1 ? 'auto' : o.theme,
    textsize: TEXT_SIZES.indexOf(o.textsize) === -1 ? 'medium' : o.textsize
  };
}

/* { 'YYYY-MM': count } — used for cost per use */
function cleanUses(v) {
  const out = {};
  if (!U.isObj(v)) return out;
  Object.keys(v).forEach(function (k) {
    if (/^\d{4}-\d{2}$/.test(k)) out[k] = Math.round(U.num(v[k], 0));
  });
  return out;
}

function cleanSub(s) {
  const q = U.isObj(s.quoted) && isFinite(Number(s.quoted.amount)) && CURRENCIES[s.quoted.cur] ? s.quoted : null;
  const out = {
    id: s.id ? String(s.id) : U.uid(),
    serviceId: U.str(s.serviceId),
    tierName: U.str(s.tierName),
    name: U.str(s.name).trim() || 'Untitled',
    company: U.str(s.company),
    group: GROUP_BY_ID[s.group] ? s.group : '',
    color: U.safeColor(s.color),
    amount: U.num(s.amount, 0),
    cur: cur(s.cur),
    cycle: ST.money.CYCLE_BY_ID[s.cycle] ? s.cycle : 'monthly',
    nextDate: date(s.nextDate),
    notes: U.str(s.notes),
    /* an export edited by hand can carry "false" — a truthy string */
    active: flag(s.active),
    benefits: Array.isArray(s.benefits) ? s.benefits.map(String) : [],
    paidWith: U.str(s.paidWith),
    trialEnds: date(s.trialEnds),
    shareCount: Math.min(20, Math.max(1, Math.round(U.num(s.shareCount, 1, 1)))),
    uses: cleanUses(s.uses),
    /* the catalogue price when this was added, so a later catalogue change shows up */
    quoted: q ? { amount: Number(q.amount), cur: q.cur, at: date(q.at), region: U.str(q.region) } : null
  };
  /* Only written when set: sync compares records as text, so a blank field added
     to every record would make each one look edited after an upgrade.
       since        the first payment, when nothing was charged before it
       cancelledAt  the day it was cancelled with the service; new charges are flagged
       pausedAt     the day it was taken off the bill without cancelling */
  if (date(s.since)) out.since = date(s.since);
  if (!out.active && date(s.cancelledAt)) out.cancelledAt = date(s.cancelledAt);
  else if (!out.active && date(s.pausedAt)) out.pausedAt = date(s.pausedAt);
  return out;
}

const PERIOD_KEY = /^(\d{4}(-\d{2}|-Q[1-4]|-H[12])?|cy-\d{4}-\d{2}-\d{2}|once)$/;

function cleanCreditLog(v) {
  const out = {};
  if (!U.isObj(v)) return out;
  Object.keys(v).forEach(function (creditId) {
    if (!U.isObj(v[creditId])) return;
    const periods = {};
    Object.keys(v[creditId]).forEach(function (k) {
      if (PERIOD_KEY.test(k)) periods[k] = U.num(v[creditId][k], 0);
    });
    out[creditId] = periods;
  });
  return out;
}

function numMap(v, keyOk) {
  const out = {};
  if (!U.isObj(v)) return out;
  Object.keys(v).forEach(function (k) { if (!keyOk || keyOk(k)) out[k] = U.num(v[k], 0); });
  return out;
}

function cleanCard(c) {
  const b = U.isObj(c.bonus) ? c.bonus : null;
  /* a card from the catalogue fills its own gaps */
  const d = (typeof CARD_BY_ID !== 'undefined' && CARD_BY_ID[c.cardId]) || {};
  return {
    id: c.id ? String(c.id) : U.uid(),
    cardId: U.str(c.cardId),
    name: U.str(c.name).trim() || d.name || 'Card',
    issuer: U.str(c.issuer) || d.issuer || '',
    color: U.safeColor(c.color, d.color || '#4a5060'),
    fee: U.num(c.fee, d.fee || 0),
    cur: cur(c.cur, d.cur),
    feeDate: date(c.feeDate),
    openedAt: date(c.openedAt),
    /* what one reward point is worth, in hundredths of the card's currency */
    cpp: Math.min(100, U.num(c.cpp, d.cpp || 1)),
    customCredits: arr(c.customCredits).map(function (cr) {
      return { id: cr.id ? String(cr.id) : U.uid(), name: U.str(cr.name).trim() || 'Credit',
               amount: U.num(cr.amount, 0),
               cadence: CADENCES.indexOf(cr.cadence) === -1 ? 'yearly' : cr.cadence,
               covers: Array.isArray(cr.covers) ? cr.covers.map(String) : [] };
    }),
    customEarn: arr(c.customEarn).map(function (e) {
      return { cat: SPEND_CAT_BY_ID[e.cat] ? e.cat : 'other', x: U.num(e.x, 1) };
    }),
    creditLog: cleanCreditLog(c.creditLog),
    spend: numMap(c.spend, function (k) { return !!SPEND_CAT_BY_ID[k]; }),
    perks: numMap(c.perks),
    bonus: b ? { spent: U.num(b.spent, 0), deadline: date(b.deadline), done: b.done === true } : null,
    active: flag(c.active),
    notes: U.str(c.notes)
  };
}

function cleanExpense(e) {
  const amount = Number(e.amount);
  const claim = CLAIMS.indexOf(e.claim) === -1 ? '' : e.claim;
  const tags = Array.isArray(e.tags) ? e.tags.map(function (t) { return String(t).trim(); }).filter(Boolean) : [];
  const out = {
    id: e.id ? String(e.id) : U.uid(),
    date: date(e.date) || D.todayStr(),
    /* negative is a refund */
    amount: isFinite(amount) ? amount : 0,
    cur: cur(e.cur),
    cat: SPEND_CAT_BY_ID[e.cat] ? e.cat : 'other',
    merchant: U.str(e.merchant).trim(),
    note: U.str(e.note),
    cardId: U.str(e.cardId),
    subId: U.str(e.subId),
    tags: Array.from(new Set(tags)),
    source: e.source === 'csv' ? 'csv' : 'manual'
  };
  if (claim) out.claim = claim;      /* only when set, for the same reason as in cleanSub */
  return out;
}

function cleanBudget(b) {
  return { id: b.id ? String(b.id) : U.uid(),
           cat: SPEND_CAT_BY_ID[b.cat] ? b.cat : 'other',
           amount: U.num(b.amount, 0), cur: cur(b.cur) };
}

/* two records sharing an id would make every edit hit both */
function uniqueIds(list) {
  const seen = {};
  return list.map(function (x) {
    if (seen[x.id]) x.id = U.uid();
    seen[x.id] = true;
    return x;
  });
}

function sanitise(raw) {
  const st = freshState();
  if (!U.isObj(raw)) return st;
  st.settings = cleanSettings(raw.settings);
  st.subs = uniqueIds(arr(raw.subs).map(cleanSub));
  st.cards = uniqueIds(arr(raw.cards).map(cleanCard));
  st.expenses = uniqueIds(arr(raw.expenses).map(cleanExpense));
  /* a statement line linked to a subscription is left out of spending (the
     subscription counts it); once the subscription is gone it must count again */
  const subIds = {};
  st.subs.forEach(function (s) { subIds[s.id] = true; });
  st.expenses.forEach(function (e) { if (e.subId && !subIds[e.subId]) e.subId = ''; });
  /* one budget per category; the last one written wins */
  const byCat = {};
  arr(raw.budgets).map(cleanBudget).forEach(function (b) { byCat[b.cat] = b; });
  st.budgets = Object.keys(byCat).map(function (k) { return byCat[k]; });
  st.compare = (Array.isArray(raw.compare) ? raw.compare : []).filter(function (id) { return SERVICE_BY_ID[id]; });
  if (U.isObj(raw.csvMappings)) {
    Object.keys(raw.csvMappings).forEach(function (k) {
      if (U.isObj(raw.csvMappings[k])) st.csvMappings[k] = raw.csvMappings[k];
    });
  }
  if (U.isObj(raw.dismissed)) {
    Object.keys(raw.dismissed).forEach(function (k) { if (raw.dismissed[k]) st.dismissed[k] = true; });
  }
  if (U.isObj(raw.fx) && U.isObj(raw.fx.rates) && isFinite(Number(raw.fx.at))) {
    const rates = {};
    Object.keys(raw.fx.rates).forEach(function (c) {
      const r = Number(raw.fx.rates[c]);
      if (CURRENCIES[c] && isFinite(r) && r > 0) rates[c] = r;
    });
    st.fx = { rates: rates, at: Number(raw.fx.at) };
  }
  return st;
}

/* any saved or exported shape → a clean v2 state */
function migrate(raw) {
  if (!U.isObj(raw)) return freshState();
  if (Number(raw.version) >= 2) return sanitise(raw);
  const st = sanitise({
    settings: { region: raw.region, currency: raw.currency, theme: raw.theme },
    subs: raw.subs, compare: raw.compare, fx: raw.fx
  });
  /* v1 never recorded the list price a subscription was added at. Assume the
     amount is it when the subscription came from the catalogue in the market's
     own currency, so a publisher's price rise since then can be spotted. */
  const local = REGION_BY_CODE[st.settings.region].cur;
  st.subs.forEach(function (s) {
    if (!s.quoted && SERVICE_BY_ID[s.serviceId] && s.tierName && s.cur === local && s.amount > 0) {
      s.quoted = { amount: s.amount, cur: s.cur, at: '', region: st.settings.region };
    }
  });
  return st;
}

function readJson(ls, key) {
  const raw = ls.getItem(key);
  if (!raw) return null;
  try { return JSON.parse(raw); } catch (e) { console.warn('Unreadable ' + key + ', ignoring it.', e); return null; }
}

/* → { state, from: 'v2' | 'v1' | 'new' | 'blocked' } */
function load(storage) {
  let ls;
  try { ls = storage || window.localStorage; ls.getItem(KEY); } catch (e) { return { state: freshState(), from: 'blocked' }; }
  const v2 = readJson(ls, KEY);
  if (v2 && v2.locked) return { state: freshState(), from: 'locked', envelope: v2 };   /* js/core/lock.js opens it */
  if (v2) return { state: migrate(v2), from: 'v2' };
  const v1 = readJson(ls, KEY_V1);
  if (v1) return { state: migrate(v1), from: 'v1' };
  return { state: freshState(), from: 'new' };
}

let saveTimer = null;

/* With the lock on, what is saved is encrypted with the unlocked data key.
   Encryption is asynchronous, so writes queue up in order. */
let lockKey = null;
let writing = Promise.resolve(true);
/* bumped by wipe(): an encrypted write still in flight must not bring erased data back */
let generation = 0;
function setLockKey(k) { lockKey = k; }

function saveNowAsync(state, storage) {
  clearTimeout(saveTimer);
  const ls = storage || window.localStorage;
  if (!lockKey) return Promise.resolve(saveNow(state, ls));
  const key = lockKey, snapshot = JSON.stringify(state), gen = generation;
  writing = writing.then(function () { return ST.vault.seal(key, JSON.parse(snapshot)); }).then(function (env) {
    if (gen !== generation) return false;
    const o = JSON.parse(env);
    o.locked = 1;
    try { ls.setItem(KEY, JSON.stringify(o)); return true; } catch (e) { return false; }
  }, function () { return false; });
  return writing;
}

function saveNow(state, storage) {
  if (lockKey) { saveNowAsync(state, storage); return true; }
  clearTimeout(saveTimer);
  try { (storage || window.localStorage).setItem(KEY, JSON.stringify(state)); return true; }
  catch (e) { return false; }
}
function save(state, onError, onOk) {
  clearTimeout(saveTimer);
  function done(ok) { if (ok) { if (onOk) onOk(); } else if (onError) onError(); }
  saveTimer = setTimeout(function () {
    if (lockKey) { saveNowAsync(state).then(done); return; }
    done(saveNow(state));
  }, 120);
}

/* ── undo ── what a change can touch. Settings are left out: they are switched
   back where they were switched, and undoing a removal must not flip the theme. */
const UNDOABLE = ['subs', 'cards', 'expenses', 'budgets', 'compare', 'csvMappings', 'dismissed'];
function snapshot(state) {
  const o = {};
  UNDOABLE.forEach(function (k) { o[k] = state[k]; });
  return JSON.stringify(o);
}
function restore(state, snap) { return Object.assign(state, JSON.parse(snap)); }
/* a save still queued would write old data straight back after a wipe */
function cancelSave() { clearTimeout(saveTimer); }

/* the saved data, and the v1 copy an upgrade left behind (or it would load again) */
function wipe(storage) {
  cancelSave();
  generation++;
  const ls = storage || window.localStorage;
  try { ls.removeItem(KEY); ls.removeItem(KEY_V1); } catch (e) { /* storage blocked */ }
}

/* everything Subtrackr keeps in this browser: the data, the lock, sign-in and sync
   records, remembered keys and tokens (every subtrackr.* entry, and the keys kept
   in IndexedDB). Other sites on the same origin keep theirs. */
function eraseDevice(storage) {
  wipe(storage);
  lockKey = null;
  const ls = storage || window.localStorage;
  try {
    const keys = [];
    for (let i = 0; i < ls.length; i++) { const k = ls.key(i); if (k && k.indexOf('subtrackr.') === 0) keys.push(k); }
    keys.forEach(function (k) { ls.removeItem(k); });
  } catch (e) { /* storage blocked */ }
  return new Promise(function (resolve) {
    if (typeof indexedDB === 'undefined') return resolve();
    const req = indexedDB.deleteDatabase('subtrackr-keys');
    req.onsuccess = req.onerror = req.onblocked = function () { resolve(); };
  });
}

function bytesUsed(storage) {
  try { return ((storage || window.localStorage).getItem(KEY) || '').length; } catch (e) { return 0; }
}

function exportPayload(state) {
  return { app: 'Subtrackr', version: VERSION, exportedAt: new Date().toISOString(), state: state };
}

/* Accepts a v2 export, a v1 export, or a bare state of either. Throws when the
   file holds nothing the app can use. */
function parseImport(text) {
  const data = JSON.parse(text);
  const inner = U.isObj(data) && U.isObj(data.state) ? data.state : data;
  if (!U.isObj(inner) || !(Array.isArray(inner.subs) || Array.isArray(inner.cards) || Array.isArray(inner.expenses))) {
    throw new Error('Nothing to import in that file');
  }
  return migrate(inner);
}

/* Merge another state into this one: records with a matching id are replaced,
   new ones appended. Settings stay as they are. → counts */
function merge(target, incoming) {
  const counts = { added: 0, updated: 0 };
  ['subs', 'cards', 'expenses'].forEach(function (k) {
    incoming[k].forEach(function (rec) {
      const i = target[k].findIndex(function (x) { return x.id === rec.id; });
      if (i >= 0) { target[k][i] = rec; counts.updated++; } else { target[k].push(rec); counts.added++; }
    });
  });
  incoming.budgets.forEach(function (b) {
    const i = target.budgets.findIndex(function (x) { return x.cat === b.cat; });
    if (i >= 0) target.budgets[i] = b; else target.budgets.push(b);
  });
  Object.assign(target.csvMappings, incoming.csvMappings);
  return counts;
}

ST.store = { KEY: KEY, KEY_V1: KEY_V1, VERSION: VERSION, CADENCES: CADENCES, TEXT_SIZES: TEXT_SIZES,
             freshState: freshState, sanitise: sanitise, migrate: migrate, load: load,
             snapshot: snapshot, restore: restore, save: save, saveNow: saveNow, saveNowAsync: saveNowAsync, setLockKey: setLockKey, cancelSave: cancelSave, wipe: wipe, eraseDevice: eraseDevice, bytesUsed: bytesUsed,
             exportPayload: exportPayload, parseImport: parseImport, merge: merge,
             cleanSub: cleanSub, cleanCard: cleanCard, cleanExpense: cleanExpense };

})(window.ST = window.ST || {});

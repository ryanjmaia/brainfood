/* Brainfood: a daily encyclopedic quiz.
   All progress lives in localStorage on this device. The question bank lives in /questions. */
(() => {
  'use strict';

  const VERSION = '2.17.0';
  const STORE_KEY = 'brainfood:v1';
  const LM_PREFIX = 'brainfood:lm:';
  const REPO_URL = 'https://github.com/ryanjmaia/brainfood';
  const SUBJECTS = {
    history: 'History', science: 'Science', vocabulary: 'Vocabulary', geography: 'Geography',
    idioms: 'Idioms', literature: 'Literature', religion: 'Religion', politics: 'Global politics', current: 'Current events'
  };
  const STOP_SECTIONS = /^(see also|references|notes|external links|further reading|bibliography|sources|citations|footnotes|works cited|explanatory notes)$/i;

  const $app = document.getElementById('app');
  const $sheet = document.getElementById('sheet');
  const $toast = document.getElementById('toast');

  /* ---------- utilities ---------- */
  const today = () => dateStr(new Date());
  function dateStr(d) { return d.toLocaleDateString('en-CA'); } // YYYY-MM-DD in local time
  function addDays(ds, n) { const d = new Date(ds + 'T12:00:00'); d.setDate(d.getDate() + n); return dateStr(d); }
  function daysBetween(a, b) { return Math.round((new Date(b + 'T12:00:00') - new Date(a + 'T12:00:00')) / 864e5); }
  function esc(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
  function shuffle(a) { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
  function pct(n, d) { return d ? Math.round((n / d) * 100) : 0; }
  const LETTERS = 'ABCDE';

  /* ---------- state ---------- */
  const DEFAULT_STATE = () => ({
    version: 1,
    cards: {},          // id -> { status, interval, due, reps, lapses, history: [[date, correct(0/1), mode]] }
    days: {},           // date -> { answered, correct, dailyDone }
    session: null,      // the in-progress session (any kind), so you can leave and come back
    daily: null,        // { date, queue } today's daily set
    weekly: [],         // [{ date, correct, total }]
    saved: [],          // [{ id, at, note }] questions saved to research later
    points: null,       // { bal, earned, spent, run, best, dayBonus } see the points section
    settings: { sessionSize: 25, newMin: 8, newMax: 15, reviewCap: 20, dailyNew: 15, dailyReview: 10, browsePractice: false }
  });
  /* Progress is saved in two places: localStorage (fast) and an IndexedDB backup.
     The storage key never changes between app versions, so updates don't touch it.
     If the main copy can't be read, the app restores from the backup instead of starting over,
     and it never writes an empty state over saved progress. */
  let readFailed = false;
  let S = load();
  function hydrate(s) {
    const h = Object.assign(DEFAULT_STATE(), s, { settings: Object.assign(DEFAULT_STATE().settings, s.settings || {}), saved: Array.isArray(s.saved) ? s.saved : [] });
    // Everyone starts at 0. (v2 resets the starting balance an earlier version handed out.)
    // Questions that were 'held' out of reviews (an older version) now join them, spread over the next week.
    let k = 0;
    for (const c of Object.values(h.cards || {})) if (c.status === 'holding') { c.status = 'learning'; c.reps = 1; c.interval = 3; c.due = addDays(today(), 1 + (k++ % 7)); }
    if (!h.points || h.points.v !== 3) h.points = { v: 3, bal: 0, earned: 0, spent: 0, run: 0, best: 0, dayBonus: null };
    return h;
  }
  function load() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (raw) return hydrate(JSON.parse(raw));
    } catch (e) {
      console.warn('Could not read saved progress', e);
      readFailed = true;
      try { const raw = localStorage.getItem(STORE_KEY); if (raw) localStorage.setItem(STORE_KEY + ':unreadable', raw); } catch (e2) {}
    }
    return DEFAULT_STATE();
  }
  const hasProgress = st => !!st && Object.keys(st.cards || {}).length > 0;
  function save() {
    if (readFailed && !hasProgress(S)) return; // don't overwrite progress we couldn't read
    const json = JSON.stringify(S);
    try { localStorage.setItem(STORE_KEY, json); }
    catch (e) { pruneLearnMore(10); try { localStorage.setItem(STORE_KEY, json); } catch (e2) { toast('Storage is full. Export your progress from the Progress tab.'); } }
    backupSoon(json);
  }
  // IndexedDB backup copy
  function idb() {
    return new Promise((res, rej) => {
      try { const r = indexedDB.open('brainfood', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }
      catch (e) { rej(e); }
    });
  }
  async function idbGet(k) { const db = await idb(); return new Promise((res, rej) => { const q = db.transaction('kv').objectStore('kv').get(k); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); }); }
  async function idbSet(k, v) { const db = await idb(); return new Promise((res, rej) => { const t = db.transaction('kv', 'readwrite'); t.objectStore('kv').put(v, k); t.oncomplete = res; t.onerror = () => rej(t.error); }); }
  let backupTimer;
  function backupSoon(json) { clearTimeout(backupTimer); backupTimer = setTimeout(() => idbSet('state', json).catch(() => {}), 400); }
  async function restoreFromBackupIfNeeded() {
    if (hasProgress(S)) return false;
    try {
      const json = await idbGet('state');
      if (!json) return false;
      const b = JSON.parse(json);
      if (!hasProgress(b)) return false;
      S = hydrate(b); readFailed = false;
      try { localStorage.setItem(STORE_KEY, json); } catch (e) {}
      return true;
    } catch (e) { return false; }
  }
  function card(id) { return S.cards[id] || (S.cards[id] = { status: 'new', interval: 0, due: null, reps: 0, lapses: 0, history: [] }); }
  function peekCard(id) { return S.cards[id] || { status: 'new', interval: 0, due: null, reps: 0, lapses: 0, history: [] }; }

  /* ---------- question bank ---------- */
  let BANK = [];
  let BY_ID = {};
  async function loadBank() {
    const idx = await (await fetch('questions/index.json', { cache: 'no-cache' })).json();
    const files = await Promise.all(idx.files.map(f => fetch('questions/' + f, { cache: 'no-cache' }).then(r => r.json())));
    BANK = files.flatMap(f => f.questions);
    // Questions without their own Learn More get one from their Wikipedia source.
    for (const q of BANK) {
      const m = !q.learnMore && !q.vocab && /^https:\/\/en\.wikipedia\.org\/wiki\/([^#?]+)/.exec(q.source?.url || '');
      if (m) q.learnMore = { wiki: decodeURIComponent(m[1]).replace(/_/g, ' ') };
    }
    BY_ID = Object.fromEntries(BANK.map(q => [q.id, q]));
    computeRequirements();
  }
  /* Review questions for vocabulary and idioms (matching, sorting, fill in the blank, crosswords)
     only appear once you've answered the question that teaches each word they use.
     Any question can also list `requires`, e.g. a timeline that reviews an earlier ordering question. */
  let REQ = {};
  function computeRequirements() {
    REQ = {};
    const IA_TYPES = ['match', 'order', 'sort', 'labelmap', 'multimap', 'estimate', 'blank', 'crossword', 'diagram'];
    const norm = w => String(w).toLowerCase().replace(/[’]/g, "'").replace(/^(a|an|the)\s+/, '')
      .replace(/\b(your|one's|someone's|his|her)\b/g, '').replace(/\s+/g, ' ').trim();
    const teach = BANK.filter(q => q.vocab && !IA_TYPES.includes(q.type));
    const byWord = {}; teach.forEach(q => { byWord[norm(q.vocab.word)] = q.id; });
    for (const q of BANK) {
      const ids = new Set();
      (q.requires || []).forEach(id => { if (BY_ID[id]) ids.add(id); });
      if (!IA_TYPES.includes(q.type) || !['vocabulary', 'idioms'].includes(q.subject)) { if (ids.size) REQ[q.id] = [...ids]; continue; }
      [...(q.pairs || []).map(p => p[0]), ...(q.items || []).map(i => i.text), ...(q.entries || []).map(e => e.answer)]
        .forEach(w => { const id = byWord[norm(w)]; if (id) ids.add(id); });
      // fill-in-the-blank answers are single words inside a longer idiom ("petard", "Pandora")
      for (const b of q.blanks || []) {
        const nb = norm(b);
        const hit = teach.find(t => norm(t.vocab.word) === nb || new RegExp('\\b' + nb.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + "('s)?\\b").test(norm(t.vocab.word)));
        if (hit) ids.add(hit.id);
      }
      if (ids.size) REQ[q.id] = [...ids];
    }
  }
  const ready = q => !REQ[q.id] || REQ[q.id].every(id => peekCard(id).history.length > 0);
  const isExpired = q => q.expires && q.expires < today();
  const live = q => !isExpired(q);

  /* ---------- spaced repetition ----------
     Miss: back tomorrow. Right: 3 days, 7 days, 21 days, then x2.5 each time.
     "Too easy" retires a question for good (you can restore it from Progress). */
  function scheduleCorrect(c) {
    const steps = [3, 7, 21];
    c.interval = c.reps < steps.length ? steps[c.reps] : Math.round(c.interval * 2.5);
    c.reps += 1; c.status = 'learning'; c.due = addDays(today(), c.interval);
  }
  function scheduleMiss(c) { c.interval = 1; c.reps = 0; c.lapses += 1; c.status = 'learning'; c.due = addDays(today(), 1); }

  function grade(id, correct, mode) {
    const c = card(id);
    const d = today();
    c.history.push([d, correct ? 1 : 0, mode]);
    const day = S.days[d] || (S.days[d] = { answered: 0, correct: 0, dailyDone: false });
    day.answered += 1; if (correct) day.correct += 1;
    if (c.status === 'retired') return;
    if (mode === 'daily') {
      correct ? scheduleCorrect(c) : scheduleMiss(c);
    } else if (mode === 'weekly') {
      if (!correct) scheduleMiss(c);
    } else {
      // Keep going and deep dive: every new question joins your reviews, right or wrong.
      // A review you answer early (before it's due) only counts if you miss it.
      if (c.status === 'new' || c.status === 'holding') {
        correct ? scheduleCorrect(c) : scheduleMiss(c);
      } else if (c.status === 'learning') {
        if (!correct) scheduleMiss(c);
        else if (c.due && c.due <= d) scheduleCorrect(c);
      }
    }
  }
  function addToReviews(id) { const c = card(id); if (c.status === 'holding' || c.status === 'new') { c.status = 'learning'; c.reps = 0; c.interval = 1; c.due = addDays(today(), 1); save(); } }
  function retire(id) { const c = card(id); c.prevStatus = c.status; c.status = 'retired'; save(); }
  function unretire(id) { const c = card(id); c.status = c.prevStatus && c.prevStatus !== 'retired' ? c.prevStatus : (c.history.length ? 'learning' : 'new'); if (c.status === 'learning' && !c.due) c.due = today(); save(); }

  /* ---------- building sessions ---------- */
  function pickNew(n, filter = () => true) {
    // shuffled so new questions come in a random order, not the order they're written in the files
    const pool = shuffle(BANK.filter(q => live(q) && ready(q) && filter(q) && peekCard(q.id).status === 'new'));
    const bySubj = {};
    for (const q of pool) (bySubj[q.subject] ||= []).push(q);
    const seenCount = s => BANK.filter(q => q.subject === s && peekCard(q.id).status !== 'new').length;
    const order = Object.keys(bySubj).sort((a, b) => seenCount(a) - seenCount(b) || Math.random() - 0.5);
    const out = [];
    while (out.length < n && order.some(s => bySubj[s].length)) {
      for (const s of order) { if (out.length >= n) break; if (bySubj[s].length) out.push(bySubj[s].shift()); }
    }
    return out.map(q => q.id);
  }
  function dueReviews() {
    const d = today();
    // a review question whose words you haven't learned yet waits until you have
    return BANK.filter(q => live(q) && ready(q)).map(q => [q, peekCard(q.id)])
      .filter(([, c]) => c.status === 'learning' && c.due && c.due <= d)
      .sort((a, b) => a[1].due.localeCompare(b[1].due)).map(([q]) => q.id);
  }
  function interleave(ids) {
    // shuffle, then nudge apart back-to-back questions from the same subject
    const a = shuffle(ids);
    for (let i = 1; i < a.length; i++) {
      if (BY_ID[a[i]]?.subject === BY_ID[a[i - 1]]?.subject) {
        const j = a.findIndex((x, k) => k > i && BY_ID[x]?.subject !== BY_ID[a[i - 1]]?.subject);
        if (j > 0) [a[i], a[j]] = [a[j], a[i]];
      }
    }
    return a;
  }
  // Interactive questions are mixed in at about one every five or six questions,
  // spread evenly through the session, with at most one crossword per session.
  const IA_EVERY = 5.5;
  const isIAid = id => isIA(BY_ID[id]);
  function mixIn(regular, ia) {
    const reg = interleave(regular), total = reg.length + ia.length, out = [];
    const slots = new Set(ia.map((_, k) => Math.min(total - 1, Math.round((k + 1) * total / (ia.length + 1)) - 1)));
    let r = 0, k = 0;
    for (let pos = 0; pos < total; pos++) out.push((slots.has(pos) && k < ia.length) || r >= reg.length ? ia[k++] : reg[r++]);
    return out.filter(Boolean);
  }
  function buildMixed(dueIds, nNew, filter = () => true) {
    const total = dueIds.length + nNew;
    const dueIA = dueIds.filter(isIAid), dueReg = dueIds.filter(id => !isIAid(id));
    const needIA = Math.max(0, Math.round(total / IA_EVERY) - dueIA.length);
    let hasCw = dueIA.some(id => BY_ID[id].type === 'crossword');
    const newIA = [], seenTypes = new Set();
    // prefer a variety of interactive types
    const cands = pickNew(needIA * 4, q => filter(q) && isIA(q)).sort((a, b) => (seenTypes.has(BY_ID[a].type) - seenTypes.has(BY_ID[b].type)));
    for (const id of cands) {
      if (newIA.length >= needIA) break;
      const t = BY_ID[id].type;
      if (t === 'crossword') { if (hasCw) continue; hasCw = true; }
      if (seenTypes.has(t) && cands.some(c => !newIA.includes(c) && c !== id && !seenTypes.has(BY_ID[c].type) && (BY_ID[c].type !== 'crossword' || !hasCw))) continue;
      seenTypes.add(t); newIA.push(id);
    }
    const newReg = pickNew(Math.max(0, nNew - newIA.length), q => filter(q) && !isIA(q));
    return mixIn([...dueReg, ...newReg], shuffle([...dueIA, ...newIA]));
  }
  /* Today's set: new questions first (10 or 15), then reviews (5, 10 or 15), both set in Settings.
     Reviews are the most overdue first; if fewer are due, the set is just shorter. */
  function buildDaily() {
    const st = S.settings;
    const fresh = buildMixed([], st.dailyNew);
    const due = dueReviews().slice(0, st.dailyReview);
    const reviews = mixIn(due.filter(id => !isIAid(id)), shuffle(due.filter(isIAid)));
    return { queue: [...fresh, ...reviews], nNew: fresh.length };
  }
  function ensureDaily() {
    const stale = S.daily && S.daily.v !== 4 && !S.daily.done.length; // built by an older version, untouched
    if (!S.daily || S.daily.date !== today() || stale) {
      const b = buildDaily();
      S.daily = { date: today(), queue: b.queue, nNew: b.nNew, done: [], v: 4 };
      if (S.session?.kind === 'daily') S.session = null;
      save();
    }
    return S.daily;
  }
  function startSession(kind, queue, opts = {}) {
    S.session = { kind, queue, i: 0, results: [], started: Date.now(), label: opts.label || '', subject: opts.subject || null };
    save();
    prefetchLearnMore(queue.slice(0, 12));
    go('quiz');
  }
  /* Practice from Browse: answer questions you've seen without touching your schedule or points.
     Any session you had going is set aside and comes back when you leave practice. */
  function startPractice(queue, subject) {
    if (S.session && S.session.kind !== 'practice') S.stash = S.session;
    S.session = { kind: 'practice', queue, i: 0, results: [], started: Date.now(), label: 'Practice', subject };
    cur = null; save(); go('quiz');
  }
  function endPractice() {
    const subject = S.session?.subject;
    S.session = S.stash || null; delete S.stash; cur = null; save();
    go('browseSubject', { s: subject });
  }
  function startDaily() {
    const d = ensureDaily();
    const remaining = d.queue.filter(id => !d.done.includes(id) && BY_ID[id]);
    if (S.session?.kind === 'daily' && S.session.date === d.date) { go('quiz'); return; }
    S.session = { kind: 'daily', date: d.date, queue: remaining, i: 0, results: [], started: Date.now() };
    save(); prefetchLearnMore(remaining.slice(0, 12)); go('quiz');
  }
  function startExtended(subject) {
    const filter = subject ? (q => q.subject === subject) : (() => true);
    // If reviews have piled up past what today's set covers, each extra session clears up to 5 of them.
    const todays = new Set(S.daily?.date === today() ? S.daily.queue : []);
    const backlog = dueReviews().filter(id => filter(BY_ID[id]) && !todays.has(id)).slice(0, 5);
    let q = buildMixed(backlog, 15 - backlog.length, filter);
    if (q.length < 15) {
      // out of new questions: fall back to ones you've seen, least recently first
      const seen = BANK.filter(x => live(x) && filter(x) && ['holding', 'learning'].includes(peekCard(x.id).status) && !q.includes(x.id))
        .sort((a, b) => (lastSeen(a.id) || '').localeCompare(lastSeen(b.id) || '')).map(x => x.id);
      q = q.concat(seen.slice(0, 15 - q.length));
    }
    if (!q.length) { toast('Nothing left to ask here yet. New batches are on the way.'); return; }
    startSession(subject ? 'deep' : 'extended', q, { label: subject ? SUBJECTS[subject] : 'Keep going', subject });
  }
  function lastSeen(id) { const h = peekCard(id).history; return h.length ? h[h.length - 1][0] : null; }
  function startWeekly() {
    const since = addDays(today(), -6);
    const recent = BANK.filter(q => live(q) && peekCard(q.id).status !== 'retired' && peekCard(q.id).history.some(h => h[0] >= since));
    if (recent.length < 5) { toast('Answer a few more questions this week first.'); return; }
    const missed = recent.filter(q => peekCard(q.id).history.some(h => h[0] >= since && !h[1]));
    const rest = shuffle(recent.filter(q => !missed.includes(q)));
    const pick = shuffle([...shuffle(missed), ...rest].slice(0, 25).map(q => q.id));
    startSession('weekly', pick, { label: 'Weekly review' });
  }

  /* ---------- streaks and stats ---------- */
  function dayCounts(d) { const x = S.days[d]; return !!x && (x.dailyDone || x.answered >= 10); }
  function streak() {
    let n = 0, d = today();
    if (!dayCounts(d)) d = addDays(d, -1);
    while (dayCounts(d)) { n++; d = addDays(d, -1); }
    return n;
  }
  function weeklyDue() {
    const last = S.weekly[S.weekly.length - 1];
    const dow = new Date().getDay(); // 0 Sunday
    return (!last || daysBetween(last.date, today()) >= 6) && (dow === 0 || dow === 6 || (last && daysBetween(last.date, today()) >= 8));
  }

  /* ---------- saved for later ---------- */
  const savedEntry = id => S.saved.find(x => x.id === id);
  function toggleSaved(id) {
    if (savedEntry(id)) { S.saved = S.saved.filter(x => x.id !== id); save(); toast('Removed from your saved list.'); return false; }
    S.saved.unshift({ id, at: today(), note: '' }); save(); toast('Saved. Find it under Saved on the Home screen.'); return true;
  }
  const saveBtnHTML = id => `<button class="btn save ${savedEntry(id) ? 'on' : ''}" id="save">${savedEntry(id) ? '★ Saved' : '☆ Save for later'}</button>`;
  function bindSave(id) {
    on('#save', () => { toggleSaved(id); const b = $app.querySelector('#save'); if (b) { const wide = b.classList.contains('wide'); b.outerHTML = wide ? saveBtnHTML(id).replace('class="btn save', 'class="btn wide save') : saveBtnHTML(id); bindSave(id); } const n = $app.querySelector('#note-wrap'); if (n) renderNoteBox(id); });
  }
  function renderNoteBox(id) {
    const wrap = $app.querySelector('#note-wrap'); if (!wrap) return;
    const e = savedEntry(id);
    if (!e) { wrap.innerHTML = ''; return; }
    wrap.innerHTML = `<label class="notes"><span>Your notes</span><textarea id="note" rows="3" placeholder="What do you want to look into?">${esc(e.note || '')}</textarea></label>`;
    let t; wrap.querySelector('#note').addEventListener('input', ev => { e.note = ev.target.value; clearTimeout(t); t = setTimeout(save, 400); });
  }
  function savedAsText() {
    return S.saved.map(e => {
      const q = BY_ID[e.id]; if (!q) return '';
      const ans = q.type === 'single' ? q.options[q.answer] : q.type === 'multi' ? (q.pool ? q.pool.correct : q.answer.map(i => q.options[i])).join(', ') : '';
      return `• ${q.prompt}${ans ? `\n  Answer: ${ans}` : ''}\n  ${SUBJECTS[q.subject]}${q.topic ? ', ' + q.topic : ''}${q.source?.url ? `\n  Source: ${q.source.url}` : ''}${(() => { if (!q.learnMore?.wiki) return ''; const u = 'https://en.wikipedia.org/wiki/' + encodeURIComponent(q.learnMore.wiki.replace(/ /g, '_')); return decodeURI(u) === decodeURI(q.source?.url || '') ? '' : `\n  Read more: ${u}`; })()}${e.note ? `\n  My notes: ${e.note}` : ''}`;
    }).filter(Boolean).join('\n\n');
  }
  function renderSaved() {
    const items = S.saved.filter(e => BY_ID[e.id]);
    $app.innerHTML = `${topbar('Saved')}<h1>Saved</h1>
      <p class="muted">Questions you saved to research later. Tap one to see the answer, source and Learn More, and to add notes.</p>
      ${items.length ? `<div class="row" style="margin:6px 0 16px"><button class="btn" id="share-saved">Share or copy list</button></div>
      <div class="list">${items.map(e => { const q = BY_ID[e.id]; return `<button class="item" data-id="${q.id}"><span>${contextLine(q)}${esc(q.prompt)}<div class="sub">${esc(SUBJECTS[q.subject])}${q.topic ? ' · ' + esc(q.topic) : ''} · saved ${esc(e.at)}</div>${e.note ? `<div class="sub note-prev">✎ ${esc(e.note)}</div>` : ''}</span><span>›</span></button>`; }).join('')}</div>`
      : '<p class="muted">Nothing saved yet. Tap “☆ Save for later” on any answer screen.</p>'}`;
    bindBack();
    $app.querySelectorAll('[data-id]').forEach(b => b.addEventListener('click', () => go('review', { id: b.dataset.id, back: 'saved' })));
    on('#share-saved', async () => {
      const text = 'Brainfood: questions to research\n\n' + savedAsText();
      try { if (navigator.share) { await navigator.share({ title: 'Brainfood saved questions', text }); return; } } catch (e) { if (e && e.name === 'AbortError') return; }
      try { await navigator.clipboard.writeText(text); toast('Copied. Paste it into Notes or an email.'); }
      catch (e) { toast('Couldn\'t copy here. Try from the app on your phone.'); }
    });
  }

  /* ---------- router ---------- */
  let view = 'home', params = {};
  function go(v, p = {}) { view = v; params = p; render(); window.scrollTo(0, 0); }
  function render() {
    closeSheet();
    ({ home: renderHome, quiz: renderQuiz, results: renderResults, progress: renderProgress, browse: renderBrowse, browseSubject: renderBrowseSubject, review: renderReviewOne, saved: renderSaved, deep: renderDeepPicker }[view] || renderHome)();
  }

  /* ---------- home ---------- */
  /* Once today's set is done, Home shows a line chart of your daily-set score over the past week.
     It draws point by point the first time Home opens, and the latest day pops like a right answer. */
  let chartPlayed = false;
  function weekDailyScores() {
    const days = [...Array(7)].map((_, i) => addDays(today(), i - 6));
    const by = Object.fromEntries(days.map(d => [d, [0, 0]]));
    for (const c of Object.values(S.cards)) for (const h of c.history || []) if (h[2] === 'daily' && by[h[0]]) { by[h[0]][1]++; if (h[1]) by[h[0]][0]++; }
    return days.map(d => ({ d, v: by[d][1] ? pct(by[d][0], by[d][1]) : null }));
  }
  function weekChartHTML() {
    // Until there's a full week, start the chart at your first day with a score.
    const all = weekDailyScores(), first = Math.max(0, all.findIndex(p => p.v !== null));
    const pts = all.slice(first), n = pts.length;
    const W = 340, H = 150, L = 14, Rr = 14, T = 30, B = 26;
    const x = i => n === 1 ? W / 2 : L + i * (W - L - Rr) / (n - 1), y = v => T + (100 - v) * (H - T - B) / 100;
    const known = pts.map((p, i) => ({ ...p, i })).filter(p => p.v !== null);
    const wd = d => 'SMTWTFS'[new Date(d + 'T12:00:00').getDay()];
    const segs = known.slice(1).map((p, k) => { const a = known[k]; return `<line class="seg" data-k="${k + 1}" x1="${x(a.i)}" y1="${y(a.v)}" x2="${x(p.i)}" y2="${y(p.v)}"/>`; }).join('');
    const grid = [0, 50, 100].map(v => `<line class="grid" x1="${L}" x2="${W - Rr}" y1="${y(v)}" y2="${y(v)}"/>`).join('');
    const dots = known.map((p, k) => `<g class="pt${k === known.length - 1 ? ' last' : ''}" data-k="${k}" style="transform-origin:${x(p.i)}px ${y(p.v)}px"><circle cx="${x(p.i)}" cy="${y(p.v)}" r="${k === known.length - 1 ? 6 : 4.5}"/><text x="${x(p.i)}" y="${y(p.v) - 12}">${p.v}%</text></g>`).join('');
    const labels = pts.map((p, i) => `<text class="day${i === n - 1 ? ' today' : ''}" x="${x(i)}" y="${H - 6}">${i === n - 1 ? 'Today' : wd(p.d)}</text>`).join('');
    return `<div class="weekchart"><div class="chip">Daily set${n > 1 ? ` · past ${n} days` : ''}</div>
      <svg id="wchart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Daily set percent correct over the past week">${grid}${segs}${dots}${labels}</svg></div>`;
  }
  function playWeekChart() {
    const svg = $app.querySelector('#wchart'); if (!svg) return;
    if (chartPlayed || calmFX() || !svg.animate) { chartPlayed = true; return; }
    chartPlayed = true;
    const STEP = 320;
    svg.querySelectorAll('.pt').forEach(g => {
      const k = +g.dataset.k, last = g.classList.contains('last');
      const kf = last
        ? [{ transform: 'scale(0)', opacity: 0 }, { transform: 'scale(1.35)', opacity: 1, offset: .55 }, { transform: 'scale(1)', opacity: 1 }]
        : [{ transform: 'scale(0)', opacity: 0 }, { transform: 'scale(1.1)', opacity: 1, offset: .7 }, { transform: 'scale(1)', opacity: 1 }];
      g.animate(kf, { duration: last ? 480 : 300, delay: 150 + k * STEP, easing: 'ease-out', fill: 'backwards' });
      if (last) setTimeout(() => sparks(g.querySelector('text')), 150 + k * STEP + 200);
    });
    svg.querySelectorAll('.seg').forEach(l => {
      const k = +l.dataset.k, len = Math.hypot(l.x2.baseVal.value - l.x1.baseVal.value, l.y2.baseVal.value - l.y1.baseVal.value);
      l.style.strokeDasharray = len;
      l.animate([{ strokeDashoffset: len }, { strokeDashoffset: 0 }], { duration: STEP - 40, delay: 150 + (k - 1) * STEP + 120, easing: 'ease-in-out', fill: 'backwards' });
    });
  }
  function renderHome() {
    const d = ensureDaily();
    const total = d.queue.filter(id => BY_ID[id]).length;
    const done = d.done.length;
    const frac = total ? Math.min(1, done / total) : 1;
    const C = 2 * Math.PI * 42;
    const finished = total > 0 && done >= total;
    const st = streak();
    const wk = weeklyDue();
    // an unfinished extra session; its own button is greyed out while the Continue button picks it up
    const xs = S.session && S.session.kind !== 'daily' && S.session.i < S.session.queue.length ? S.session : null;
    const greeting = (() => { const h = new Date().getHours(); return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'; })();
    $app.innerHTML = `
      <h1>Brainfood</h1>
      <div class="streak">${greeting}. ${st ? `🔥 ${st}-day streak` : 'Start a streak today.'} <span class="balpill">★ ${pt(P().bal)}</span></div>
      ${finished ? weekChartHTML() : `<div class="hero">
        <div class="hring">
          <svg class="ring" viewBox="0 0 100 100" aria-hidden="true">
            <circle class="track" cx="50" cy="50" r="42"/>
            <circle class="fill" cx="50" cy="50" r="42" stroke-dasharray="${C}" stroke-dashoffset="${C * (1 - frac)}"/>
          </svg>
          <div class="hnum"><span class="row1"><b>${done}</b><em>/${total}</em></span></div>
        </div>
        <div style="flex:1">
          <div class="chip">Today's set</div>
          <p class="muted small" style="margin:4px 0 10px">${total ? `${total - done} questions left, about ${Math.max(1, Math.round((total - done) * 0.6))} min. It saves as you go.` : 'No questions available yet.'}</p>
          ${total ? `<button class="btn primary block" id="go-daily">${done ? 'Continue' : 'Start'}</button>` : ''}
        </div>
      </div>`}
      ${xs ? `<button class="hbtn resume" id="go-resume">${esc(xs.kind === 'deep' ? 'Deep dive: ' + (xs.label || '') : xs.label || 'Keep going')}<i class="badge">${xs.i + 1}/${xs.queue.length}</i></button>` : ''}
      <div class="hbtns">
        ${finished || !total ? `<button class="hbtn big more ${xs?.kind === 'extended' ? 'busy' : ''}" id="go-more" ${xs?.kind === 'extended' ? 'disabled' : ''}>Keep going</button>` : ''}
        <button class="hbtn mid deep ${xs?.kind === 'deep' ? 'busy' : ''}" id="go-deep" ${xs?.kind === 'deep' ? 'disabled' : ''}>Deep dive</button>
        <button class="hbtn mid weekly ${wk && xs?.kind !== 'weekly' ? 'ready' : ''} ${xs?.kind === 'weekly' ? 'busy' : ''}" id="go-weekly" ${xs?.kind === 'weekly' ? 'disabled' : ''}>Weekly review${wk && xs?.kind !== 'weekly' ? '<i class="dot"></i>' : ''}</button>
        <button class="hbtn small saved" id="go-saved">Saved${S.saved.length ? `<i class="badge">${S.saved.length}</i>` : ''}</button>
        <button class="hbtn small browse" id="go-browse">Browse</button>
        <button class="hbtn small prog" id="go-progress">Progress</button>
      </div>
      <p class="small muted" style="margin-top:22px;text-align:center">${BANK.length} questions in the bank · <a href="${REPO_URL}" target="_blank" rel="noopener">view on GitHub</a></p>`;
    playWeekChart();
    on('#go-daily', startDaily);
    on('#go-resume', () => go('quiz'));
    on('#go-more', () => startExtended(null));
    on('#go-deep', () => go('deep'));
    on('#go-weekly', startWeekly);
    on('#go-browse', () => go('browse'));
    on('#go-progress', () => go('progress'));
    on('#go-saved', () => go('saved'));
  }
  // 🔊 on vocabulary answers: the phone's built-in voice says the word
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-say]'); if (!b || !('speechSynthesis' in window)) return;
    speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(b.dataset.say); u.lang = 'en-US'; u.rate = 0.9; speechSynthesis.speak(u);
  });
  function on(sel, fn) { const el = $app.querySelector(sel); if (el) el.addEventListener('click', fn); }

  function renderDeepPicker() {
    const counts = {};
    for (const q of BANK.filter(live)) { const c = counts[q.subject] ||= { all: 0, fresh: 0 }; c.all++; if (peekCard(q.id).status === 'new') c.fresh++; }
    $app.innerHTML = `${topbar('Deep dive')}<h1>Deep dive</h1><p class="muted">Fifteen questions from one subject.</p>
      <div class="subjgrid">${Object.entries(SUBJECTS).map(([k, v]) => `<button class="tile" data-s="${k}"><strong>${v}</strong><span>${counts[k] ? `${counts[k].fresh} new of ${counts[k].all}` : 'Coming soon'}</span></button>`).join('')}</div>`;
    bindBack();
    $app.querySelectorAll('[data-s]').forEach(b => b.addEventListener('click', () => startExtended(b.dataset.s)));
  }
  function topbar(label, right = '') { return `<div class="topbar"><button class="back" id="back">‹ Home</button><span class="counter">${right}</span></div>`; }
  function bindBack(to = 'home') { on('#back', () => go(to)); }

  /* ---------- points ----------
     Every answer earns points: 1 for a right answer (interactive ones scale with your score), 0.2 for trying.
     Three or more right in a row adds a streak bonus (+0.3, +0.6 ... up to +1.5 a question).
     The first time each day counts toward your day streak (today's set done, or 10 answers),
     you get 1 point plus 0.5 for every extra day in the streak, up to 3.
     You start at 0. Points buy a hint (10) or a 50:50 (20). Answers you got help on earn half and don't extend
     your run, but they don't break it either. */
  // Points are stored in tenths so earning can be slow (a right answer is 1, trying is 0.2) while prices stay round.
  const COST = { hint: 100, fifty: 200 };
  const pt = x => { const v = Math.round(x) / 10; return Number.isInteger(v) ? String(v) : v.toFixed(1); };
  const P = () => S.points || (S.points = { v: 3, bal: 0, earned: 0, spent: 0, run: 0, best: 0, dayBonus: null });
  function spend(n) { if (P().bal < n) return false; P().bal -= n; P().spent += n; return true; }
  function dayStreakBonus() {
    const t = today();
    if (P().dayBonus === t || !dayCounts(t)) return 0;
    const st = streak(); P().dayBonus = t;
    return Math.min(30, 10 + 5 * Math.max(st - 1, 0));
  }
  function award(correct, result, helped) {
    const p = P();
    let base = correct ? (result ? Math.max(1, Math.round(10 * result.score)) : 10) : (result ? 1 + Math.round(4 * result.score) : 2);
    if (helped) base = Math.ceil(base / 2);
    let bonus = 0;
    if (!correct) p.run = 0;
    else if (!helped) { p.run += 1; p.best = Math.max(p.best, p.run); if (p.run >= 3) bonus = 3 * Math.min(p.run - 2, 5); }
    const day = dayStreakBonus();
    const gain = base + bonus + day;
    p.bal += gain; p.earned += gain;
    if (S.session) S.session.pts = (S.session.pts || 0) + gain;
    return { base, bonus, day, run: correct && !helped ? p.run : (correct ? p.run : 0), helped: !!helped, streak: day ? streak() : 0 };
  }
  function pointsLineHTML(g) {
    if (!g) return '';
    const bits = [`<span><b>+${pt(g.base + g.bonus + g.day)}</b> points</span>`];
    if (g.bonus) bits.push(`<span>🔥 ${g.run} in a row, +${pt(g.bonus)}</span>`);
    if (g.day) bits.push(`<span>📅 ${g.streak}-day streak, +${pt(g.day)}</span>`);
    if (g.helped) bits.push('<span>half points with help</span>');
    return `<div class="ptsline">${bits.join('')}<span class="bal">★ ${pt(P().bal)}</span></div>`;
  }

  /* Hints come in order, cheapest information first. Each one costs the same. */
  const yearText = y => y < 0 ? `${-y} BCE` : String(y);
  function fmtVal(q, v) {
    if (q.format === 'year') return yearText(Math.round(v));
    const d = q.decimals ?? 0;
    return `${Number(v).toLocaleString(undefined, { maximumFractionDigits: d, minimumFractionDigits: d })}${q.unit ? ' ' + q.unit : ''}`;
  }
  function hintList(q) {
    const pick = (arr, n) => shuffle(arr).slice(0, n);
    switch (q.type) {
      case 'single':
        return [...(q.vocab?.example ? [{ text: `In a sentence: “${q.vocab.example}”` }] : []), { remove: 1 }];
      case 'multi': {
        const k = q.answer.length, one = q.options[pick(q.answer, 1)[0]];
        return [{ text: `${k} of these ${k === 1 ? 'is' : 'are'} correct.` }, { text: `“${one}” is one of them.` }];
      }
      case 'order': case 'timeline': {
        const its = q.items, w = it => it.when || (typeof it.year === 'number' ? yearText(it.year) : it.detail || '');
        return q.type === 'order'
          ? [{ text: `First: ${its[0].text}.` }, { text: `Last: ${its[its.length - 1].text}.` }]
          : pick(its, 2).map(it => ({ text: `${it.text}: ${w(it)}.` }));
      }
      case 'match': return pick(q.pairs, 2).map(([a, b]) => ({ text: `${a} goes with ${b}.` }));
      case 'sort': return pick(q.items, 2).map(it => ({ text: `${it.text} goes in ${q.groups[it.group]}.` }));
      case 'blank': return q.blanks.slice(0, 3).map((b, i) => ({ text: q.blanks.length > 1 ? `Blank ${i + 1} starts with “${b[0]}”.` : `The missing word starts with “${b[0]}” and has ${b.length} letters.` }));
      case 'crossword': return pick(q.entries, 2).map(e => ({ text: `${e.clue}: ${e.answer}` }));
      case 'multimap': { const k = q.answer.length; return [{ text: `There are ${k} countries to tap.` }, { fill: 1 }, { fill: 1 }]; }
      case 'labelmap': return [{ fill: 1 }, { fill: 1 }];
      case 'map': return q.map.target.kind === 'country' ? [{ near: 1 }, { near: 1 }] : [{ near: 1 }];
      case 'diagram': { const r = q.diagram.regions; return [{ text: `${r[0].label} is the ${q.diagram.shape === 'rings' ? 'outermost' : 'top'} ${q.diagram.shape === 'rings' ? 'layer' : 'layer'}.` }]; }
      case 'estimate': {
        const span = q.max - q.min, a = q.answer;
        const nice = w => { const r = Math.pow(10, Math.floor(Math.log10(w / 4))); return [1, 2, 5, 10].map(m => m * r).find(x => w / x <= 10) || r * 10; };
        const band = w => { const u = q.format === 'year' ? Math.max(1, nice(w)) : nice(w); let lo = Math.floor((a - w * (0.2 + Math.random() * 0.6)) / u) * u; lo = Math.max(q.min, lo); const hi = Math.min(q.max, Math.max(Math.ceil((lo + w) / u) * u, Math.ceil(a / u) * u)); return { text: `It's between ${fmtVal(q, lo)} and ${fmtVal(q, hi)}.` }; };
        return [band(Math.min(span / 3, (q.tolerance || span / 20) * 8)), band(Math.min(span / 6, (q.tolerance || span / 20) * 3))];
      }
    }
    return [];
  }
  function helpsHTML(q) {
    const h = cur.help, list = cur.hints || (cur.hints = hintList(q));
    const texts = h.texts.map(t => `<p class="hinttext">💡 ${esc(t)}</p>`).join('');
    const nextHint = list[h.n];
    const wrongLeft = q.type === 'single' ? q.options.map((_, i) => i).filter(i => i !== q.answer && !h.removed.includes(i)) : [];
    const canHint = nextHint && (!nextHint.remove || wrongLeft.length > 1);
    const canFifty = q.type === 'single' && !h.fifty && wrongLeft.length >= 2;
    if (!canHint && !canFifty && !texts) return '';
    if (P().bal < COST.hint) return texts; // nothing affordable yet: keep the screen clean
    const btn = (id, label, cost, ok) => ok ? `<button class="helpbtn" id="${id}" ${P().bal < cost ? 'disabled' : ''}>${label} <small>★${pt(cost)}</small></button>` : '';
    return `${texts}<div class="helps">${btn('use-hint', h.n ? 'Another hint' : '💡 Hint', COST.hint, canHint)}${btn('use-fifty', '½ 50:50', COST.fifty, canFifty)}<span class="bal">★ ${pt(P().bal)}</span></div>`;
  }
  // Map hints: fill in one part of a multi-part map, or show a neighboring country on a one-tap map.
  function fillOne(q) {
    const st = cur.ia; st.lock = st.lock || [];
    if (q.type === 'multimap') {
      const nm = shuffle(q.answer.filter(n => !st.picked.includes(n)))[0] || shuffle(q.answer.filter(n => !st.lock.includes(n)))[0];
      if (!nm) return null;
      if (!st.picked.includes(nm)) st.picked = st.picked.concat(nm);
      st.lock.push(nm); return nm;
    }
    if (q.type === 'labelmap') {
      const todo = shuffle(q.targets.map((t, i) => i).filter(i => st.place[i] !== q.targets[i].name));
      if (!todo.length) return null;
      const i = todo[0], nm = q.targets[i].name;
      Object.keys(st.place).forEach(k => { if (st.place[k] === nm) delete st.place[k]; });
      st.place[i] = nm; st.sel = null; st.lock.push(nm);
      return q.targets[i].label || nm;
    }
    return null;
  }
  function nearHint(q) {
    const t = q.map.target, shown = cur.help.shown || (cur.help.shown = []);
    const W = 600, H = Math.round(600 * (q.map.aspect || 0.78));
    const [[w, so], [e, n]] = q.map.bounds;
    const proj = d3.geoMercator().fitExtent([[0, 0], [W, H]], { type: 'Feature', geometry: { type: 'MultiPoint', coordinates: [[w, so], [e, n], [w, n], [e, so]] } });
    const path = d3.geoPath(proj);
    const inView = f => { const c = path.centroid(f); return c[0] > 15 && c[0] < W - 15 && c[1] > 15 && c[1] < H - 15; };
    if (t.kind !== 'country') {
      const pt = [t.lon, t.lat];
      const home = WORLD.find(f => d3.geoContains(f, pt));
      if (home && !shown.includes(home.properties.name)) { shown.push(home.properties.name); return `It's in ${home.properties.name}, shaded on the map.`; }
      // At sea or on a border: show the closest country by its nearest coastline point.
      const dist = f => { let m = Infinity; const walk = c => { if (typeof c[0] === 'number') m = Math.min(m, d3.geoDistance(c, pt)); else c.forEach(walk); }; walk(f.geometry.coordinates); return m; };
      const near = WORLD.filter(inView).filter(f => !shown.includes(f.properties.name)).map(f => [dist(f), f]).sort((a, b) => a[0] - b[0])[0];
      if (!near) return 'No more hints for this one.';
      shown.push(near[1].properties.name);
      return `It's right next to ${near[1].properties.name}, shaded on the map.`;
    }
    const i = WORLD.findIndex(f => f.properties.name === t.name);
    const nb = (WORLD_NB[i] || []).map(j => WORLD[j]).filter(f => !shown.includes(f.properties.name) && f.properties.name !== t.name);
    const pickF = nb.filter(inView).sort((a, b) => path.area(b) - path.area(a))[0] || nb[0];
    if (!pickF) return 'No more hints for this one.';
    shown.push(pickF.properties.name);
    return `It borders ${pickF.properties.name}, shaded on the map.`;
  }
  function renderHelps(q) {
    const el = $app.querySelector('#helps'); if (!el) return;
    if (cur.answered || !cur.help) { el.innerHTML = ''; return; }
    el.innerHTML = helpsHTML(q);
    const persist = () => { if (S.session?.cur) S.session.cur.help = cur.help; save(); };
    const removeWrong = n => {
      const left = shuffle(q.options.map((_, i) => i).filter(i => i !== q.answer && !cur.help.removed.includes(i)));
      cur.help.removed.push(...left.slice(0, n));
    };
    el.querySelector('#use-hint')?.addEventListener('click', () => {
      if (cur.hints[cur.help.n]?.near && !WORLD) return toast('The map is still loading. Try again in a moment.');
      if (!spend(COST.hint)) return toast('Not enough points yet.');
      const hint = cur.hints[cur.help.n++];
      if (hint.remove) { removeWrong(1); cur.help.texts.push('One wrong answer removed.'); renderOptions(q); }
      else if (hint.fill) { const nm = fillOne(q); cur.help.texts.push(nm ? `Filled in for you: ${nm}.` : 'Everything you need is already in place.'); if (S.session?.cur) S.session.cur.ia = cur.ia; renderInteractive(q); }
      else if (hint.near) { const t = nearHint(q); cur.help.texts.push(t); renderMapQuestion(q); }
      else cur.help.texts.push(hint.text);
      persist(); renderHelps(q);
    });
    el.querySelector('#use-fifty')?.addEventListener('click', () => {
      if (!spend(COST.fifty)) return toast('Not enough points yet.');
      cur.help.fifty = true; removeWrong(2); cur.help.texts.push('50:50: two wrong answers removed.');
      persist(); renderOptions(q); renderHelps(q);
    });
  }

  /* ---------- quiz ---------- */
  /* Select-all questions with a `pool` draw a fresh set of four options each time they're asked,
     with anywhere from one to four correct answers (as many as the pool allows). */
  function drawSet(q) {
    const P = q.pool; if (!P) return null;
    const C = P.correct.length, W = P.wrong.length;
    const lo = Math.max(1, 4 - W), hi = Math.min(4, C);
    const k = lo + Math.floor(Math.random() * (hi - lo + 1));
    const opts = shuffle(P.correct).slice(0, k).concat(shuffle(P.wrong).slice(0, 4 - k));
    return { options: opts, answer: opts.map((_, i) => i).slice(0, k) };
  }
  const withInst = (q, inst) => inst ? { ...q, options: inst.options, answer: inst.answer } : q;
  let cur = null; // { q, perm, picked:Set, mapPick, answered, correct }
  function renderQuiz() {
    const s = S.session;
    if (!s) return go('home');
    // skip anything removed from the bank
    while (s.i < s.queue.length && !BY_ID[s.queue[s.i]]) s.i++;
    if (s.i >= s.queue.length) return s.kind === 'practice' ? endPractice() : finishSession();
    const q = BY_ID[s.queue[s.i]];
    if (!cur || cur.q.id !== q.id || !s.cur || s.cur.id !== q.id) {
      const saved = s.cur && s.cur.id === q.id ? s.cur : null;
      const inst = (saved && saved.inst) || drawSet(q);
      const qq = withInst(q, inst);
      cur = saved
        ? { q: qq, inst, perm: saved.perm, picked: new Set(saved.picked || []), mapPick: saved.mapPick || null, answered: !!saved.answered, correct: !!saved.correct, ia: saved.ia, result: saved.result }
        : { q: qq, inst, perm: shuffle([0, 1, 2, 3, 4].slice(0, (qq.options || []).length)), picked: new Set(), mapPick: null, answered: false, correct: false };
      if (isIA(q) && !cur.ia) cur.ia = Interactive.initState(q);
      cur.help = (saved && saved.help) || { n: 0, texts: [], removed: [], fifty: false };
      cur.gain = saved && saved.gain;
      if (!saved || (inst && !saved.inst)) { s.cur = { ...(saved || {}), id: q.id, perm: cur.perm, ia: cur.ia, inst }; save(); }
    }
    return renderQuizView(cur.q);
  }
  function renderQuizView(q) {
    const s = S.session;
    const n = s.queue.length;
    const label = s.kind === 'daily' ? "Today's set" : s.label;
    let counter = `${label} · ${s.i + 1} of ${n}`;
    if (s.kind === 'practice') counter = `Practice · ${s.i + 1} of ${n}`;
    const D = S.daily;
    if (s.kind === 'daily' && D && D.nNew !== undefined) {
      const k = D.queue.indexOf(q.id), nR = D.queue.length - D.nNew;
      if (k >= 0) counter = k < D.nNew ? `New · ${k + 1} of ${D.nNew}` : `Review · ${k - D.nNew + 1} of ${nR}`;
    }
    $app.innerHTML = `
      ${topbar(label, counter)}
      <div class="bar"><span style="width:${pct(s.i, n)}%"></span></div>
      <div class="chip">${esc(SUBJECTS[q.subject] || q.subject)}${q.topic ? ` <span class="topic">· ${esc(q.topic)}</span>` : ''}</div>
      ${q.intro ? `<p class="intro">${esc(q.intro)}</p>` : ''}
      <p class="prompt">${esc(q.prompt)}</p>
      ${q.type === 'multi' ? `<p class="hint">Select all that apply${q.pool ? '. It could be just one, or more' : ''}</p>` : ''}
      <div id="answer-area" class="${isIA(q) ? 'ia ia-' + q.type : ''}"></div>
      <div id="helps"></div>
      <div id="after"></div>`;
    if (s.kind === 'practice') on('#back', endPractice); else bindBack();
    if (isIA(q)) renderInteractive(q); else if (q.type === 'map') renderMapQuestion(q); else renderOptions(q);
    renderHelps(q);
    if (cur.answered) renderAfter();
  }

  function renderOptions(q) {
    const area = $app.querySelector('#answer-area');
    const multi = q.type === 'multi';
    const correctSet = new Set(multi ? q.answer : [q.answer]);
    area.innerHTML = `<div class="opts">${cur.perm.map((oi, k) => {
      let cls = 'opt' + (multi ? ' multi' : '');
      let tag = '';
      if (cur.answered) {
        const isRight = correctSet.has(oi), was = cur.picked.has(oi);
        if (isRight && was) { cls += ' right'; tag = multi ? '✓' : ''; }
        else if (!isRight && was) { cls += ' wrong'; tag = multi ? 'not correct' : ''; }
        else if (isRight && !was) { cls += multi ? ' missed' : ' right'; tag = multi ? 'missed' : ''; }
      } else if (cur.picked.has(oi)) cls += ' sel';
      const gone = !cur.answered && cur.help && cur.help.removed.includes(oi);
      if (gone) cls += ' gone';
      return `<button class="${cls}" data-oi="${oi}" ${cur.answered || gone ? 'disabled' : ''}><span class="key">${LETTERS[k]}</span><span>${esc(q.options[oi])}</span>${tag ? `<span class="tag">${tag}</span>` : ''}</button>`;
    }).join('')}</div>
    ${multi && !cur.answered ? `<button class="btn primary block" id="submit" style="margin-top:14px" ${cur.picked.size ? '' : 'disabled'}>Check answer</button>` : ''}`;
    if (cur.answered) return;
    area.querySelectorAll('.opt').forEach(b => b.addEventListener('click', () => {
      const oi = +b.dataset.oi;
      if (multi) { cur.picked.has(oi) ? cur.picked.delete(oi) : cur.picked.add(oi); if (S.session?.cur?.id === q.id) { S.session.cur.picked = [...cur.picked]; save(); } renderOptions(q); }
      else { cur.picked = new Set([oi]); submit(oi === q.answer); }
    }));
    const sb = area.querySelector('#submit');
    if (sb) sb.addEventListener('click', () => {
      const ok = cur.picked.size === correctSet.size && [...cur.picked].every(x => correctSet.has(x));
      submit(ok);
    });
  }

  function submit(correct, result) {
    cur.answered = true; cur.correct = correct; cur.result = result || null;
    const s = S.session;
    if (s.kind !== 'practice') {
      grade(cur.q.id, correct, s.kind === 'daily' ? 'daily' : s.kind);
      cur.gain = award(correct, result, cur.help && (cur.help.n > 0 || cur.help.fifty));
    }
    s.results.push({ id: cur.q.id, correct, score: result ? Math.round(result.score * 100) / 100 : undefined });
    if (s.kind === 'daily' && S.daily && !S.daily.done.includes(cur.q.id)) S.daily.done.push(cur.q.id);
    s.cur = { id: cur.q.id, perm: cur.perm, picked: [...cur.picked], mapPick: cur.mapPick, answered: true, correct, ia: cur.ia, result: cur.result, inst: cur.inst, help: cur.help, gain: cur.gain };
    save();
    renderHelps(cur.q);
    cur.fresh = true;
    if (isIA(cur.q)) renderInteractive(cur.q); else if (cur.q.type === 'map') renderMapQuestion(cur.q); else renderOptions(cur.q);
    renderAfter();
    revealFX(correct);
    cur.fresh = false;
  }

  /* ---------- answer animations ---------- */
  const calmFX = () => window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  // Sparks fly outward from all around the edge of the answer.
  function sparks(anchor, delay = 0) {
    const r = anchor.getBoundingClientRect();
    if (!r.width) return;
    const box = document.createElement('div'); box.className = 'sparks';
    box.style.left = (r.left + window.scrollX) + 'px'; box.style.top = (r.top + window.scrollY) + 'px';
    const per = 2 * (r.width + r.height), n = Math.max(14, Math.min(34, Math.round(per / 28)));
    for (let i = 0; i < n; i++) {
      let t = ((i + Math.random() * .8) / n) * per, x, y, nx, ny;
      if (t < r.width) { x = t; y = 0; nx = 0; ny = -1; }
      else if ((t -= r.width) < r.height) { x = r.width; y = t; nx = 1; ny = 0; }
      else if ((t -= r.height) < r.width) { x = r.width - t; y = r.height; nx = 0; ny = 1; }
      else { t -= r.width; x = 0; y = r.height - t; nx = -1; ny = 0; }
      const d = 14 + Math.random() * 22, wob = (Math.random() - .5) * 18;
      const sp = document.createElement('i');
      sp.style.left = x + 'px'; sp.style.top = y + 'px';
      sp.style.setProperty('--dx', (nx * d + (ny ? wob : 0)) + 'px'); sp.style.setProperty('--dy', (ny * d + (nx ? wob : 0)) + 'px');
      sp.style.animationDelay = (delay + Math.random() * 120) + 'ms';
      if (i % 3 === 0) sp.className = 'gold';
      box.appendChild(sp);
    }
    document.body.appendChild(box); setTimeout(() => box.remove(), delay + 1200);
  }
  function revealFX(correct) {
    const area = $app.querySelector('#answer-area'), after = $app.querySelector('#after');
    const verdict = after && after.querySelector('.verdict');
    try { navigator.vibrate && navigator.vibrate(correct ? 15 : [35, 50, 35]); } catch (e) {}
    if (calmFX() || !area || !area.animate) return;
    let wait = 0;
    const opts = [...area.querySelectorAll('.opt')];
    if (opts.length) {
      const multi = cur.q.type === 'multi';
      let k = 0;
      opts.forEach(el => {
        const state = el.classList.contains('wrong') ? 'wrong' : el.classList.contains('right') || el.classList.contains('missed') ? 'right' : null;
        if (!state) return;
        const delay = multi ? 150 + k++ * 260 : 0;
        wait = Math.max(wait, delay + 300);
        if (correct && el.classList.contains('right')) sparks(el, delay + 120);
        if (state === 'wrong') el.animate([{ transform: 'translateX(0)', filter: multi ? 'grayscale(1)' : 'none' }, { transform: 'translateX(-7px)', filter: 'none', offset: .2 }, { transform: 'translateX(6px)', offset: .4 }, { transform: 'translateX(-4px)', offset: .6 }, { transform: 'translateX(2px)', offset: .8 }, { transform: 'none' }], { duration: 420, delay, easing: 'ease-out', fill: 'backwards' });
        else el.animate([{ transform: 'scale(.96)', filter: multi ? 'grayscale(1)' : 'none' }, { transform: 'scale(1.035)', filter: 'none', offset: .55 }, { transform: 'none' }], { duration: 380, delay, easing: 'ease-out', fill: 'backwards' });
      });
    } else if (cur.q.type === 'order' || cur.q.type === 'timeline') wait = 700;
    if (verdict) {
      if (!correct) verdict.animate([{ transform: 'none' }, { transform: 'translateX(-6px)', offset: .25 }, { transform: 'translateX(5px)', offset: .5 }, { transform: 'translateX(-3px)', offset: .75 }, { transform: 'none' }], { duration: 400, delay: wait, easing: 'ease-out' });
      if (correct && verdict.textContent.trim()) verdict.animate([{ transform: 'scale(.9)', opacity: 0 }, { transform: 'scale(1.06)', opacity: 1, offset: .6 }, { transform: 'none' }], { duration: 420, delay: wait, easing: 'ease-out', fill: 'backwards' });
    }
    if (correct && !opts.length) {
      const target = area.querySelector('.ia-result, .tl-q, .mapwrap, .est, .cw, .diagram') || area;
      setTimeout(() => sparks(target), wait);
    }
    [...after.children].slice(1).forEach((el, i) => el.animate([{ transform: 'translateY(10px)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 360, delay: wait + 120 + i * 60, easing: 'ease-out', fill: 'backwards' }));
  }

  /* ---------- interactive questions (see interactive.js) ---------- */
  const isIA = q => !!q && window.Interactive && Interactive.TYPES.has(q.type);
  function renderInteractive(q, opts = {}) {
    const area = opts.area || $app.querySelector('#answer-area');
    Interactive.render(q, opts.state || cur.ia, {
      area,
      reveal: opts.reveal ?? cur.answered,
      animate: !opts.readOnly && !!cur.fresh,
      loadWorld, toast,
      onChange: st => { if (opts.readOnly) return; cur.ia = st; if (S.session?.cur?.id === q.id) { S.session.cur.ia = st; save(); } },
      onSubmit: res => submit(res.score >= Interactive.PASS, res)
    });
  }

  function explanationHTML(q) {
    let body = '';
    if (q.vocab) {
      const v = q.vocab, L = vocabLabels(q);
      body = `<div class="vhead"><b>${esc(v.word)}</b><span class="muted">${[v.pronunciation, v.partOfSpeech].filter(Boolean).map(esc).join(' · ')}</span>${'speechSynthesis' in window ? `<button class="speak" data-say="${esc(v.word)}" aria-label="Hear it">🔊</button>` : ''}</div><dl>
        <dt>${L.def}</dt><dd>${esc(v.definition)}</dd>
        <dt>${L.con}</dt><dd>${esc(v.connotation)}</dd>
        <dt>In a sentence</dt><dd class="example">“${esc(v.example)}”</dd>
        ${v.etymology ? `<dt>${L.ety}</dt><dd>${esc(v.etymology)}</dd>` : ''}
      </dl>`;
    } else {
      body = `<p>${esc(q.explanation)}</p>`;
      const notes = q.pool?.notes ? (q.options || []).filter(o => q.pool.notes[o]) : [];
      if (notes.length) body += `<ul class="opt-notes">${notes.map(o => `<li><b>${esc(o)}</b>: ${esc(q.pool.notes[o])}</li>`).join('')}</ul>`;
    }
    [].concat(q.visual || []).forEach((_, i) => { body += `<figure class="visual" data-visual="${esc(q.id)}-${i}"></figure>`; });
    if (q.eli5) body += `<details class="eli5"><summary>ELI5</summary><p>${esc(q.eli5)}</p></details>`;
    return `<div class="explain">${body}</div>`;
  }

  function vocabLabels(q) { return q.subject === 'idioms' ? { def: 'Meaning', con: 'Tone and usage', ety: 'Origin' } : { def: 'Definition', con: 'Connotation', ety: 'Where it comes from' }; }

  function renderAfter() {
    const q = cur.q, s = S.session, c = peekCard(q.id);
    const retired = c.status === 'retired';
    const last = s.i + 1 >= s.queue.length;
    const hasLM = !!(q.learnMore || q.vocab);
    $app.querySelector('#after').innerHTML = `
      <div class="verdict ${cur.correct ? 'good' : 'bad'}">${isIA(q) && cur.result
        ? (cur.result.score >= 0.999 ? 'Perfect. ' : cur.correct ? 'Nearly. ' : 'Not quite. ') + `<span class="vsum">${esc(cur.result.text)}</span>`
        : cur.correct ? '' : (q.type === 'map' ? 'Not quite. The answer is highlighted.' : 'Not quite.')}</div>
      ${pointsLineHTML(cur.gain)}
      ${explanationHTML(q)}
      <div class="actions">
        ${q.source?.url ? `<a class="btn" href="${esc(q.source.url)}" target="_blank" rel="noopener">Source ↗</a>` : '<span></span>'}
        ${hasLM ? `<button class="btn" id="lm">Learn more</button>` : '<span></span>'}
        <button class="btn easy ${retired ? 'done' : ''}" id="easy">${retired ? 'Retired · undo' : 'Too easy'}</button>
        ${saveBtnHTML(q.id)}
        <button class="btn primary wide" id="next">${last ? (s.kind === 'practice' ? 'Back to the list' : 'Finish') : 'Next'}</button>
      </div>
      ${s.kind === 'practice' ? '<p class="small muted" style="margin:10px 0 0;text-align:center">Practice only: your review schedule and points are unchanged.</p>' : ''}
      ${s.kind !== 'practice' && c.status === 'learning' && !retired ? `<p class="small muted" style="margin:10px 0 0;text-align:center">This question comes back in ${c.interval} day${c.interval === 1 ? '' : 's'}.</p>` : ''}
      ${q.source?.label ? `<p class="small muted" style="margin:10px 0 0">Source: ${esc(q.source.label)}</p>` : ''}
      <a class="report" href="${REPO_URL}/issues/new?title=${encodeURIComponent('Question ' + q.id + ': ')}&body=${encodeURIComponent('Question: ' + q.prompt + '\n\nWhat looks wrong:\n')}" target="_blank" rel="noopener">Something wrong with this question?</a>`;
    mountVisual(q);
    bindSave(q.id);
    on('#lm', () => openLearnMore(q));
    on('#easy', () => {
      if (peekCard(q.id).status === 'retired') { unretire(q.id); toast('Restored.'); }
      else { retire(q.id); toast('Retired. It won\'t be asked again.', 'Undo', () => { unretire(q.id); renderAfter(); }); }
      renderAfter();
    });
    on('#next', () => { s.i += 1; s.cur = null; cur = null; save(); renderQuiz(); window.scrollTo(0, 0); });
  }

  function finishSession() {
    const s = S.session;
    const right = s.results.filter(r => r.correct).length;
    const total = s.results.length;
    if (s.kind === 'daily' && S.daily) { const d = S.days[today()] || (S.days[today()] = { answered: 0, correct: 0, dailyDone: false }); d.dailyDone = true; }
    const dayB = dayStreakBonus(); if (dayB) { P().bal += dayB; P().earned += dayB; s.pts = (s.pts || 0) + dayB; }
    if (s.kind === 'weekly' && total) S.weekly.push({ date: today(), correct: right, total });
    const summary = { kind: s.kind, label: s.label, right, total, results: s.results, pts: s.pts || 0, dayB };
    S.session = null; cur = null; save();
    go('results', summary);
  }

  function renderResults() {
    const r = params;
    const misses = r.results.filter(x => !x.correct).map(x => BY_ID[x.id]).filter(Boolean);
    const score = pct(r.right, r.total);
    // 7-day average, before and after this session (this session's answers are already in the history)
    const since = addDays(today(), -6);
    const week = Object.values(S.cards).flatMap(c => c.history).filter(h => h[0] >= since);
    const wRight = week.filter(h => h[1]).length, wTotal = week.length;
    const before = wTotal - r.total > 0 ? pct(wRight - r.right, wTotal - r.total) : null;
    const after = pct(wRight, wTotal);
    const gained = r.pts || 0, balEnd = P().bal, balStart = balEnd - gained;
    const R = 66, C = 2 * Math.PI * R;
    $app.innerHTML = `${topbar('')}
      <div class="res">
        <div class="ring">
          <svg viewBox="0 0 160 160"><circle class="track" cx="80" cy="80" r="${R}"/><circle class="fill" id="ring" cx="80" cy="80" r="${R}" stroke-dasharray="${C}" stroke-dashoffset="${C}"/></svg>
          <div class="ringnum"><b id="pctnum">0</b><span>%</span><small>CORRECT</small></div>
        </div>
        <div class="weekavg">
          <span class="muted">Past 7 days</span>
          <b id="weeknum">${before ?? after}%</b>
          <span class="delta" id="delta"></span>
        </div>
        <div class="balwrap"><span class="balbig" id="balbig">★ <b id="balnum">${pt(balStart)}</b></span><span class="plus" id="plus">+${pt(gained)}</span></div>
      </div>
      ${misses.length ? `<h2>Worth another look</h2><div class="list">${misses.map(q => `<button class="item" data-id="${q.id}"><span>${contextLine(q)}${esc(shortPrompt(q))}</span><span>›</span></button>`).join('')}</div>` : ''}
      <div class="row" style="margin-top:22px">
        <button class="btn primary" id="more">Keep going</button>
        <button class="btn" id="home">Home</button>
      </div>`;
    bindBack();
    on('#more', () => startExtended(null));
    on('#home', () => go('home'));
    $app.querySelectorAll('[data-id]').forEach(b => b.addEventListener('click', () => go('review', { id: b.dataset.id, back: 'home' })));

    const $ = id => $app.querySelector('#' + id);
    const calm = calmFX();
    const ease = t => 1 - Math.pow(1 - t, 3);
    const count = (el, from, to, ms, delay, suffix = '', fmt = Math.round) => {
      if (calm) { el.textContent = fmt(to) + suffix; return; }
      setTimeout(() => {
        const t0 = performance.now();
        const step = now => { const t = Math.min(1, (now - t0) / ms); el.textContent = fmt(from + (to - from) * ease(t)) + suffix; if (t < 1) requestAnimationFrame(step); };
        requestAnimationFrame(step);
      }, delay);
    };
    // 1. the ring fills to this session's score
    const ring = $('ring');
    ring.style.stroke = score >= 80 ? 'var(--good)' : score >= 50 ? 'var(--warn)' : 'var(--bad)';
    if (calm) ring.style.strokeDashoffset = C * (1 - score / 100);
    else requestAnimationFrame(() => { ring.style.transition = 'stroke-dashoffset 1.2s cubic-bezier(.2,.8,.2,1)'; ring.style.strokeDashoffset = C * (1 - score / 100); });
    count($('pctnum'), 0, score, 1200, 0);
    // 2. the 7-day average moves to include this session
    const showDelta = () => {
      if (before === null || before === after) return;
      const d = $('delta'); d.textContent = `${after > before ? '▲' : '▼'} ${Math.abs(after - before)}`; d.className = 'delta ' + (after > before ? 'up' : 'down');
      if (!calm) d.animate([{ opacity: 0, transform: 'translateY(4px)' }, { opacity: 1, transform: 'none' }], { duration: 300, fill: 'backwards' });
    };
    if (before !== null) count($('weeknum'), before, after, 900, 1300, '%');
    setTimeout(showDelta, calm ? 0 : 2250);
    // 3. the points you earned pop up and drop into your total
    const plus = $('plus'), balnum = $('balnum'), balbig = $('balbig');
    if (!gained) plus.remove();
    else if (calm) { plus.remove(); balnum.textContent = pt(balEnd); }
    else {
      plus.animate([
        { opacity: 0, transform: 'translate(0, 10px) scale(.6)' },
        { opacity: 1, transform: 'translate(0, -16px) scale(1.15)', offset: .35 },
        { opacity: 1, transform: 'translate(0, -16px) scale(1)', offset: .6 },
        { opacity: 0, transform: 'translate(-40px, 4px) scale(.5)' }
      ], { duration: 1300, delay: 2300, easing: 'ease-in-out', fill: 'both' });
      setTimeout(() => {
        count(balnum, balStart, balEnd, 700, 0, '', pt);
        balbig.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.18)', offset: .4 }, { transform: 'scale(1)' }], { duration: 650, easing: 'ease-out' });
      }, 3350);
    }
  }
  // Some prompts lean on their lead-in ("What was it called?"). In lists, add the lead-in so they make sense alone.
  const LEANS = /\b(it|its|that|this|these|they|them|their|he|she|his|her|the city|the war|the country|the agreement)\b|^(put|label|match|complete|place|solve|tap|sort)\b/i;
  function shortPrompt(q) { return q.prompt; }
  function contextLine(q) {
    if (!LEANS.test(q.prompt)) return '';
    const first = (q.intro || '').split(/(?<=[.!?])\s/)[0];
    return first ? `<div class="ctx">${esc(first.length > 90 ? first.slice(0, 87).replace(/\s\S*$/, '') + '…' : first)}</div>` : '';
  }

  /* ---------- map questions ---------- */
  let WORLD = null, WORLD_NB = [];
  async function loadWorld() {
    if (WORLD) return WORLD;
    const t = await (await fetch('data/countries-50m.json')).json();
    WORLD = topojson.feature(t, t.objects.countries).features;
    WORLD_NB = topojson.neighbors(t.objects.countries.geometries);
    return WORLD;
  }
  async function renderMapQuestion(q, opts = {}) {
    const area = opts.area || $app.querySelector('#answer-area');
    const reveal = opts.reveal ?? cur.answered;
    area.innerHTML = `<div class="mapwrap" id="map"><p class="loading">Loading map…</p></div>
      ${reveal ? '' : `<p class="maphelp">Tap the map to place your answer. You can change it before you check.</p>
      <button class="btn primary block" id="submit" ${cur.mapPick ? '' : 'disabled'}>Check answer</button>`}`;
    const world = await loadWorld();
    const wrap = area.querySelector('#map');
    if (!wrap) return;
    const W = 600, H = Math.round(600 * (q.map.aspect || 0.78));
    const [[w, s], [e, n]] = q.map.bounds;
    const proj = d3.geoMercator().fitExtent([[0, 0], [W, H]], { type: 'Feature', geometry: { type: 'MultiPoint', coordinates: [[w, s], [e, n], [w, n], [e, s]] } });
    const path = d3.geoPath(proj);
    const t = q.map.target;
    const pick = opts.pick !== undefined ? opts.pick : cur.mapPick;
    const inView = f => { const b = path.bounds(f); return b[1][0] > 0 && b[0][0] < W && b[1][1] > 0 && b[0][1] < H; };
    const feats = world.filter(inView);
    let shapes = feats.map((f, i) => {
      const name = f.properties.name;
      let cls = 'land';
      if (reveal && t.kind === 'country' && name === t.name) cls += ' right';
      else if (reveal && pick?.country === name) cls += ' wrong';
      else if (!reveal && pick?.country === name) cls += ' sel';
      if (!reveal && cur?.help?.shown?.includes(name)) cls += ' hintc';
      return `<path class="${cls}" data-name="${esc(name)}" d="${path(f)}"/>`;
    }).join('');
    let overlay = '';
    if (!reveal) for (const f of feats) {
      if (!cur?.help?.shown?.includes(f.properties.name)) continue;
      const c = path.centroid(f);
      if (c[0] > 10 && c[0] < W - 10 && c[1] > 10 && c[1] < H - 10) overlay += `<text class="lbl hintlbl" x="${c[0]}" y="${c[1]}">${esc(f.properties.name)}</text>`;
    }
    if (t.kind === 'point' && reveal) {
      const c = proj([t.lon, t.lat]);
      const edge = proj([t.lon, t.lat + t.radiusKm / 111]);
      const r = Math.max(10, Math.abs(c[1] - edge[1]));
      overlay += `<circle class="zone" cx="${c[0]}" cy="${c[1]}" r="${r}"/>`;
    }
    if (pick?.lonlat) {
      const p = proj(pick.lonlat);
      overlay += `<circle class="pin ${reveal && !cur.correct ? 'wrong' : ''}" cx="${p[0]}" cy="${p[1]}" r="7"/>`;
    }
    if (reveal) {
      // label the countries in view so the answer screen teaches the neighborhood
      const labels = feats.map(f => {
        const a = path.area(f); const c = path.centroid(f);
        const key = (t.kind === 'country' && f.properties.name === t.name) || pick?.country === f.properties.name;
        if (!key && a < 900) return '';
        if (!(c[0] > 10 && c[0] < W - 10 && c[1] > 10 && c[1] < H - 10)) return '';
        return `<text class="lbl ${key ? 'key' : ''}" x="${c[0]}" y="${c[1]}">${esc(f.properties.name)}</text>`;
      }).join('');
      overlay += labels;
      if (t.kind === 'point') { const c = proj([t.lon, t.lat]); overlay += `<text class="lbl key" x="${c[0]}" y="${c[1] - 16}">${esc(t.label)}</text>`; }
    }
    wrap.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Blank map">${shapes}${overlay}</svg>`;
    if (reveal || opts.readOnly) return;
    const svg = wrap.querySelector('svg');
    svg.addEventListener('click', ev => {
      const pt = svg.createSVGPoint(); pt.x = ev.clientX; pt.y = ev.clientY;
      const loc = pt.matrixTransform(svg.getScreenCTM().inverse());
      const lonlat = proj.invert([loc.x, loc.y]);
      const hit = ev.target.closest('path');
      cur.mapPick = { lonlat, country: hit ? hit.dataset.name : null };
      if (S.session?.cur?.id === q.id) { S.session.cur.mapPick = cur.mapPick; save(); }
      renderMapQuestion(q);
    });
    area.querySelector('#submit')?.addEventListener('click', () => {
      let ok = false;
      if (t.kind === 'country') ok = cur.mapPick.country === t.name;
      else ok = d3.geoDistance(cur.mapPick.lonlat, [t.lon, t.lat]) * 6371 <= t.radiusKm;
      submit(ok);
    });
  }

  /* ---------- visuals in answer explanations ----------
     kind "map": highlighted country groups, lines (rivers, borders), points, with a legend.
     kind "timeline": a short vertical timeline. */
  async function mountVisual(q) {
    [].concat(q.visual || []).forEach((v, i) => {
      const fig = $app.querySelector(`[data-visual="${q.id}-${i}"]`);
      if (fig) renderVisualInto(fig, v, q.id + '-' + i);
    });
  }
  // Every visual is drawn in code (SVG/HTML), so it adds no image downloads and stays light.
  async function renderVisualInto(fig, v, key) {
    const cap = v.caption ? `<figcaption>${esc(v.caption)}</figcaption>` : '';
    if (v.kind === 'flow') {
      fig.innerHTML = `<ol class="flow">${v.steps.map((st, i) => `<li><b>${esc(st.title)}</b>${st.text ? `<span>${esc(st.text)}</span>` : ''}</li>${i < v.steps.length - 1 ? '<li class="arrow" aria-hidden="true">↓</li>' : ''}`).join('')}${v.loop ? '<li class="arrow loop" aria-hidden="true">↺ and back to the start</li>' : ''}</ol>${cap}`;
      return;
    }
    if (v.kind === 'cards') {
      // A few things side by side, each with a symbol. style: "element" (periodic-table tiles) or "equation" (cards joined by v.ops)
      const card = it => `<div class="vcard${it.tone ? ' t-' + esc(it.tone) : ''}${it.key ? ' key' : ''}">${it.small ? `<i class="vsmall">${esc(it.small)}</i>` : ''}${it.symbol ? `<div class="vsym">${esc(it.symbol)}</div>` : ''}<b>${esc(it.title)}</b>${it.text ? `<span>${esc(it.text)}</span>` : ''}</div>`;
      const body = v.style === 'equation'
        ? v.items.map((it, i) => card(it) + (i < v.items.length - 1 ? `<div class="vop">${esc((v.ops || [])[i] || '+')}</div>` : '')).join('')
        : v.items.map(card).join('');
      const cols = v.columns || Math.min(v.items.length, v.items.length === 4 ? 2 : 3);
      fig.innerHTML = `${v.title ? `<div class="vtitle">${esc(v.title)}</div>` : ''}<div class="vcards ${esc(v.style || '')}" style="--cols:${cols}">${body}</div>${cap}`;
      return;
    }
    if (v.kind === 'bars') {
      const f = v.scale === 'log' ? (x => Math.log10(Math.max(x, 1e-9)) - Math.log10(v.logMin || 0.1)) : (x => x);
      const max = v.scale === 'log' ? Math.max(...v.items.map(it => f(it.value))) : (v.max || Math.max(...v.items.map(it => it.value)));
      fig.innerHTML = `${v.title ? `<div class="vtitle">${esc(v.title)}</div>` : ''}<div class="bars">${v.items.map(it => `<div class="barrow${it.key ? ' key' : ''}"><span class="bl">${esc(it.label)}</span><span class="bt"><span style="width:${Math.max(2, (f(it.value) / max) * 100)}%"></span></span><span class="bv">${esc(it.display ?? it.value)}</span></div>`).join('')}</div>${cap}`;
      return;
    }
    if (v.kind === 'timeline') {
      fig.innerHTML = `<ol class="tl">${v.events.map(e => `<li class="${e.key ? 'key' : ''}"><b>${esc(e.year)}</b><span>${esc(e.label)}</span></li>`).join('')}</ol>${cap}`;
      return;
    }
    if (v.kind !== 'map') return;
    fig.innerHTML = `<div class="mapwrap"><p class="loading">Loading map…</p></div>`;
    const world = await loadWorld();
    const W = 600, H = Math.round(600 * (v.aspect || 0.78));
    const [[w, s], [e, n]] = v.bounds;
    const proj = d3.geoMercator().fitExtent([[0, 0], [W, H]], { type: 'Feature', geometry: { type: 'MultiPoint', coordinates: [[w, s], [e, n], [w, n], [e, s]] } });
    const path = d3.geoPath(proj);
    const tone = {};
    (v.groups || []).forEach(g => g.names.forEach(nm => { tone[nm] = g.tone || 'accent'; }));
    const inView = f => { const b = path.bounds(f); return b[1][0] > 0 && b[0][0] < W && b[1][1] > 0 && b[0][1] < H; };
    const feats = world.filter(inView);
    let svg = feats.map(f => `<path class="land${tone[f.properties.name] ? ' g-' + tone[f.properties.name] : ''}" d="${path(f)}"/>`).join('');
    svg += `<defs><marker id="arr-${key}" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" class="arrowhead"/></marker></defs>`;
    for (const ln of v.lines || []) {
      const d = path({ type: 'LineString', coordinates: ln.coords });
      svg += `<path class="vline ${ln.style || 'river'}" d="${d}" ${ln.arrow ? `marker-end="url(#arr-${key})"` : ''}/>`;
      if (ln.label) { const at = proj(ln.labelAt || ln.coords[Math.floor(ln.coords.length / 2)]); svg += `<text class="lbl line-lbl" x="${at[0] + 8}" y="${at[1]}" text-anchor="start">${esc(ln.label)}</text>`; }
    }
    // country labels: always for highlighted ones, and big neighbors for orientation
    svg += feats.map(f => {
      const nm = f.properties.name, hl = !!tone[nm];
      if (v.labels === 'none') return '';
      const a = path.area(f), c = path.centroid(f);
      if (!hl && a < 2500) return '';
      const at = (v.labelAt || {})[nm]; const pt = at ? proj(at) : c;
      const half = nm.length * 3.4 + 4; // keep labels fully inside the frame
      if (!(pt[0] > half && pt[0] < W - half && pt[1] > 12 && pt[1] < H - 12)) return '';
      return `<text class="lbl ${hl ? 'key' : ''}" x="${pt[0]}" y="${pt[1]}">${esc(nm)}</text>`;
    }).join('');
    for (const p of v.points || []) {
      const c = proj([p.lon, p.lat]);
      if (p.dot !== false) svg += `<circle class="vpt" cx="${c[0]}" cy="${c[1]}" r="6"/>`;
      if (p.label) svg += `<text class="lbl ${p.dot === false ? 'water' : 'key'}" x="${c[0] + (p.dx ?? 0)}" y="${c[1] + (p.dy ?? (p.dot === false ? 0 : -12))}">${esc(p.label)}</text>`;
    }
    const legend = (v.groups || []).filter(g => g.label).map(g => `<span><i class="sw g-${g.tone || 'accent'}"></i>${esc(g.label)}</span>`)
      .concat((v.lines || []).filter(l => l.legend).map(l => `<span><i class="sw-line ${l.style || 'river'}"></i>${esc(l.legend)}</span>`)).join('');
    fig.innerHTML = `<div class="mapwrap"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(v.caption || 'Map')}">${svg}</svg></div>${legend ? `<div class="legend">${legend}</div>` : ''}${cap}`;
  }

  /* ---------- Learn more (Wikipedia, cached for offline) ---------- */
  function lmKey(title) { return LM_PREFIX + title; }
  async function fetchWiki(title) {
    const url = 'https://en.wikipedia.org/w/api.php?action=query&prop=extracts&explaintext=1&exsectionformat=wiki&redirects=1&format=json&origin=*&titles=' + encodeURIComponent(title);
    const j = await (await fetch(url)).json();
    const page = Object.values(j.query.pages)[0];
    if (!page || page.missing !== undefined) throw new Error('missing');
    return { title: page.title, text: (page.extract || '').slice(0, 24000), at: Date.now() };
  }
  async function getWiki(title) {
    try { const c = localStorage.getItem(lmKey(title)); if (c) return JSON.parse(c); } catch (e) {}
    const data = await fetchWiki(title);
    try { localStorage.setItem(lmKey(title), JSON.stringify(data)); } catch (e) { pruneLearnMore(20); try { localStorage.setItem(lmKey(title), JSON.stringify(data)); } catch (e2) {} }
    return data;
  }
  function pruneLearnMore(n) {
    const keys = Object.keys(localStorage).filter(k => k.startsWith(LM_PREFIX));
    const aged = keys.map(k => { try { return [k, JSON.parse(localStorage.getItem(k)).at || 0]; } catch (e) { return [k, 0]; } }).sort((a, b) => a[1] - b[1]);
    aged.slice(0, n).forEach(([k]) => localStorage.removeItem(k));
  }
  async function prefetchLearnMore(ids) {
    if (!navigator.onLine) return;
    for (const id of ids) {
      const q = BY_ID[id]; if (!q?.learnMore?.wiki) continue;
      if (localStorage.getItem(lmKey(q.learnMore.wiki))) continue;
      try { await getWiki(q.learnMore.wiki); } catch (e) { /* fine, will try again later */ }
    }
  }
  function wikiToHTML(text) {
    const out = [];
    for (const raw of text.split('\n')) {
      const line = raw.trim(); if (!line) continue;
      const h = line.match(/^(=+)\s*(.*?)\s*=+$/);
      if (h) { if (STOP_SECTIONS.test(h[2])) break; out.push(h[1].length <= 2 ? `<h3>${esc(h[2])}</h3>` : `<h4>${esc(h[2])}</h4>`); continue; }
      out.push(`<p>${esc(line)}</p>`);
    }
    // drop headings that ended up with nothing under them
    return out.filter((x, i) => !(x.startsWith('<h') && (!out[i + 1] || out[i + 1].startsWith('<h')))).join('');
  }
  async function openLearnMore(q) {
    $sheet.hidden = false; document.body.style.overflow = 'hidden';
    const lmVis = [...[].concat(q.visual || []), ...((q.learnMore && q.learnMore.visuals) || [])].filter(Boolean);
    const head = (title, link) => `<div class="sheetbar"><button id="lm-close">‹ Back to question</button>${link ? `<a class="small" href="${esc(link)}" target="_blank" rel="noopener">Full article ↗</a>` : ''}</div><h1 style="font-size:26px">${esc(title)}</h1>${lmVis.length ? `<div class="lm-visuals">${lmVis.map((_, i) => `<figure class="visual" data-lmv="${i}"></figure>`).join('')}</div>` : ''}`;
    const mountLM = () => $sheet.querySelectorAll('[data-lmv]').forEach(fig => renderVisualInto(fig, lmVis[+fig.dataset.lmv], q.id + '-lm' + fig.dataset.lmv));
    const close = () => { $sheet.querySelector('#lm-close')?.addEventListener('click', closeSheet); mountLM(); };
    const lm = q.learnMore || {};
    if (q.vocab) {
      const v = q.vocab, L = vocabLabels(q);
      $sheet.innerHTML = `<div class="inner">${head(v.word, q.source?.url)}<article>
        ${v.pronunciation ? `<p class="muted">${esc(v.pronunciation)}${v.partOfSpeech ? ' · ' + esc(v.partOfSpeech) : ''}</p>` : ''}
        <h3>${L.def}</h3><p>${esc(v.definition)}</p>
        <h3>${L.con}</h3><p>${esc(v.connotation)}</p>
        <h3>In a sentence</h3><p><em>“${esc(v.example)}”</em></p>
        ${v.etymology ? `<h3>${L.ety}</h3><p>${esc(v.etymology)}</p>` : ''}
        ${v.related ? `<h3>${q.subject === 'idioms' ? 'Related' : 'Related words'}</h3><p>${esc(v.related)}</p>` : ''}
        <div id="lm-more"></div>
      </article></div>`;
      close();
      if (lm.wiki) {
        try {
          const data = await getWiki(lm.wiki);
          const box = $sheet.querySelector('#lm-more');
          if (box) box.innerHTML = `<h3 style="margin-top:34px;border-top:1px solid var(--line);padding-top:20px">More: ${esc(data.title)}</h3>${wikiToHTML(data.text).replace(/<h3>/g, '<h4>').replace(/<\/h3>/g, '</h4>')}<p class="small muted">Text from Wikipedia, available under CC BY-SA 4.0.</p>`;
        } catch (e) { /* offline or missing: the word card above is enough */ }
      }
      return;
    }
    if (lm.text) { $sheet.innerHTML = `<div class="inner">${head(lm.title || 'Learn more', q.source?.url)}<article>${lm.text.split('\n\n').map(p => `<p>${esc(p)}</p>`).join('')}</article></div>`; close(); return; }
    const wikiUrl = 'https://en.wikipedia.org/wiki/' + encodeURIComponent((lm.wiki || '').replace(/ /g, '_'));
    $sheet.innerHTML = `<div class="inner">${head(lm.wiki, wikiUrl)}<p class="loading">Loading…</p></div>`; close();
    try {
      const data = await getWiki(lm.wiki);
      if ($sheet.hidden) return;
      $sheet.innerHTML = `<div class="inner">${head(data.title, wikiUrl)}<article>${wikiToHTML(data.text)}</article>
        <p class="small muted" style="margin-top:30px">Text from Wikipedia, available under CC BY-SA 4.0.</p></div>`;
    } catch (e) {
      $sheet.innerHTML = `<div class="inner">${head(lm.wiki, wikiUrl)}<p class="muted">${navigator.onLine ? 'Couldn\'t load this article here. Tap "Full article" above to read it on Wikipedia.' : 'You\'re offline, and this article wasn\'t saved yet. It will be next time you\'re connected.'}</p></div>`;
    }
    close();
  }
  function closeSheet() { $sheet.hidden = true; $sheet.innerHTML = ''; document.body.style.overflow = ''; }

  /* ---------- browse ---------- */
  function renderBrowse() {
    const seen = BANK.filter(q => peekCard(q.id).history.length);
    const by = {}; for (const q of seen) (by[q.subject] ||= []).push(q);
    $app.innerHTML = `${topbar('Browse')}<h1>Browse</h1>
      <p class="muted">Questions you've answered. To see the whole bank (spoilers), <a href="${REPO_URL}/tree/main/browse" target="_blank" rel="noopener">browse it on GitHub</a>.</p>
      ${browseToggleHTML()}
      <div class="list">${Object.entries(SUBJECTS).map(([k, v]) => `<button class="item" data-s="${k}" ${by[k] ? '' : 'disabled'}><span>${v}<div class="sub">${by[k] ? by[k].length + ' answered' : 'Nothing yet'}</div></span><span>›</span></button>`).join('')}</div>`;
    bindBack(); bindBrowseToggle();
    $app.querySelectorAll('[data-s]').forEach(b => b.addEventListener('click', () => go('browseSubject', { s: b.dataset.s })));
  }
  // Choose before tapping a question: see it answered, or try it again for practice.
  function browseToggleHTML() {
    const pr = !!S.settings.browsePractice;
    return `<div class="seg" role="radiogroup" aria-label="Open questions as">
      <button role="radio" aria-checked="${!pr}" class="${pr ? '' : 'on'}" data-mode="answers">Show answers</button>
      <button role="radio" aria-checked="${pr}" class="${pr ? 'on' : ''}" data-mode="practice">Practice</button></div>`;
  }
  function bindBrowseToggle() {
    $app.querySelectorAll('.seg [data-mode]').forEach(b => b.addEventListener('click', () => {
      S.settings.browsePractice = b.dataset.mode === 'practice'; save();
      $app.querySelectorAll('.seg [data-mode]').forEach(x => { const on = x === b; x.classList.toggle('on', on); x.setAttribute('aria-checked', on); });
    }));
  }
  function renderBrowseSubject() {
    const qs = BANK.filter(q => q.subject === params.s && peekCard(q.id).history.length);
    $app.innerHTML = `<div class="topbar"><button class="back" id="back">‹ Browse</button></div><h1>${SUBJECTS[params.s]}</h1>
      ${browseToggleHTML()}
      <div class="list">${qs.map(q => { const c = peekCard(q.id); const h = c.history; const ok = h.filter(x => x[1]).length;
        return `<button class="item" data-id="${q.id}"><span>${contextLine(q)}${esc(q.prompt)}<div class="sub">${q.topic ? esc(q.topic) + ' · ' : ''}${ok}/${h.length} right${c.status === 'retired' ? ' · retired' : ''}</div></span><span>›</span></button>`; }).join('')}</div>`;
    bindBack('browse'); bindBrowseToggle();
    const ids = qs.map(q => q.id);
    $app.querySelectorAll('[data-id]').forEach(b => b.addEventListener('click', () => {
      // Practice starts at the tapped question and carries on down the list.
      if (S.settings.browsePractice) startPractice(ids.slice(ids.indexOf(b.dataset.id)), params.s);
      else go('review', { id: b.dataset.id, back: 'browseSubject', s: params.s });
    }));
  }
  function renderReviewOne() {
    const q = BY_ID[params.id]; if (!q) return go('home');
    const back = params.back || 'home';
    $app.innerHTML = `<div class="topbar"><button class="back" id="back">‹ Back</button></div>
      <div class="chip">${esc(SUBJECTS[q.subject])}${q.topic ? ` <span class="topic">· ${esc(q.topic)}</span>` : ''}</div>
      ${q.intro ? `<p class="intro">${esc(q.intro)}</p>` : ''}
      <p class="prompt">${esc(q.prompt)}</p>
      <div id="answer-area"></div>
      ${explanationHTML(q.pool ? { ...q, options: q.pool.correct.concat(q.pool.wrong) } : q)}
      <div class="actions">
        ${q.source?.url ? `<a class="btn" href="${esc(q.source.url)}" target="_blank" rel="noopener">Source ↗</a>` : '<span></span>'}
        ${(q.learnMore || q.vocab) ? `<button class="btn" id="lm">Learn more</button>` : '<span></span>'}
        ${saveBtnHTML(q.id).replace('class="btn save', 'class="btn wide save')}
      </div>
      <div id="note-wrap"></div>`;
    on('#back', () => go(back, { s: params.s }));
    on('#lm', () => openLearnMore(q));
    bindSave(q.id); renderNoteBox(q.id);
    mountVisual(q);
    const area = $app.querySelector('#answer-area');
    if (isIA(q)) { area.className = 'ia ia-' + q.type; renderInteractive(q, { area, reveal: true, state: Interactive.solvedState(q), readOnly: true }); }
    else if (q.type === 'map') renderMapQuestion(q, { area, reveal: true, pick: null });
    else {
      const right = new Set(q.type === 'multi' ? q.answer : [q.answer]);
      if (q.pool) area.innerHTML = `<p class="hint">This one draws a different mix each time. All the possible options:</p><div class="opts">${q.pool.correct.map(o => `<div class="opt right"><span class="key">✓</span><span>${esc(o)}</span></div>`).join('')}${q.pool.wrong.map(o => `<div class="opt"><span class="key">✗</span><span>${esc(o)}</span></div>`).join('')}</div>`; else
      area.innerHTML = `<div class="opts">${q.options.map((o, i) => `<div class="opt ${right.has(i) ? 'right' : ''}"><span class="key">${LETTERS[i]}</span><span>${esc(o)}</span></div>`).join('')}</div>`;
    }
  }

  /* ---------- progress ---------- */
  function renderProgress() {
    const live_ = BANK.filter(live);
    const status = { new: 0, learning: 0, mastered: 0, retired: 0, holding: 0 };
    for (const q of live_) { const c = peekCard(q.id); if (c.status === 'learning' && c.interval >= 21) status.mastered++; else status[c.status] = (status[c.status] || 0) + 1; }
    const all = Object.values(S.cards).flatMap(c => c.history);
    const right = all.filter(h => h[1]).length;
    const since30 = addDays(today(), -29);
    const subjRows = Object.entries(SUBJECTS).map(([k, v]) => {
      const qs = BANK.filter(q => q.subject === k);
      const hs = qs.flatMap(q => peekCard(q.id).history).filter(h => h[0] >= since30);
      const seen = qs.filter(q => peekCard(q.id).history.length).length;
      return { k, v, acc: hs.length ? pct(hs.filter(h => h[1]).length, hs.length) : null, seen, total: qs.length };
    });
    // 12-week heatmap, columns are weeks (Sunday first)
    const start = addDays(today(), -(7 * 11 + new Date().getDay()));
    let cells = '';
    for (let i = 0; i < 84; i++) {
      const d = addDays(start, i);
      if (d > today()) { cells += '<i class="future"></i>'; continue; }
      const a = S.days[d]?.answered || 0;
      cells += `<i class="${a === 0 ? '' : a < 10 ? 'l1' : a < 25 ? 'l2' : 'l3'}" title="${d}: ${a}"></i>`;
    }
    const retired = BANK.filter(q => peekCard(q.id).status === 'retired');
    const st = S.settings;
    $app.innerHTML = `${topbar('Progress')}<h1>Progress</h1>
      <div class="stats" style="margin-top:14px">
        <div class="stat"><b>${streak()}</b><span>day streak</span></div>
        <div class="stat"><b>★ ${pt(P().bal)}</b><span>points to spend</span></div>
        <div class="stat"><b>${P().best}</b><span>best run in a row</span></div>
        <div class="stat"><b>${all.length}</b><span>answers</span></div>
        <div class="stat"><b>${pct(right, all.length)}%</b><span>correct overall</span></div>
        <div class="stat"><b>${status.learning + status.holding}</b><span>learning</span></div>
        <div class="stat"><b>${status.mastered}</b><span>mastered (3+ weeks)</span></div>
        <div class="stat"><b>${status.new}</b><span>not seen yet</span></div>
      </div>
      <h2>Last 12 weeks</h2>
      <div class="heat">${cells}</div>
      <h2>By subject <span class="small muted">(accuracy, last 30 days)</span></h2>
      ${subjRows.map(r => `<div class="subjrow"><span>${r.v}<div class="small muted">${r.seen}/${r.total} seen</div></span><div class="meter"><span style="width:${r.acc ?? 0}%"></span></div><span class="small" style="text-align:right">${r.acc === null ? '–' : r.acc + '%'}</span></div>`).join('')}
      <h2>Weekly reviews</h2>
      ${S.weekly.length ? `<div class="list">${S.weekly.slice(-8).reverse().map(w => `<div class="item"><span>${w.date}</span><b>${w.correct}/${w.total} · ${pct(w.correct, w.total)}%</b></div>`).join('')}</div>` : '<p class="muted">No weekly reviews yet. The Home screen highlights one at the weekend, but you can take it any time.</p>'}
      <h2>Retired questions</h2>
      ${retired.length ? `<div class="list">${retired.map(q => `<div class="item"><span>${esc(q.prompt)}<div class="sub">${esc(SUBJECTS[q.subject])}</div></span><button class="btn ghost small" data-restore="${q.id}">Restore</button></div>`).join('')}</div>` : '<p class="muted">Nothing marked "too easy" yet.</p>'}
      <h2>Settings</h2>
      <div class="field"><span>New questions each day (first)</span><select id="set-new">${[10, 15].map(n => `<option ${n === st.dailyNew ? 'selected' : ''}>${n}</option>`).join('')}</select></div>
      <div class="field"><span>Review questions after that</span><select id="set-rev">${[5, 10, 15].map(n => `<option ${n === st.dailyReview ? 'selected' : ''}>${n}</option>`).join('')}</select></div>
      <h2>Backup</h2>
      <p class="muted small">Progress is saved on this phone only. Export a backup now and then, or to move to a new device.</p>
      <div class="row"><button class="btn" id="export">Export progress</button><label class="btn" style="position:relative">Import<input id="import" type="file" accept="application/json" style="position:absolute;inset:0;opacity:0"></label></div>
      <p class="small muted" style="margin-top:24px">Brainfood ${VERSION} · <a href="${REPO_URL}" target="_blank" rel="noopener">GitHub</a></p>`;
    bindBack();
    $app.querySelectorAll('[data-restore]').forEach(b => b.addEventListener('click', () => { unretire(b.dataset.restore); toast('Restored.'); renderProgress(); }));
    const applySet = () => {
      // rebuild today's set if you haven't started it yet; otherwise the change starts tomorrow
      if (!S.daily || S.daily.date !== today() || !S.daily.done.length) { S.daily = null; if (S.session?.kind === 'daily') S.session = null; ensureDaily(); toast('Today\'s set updated.'); }
      else toast('Applies from tomorrow\'s set.');
      save();
    };
    $app.querySelector('#set-new').addEventListener('change', e => { st.dailyNew = +e.target.value; applySet(); });
    $app.querySelector('#set-rev').addEventListener('change', e => { st.dailyReview = +e.target.value; applySet(); });
    on('#export', () => {
      const blob = new Blob([JSON.stringify(S, null, 1)], { type: 'application/json' });
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `brainfood-progress-${today()}.json`; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    });
    $app.querySelector('#import').addEventListener('change', async e => {
      const f = e.target.files[0]; if (!f) return;
      try { const data = JSON.parse(await f.text()); if (!data.cards) throw 0; S = Object.assign(DEFAULT_STATE(), data); save(); toast('Progress imported.'); renderProgress(); }
      catch (err) { toast('That file doesn\'t look like a Brainfood backup.'); }
    });
  }

  /* ---------- toast ---------- */
  let toastTimer;
  function toast(msg, actionLabel, action) {
    clearTimeout(toastTimer);
    $toast.innerHTML = `<span>${esc(msg)}</span>${actionLabel ? `<button>${esc(actionLabel)}</button>` : ''}`;
    $toast.hidden = false;
    if (actionLabel) $toast.querySelector('button').addEventListener('click', () => { action(); $toast.hidden = true; });
    toastTimer = setTimeout(() => { $toast.hidden = true; }, 4000);
  }

  /* ---------- boot ---------- */
  async function boot() {
    try { await loadBank(); }
    catch (e) { $app.innerHTML = `<h1>Brainfood</h1><p class="muted">Couldn't load the question bank. If you're offline, open the app once while connected so it can save everything for offline use.</p>`; return; }
    const restored = await restoreFromBackupIfNeeded();
    // ask the browser not to clear this site's storage when space runs low
    try { navigator.storage?.persist?.(); } catch (e) {}
    if (S.session && !S.session.queue.some(id => BY_ID[id])) S.session = null;
    ensureDaily();
    if (restored) setTimeout(() => toast('Restored your progress from the backup copy.'), 300); // drops yesterday's unfinished daily set
    if (S.session && S.session.i < S.session.queue.length) view = 'quiz'; // reopen exactly where you left off
    render();
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
    // when the day rolls over with the app open, refresh home
    document.addEventListener('visibilitychange', () => { if (document.hidden) save(); else if (view === 'home') render(); });
    window.addEventListener('pagehide', () => { save(); clearTimeout(backupTimer); try { idbSet('state', JSON.stringify(S)); } catch (e) {} });
  }
  window.__brainfood = { get state() { return S; }, get bank() { return BANK; }, get req() { return REQ; }, review: id => go('review', { id }), play: ids => startSession('extended', [].concat(ids), { label: 'Test' }) }; // handy for debugging
  boot();
})();

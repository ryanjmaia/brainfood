/* Brainfood interactive question types.
   Each type has: initState (random starting layout), solvedState (for review screens),
   render (draws the question, answered or not) and a score from 0 to 1.
   Every type works by tapping; chips can also be dragged. */
(() => {
  'use strict';
  const TYPES = new Set(['match', 'order', 'sort', 'labelmap', 'multimap', 'estimate', 'blank', 'crossword', 'diagram', 'timeline']);
  const PASS = 0.8; // score needed to count as "correct" for spaced repetition

  const range = n => [...Array(n).keys()];
  function shuffle(a) { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
  function shuffledNotSorted(n) { if (n < 2) return range(n); let p; do { p = shuffle(range(n)); } while (p.every((v, i) => v === i)); return p; }
  function esc(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
  const norm = s => String(s).trim().toLowerCase();

  /* ---------- crossword geometry ---------- */
  function cwGrid(q) {
    const [R, C] = q.size;
    const cells = {}; // "r,c" -> { letter, entries: [idx] }
    q.entries.forEach((e, idx) => {
      for (let k = 0; k < e.answer.length; k++) {
        const r = e.r + (e.dir === 'down' ? k : 0), c = e.c + (e.dir === 'across' ? k : 0);
        const key = r + ',' + c;
        (cells[key] ||= { letter: e.answer[k].toUpperCase(), entries: [] }).entries.push(idx);
      }
    });
    const starts = [...new Set(q.entries.map(e => e.r + ',' + e.c))].sort((a, b) => { const [ar, ac] = a.split(',').map(Number), [br, bc] = b.split(',').map(Number); return ar - br || ac - bc; });
    const num = {}; starts.forEach((k, i) => { num[k] = i + 1; });
    return { R, C, cells, num };
  }
  function cwEntryCells(e) { return range(e.answer.length).map(k => (e.r + (e.dir === 'down' ? k : 0)) + ',' + (e.c + (e.dir === 'across' ? k : 0))); }

  /* ---------- state ---------- */
  function initState(q) {
    switch (q.type) {
      case 'match': return { right: shuffledNotSorted(q.pairs.length), pairs: {}, sel: null };
      case 'order': return { shown: shuffledNotSorted(q.items.length), seq: [] };
      case 'sort': return { pool: shuffle(range(q.items.length)), place: {}, sel: null };
      case 'labelmap': return { pool: shuffle(range(q.targets.length)), place: {}, sel: null };
      case 'multimap': return { picked: [] };
      case 'estimate': { const v = q.start ?? (q.scale === 'log' ? Math.round(Math.sqrt(q.min * q.max)) : Math.round((q.min + q.max) / 2 / (q.step || 1)) * (q.step || 1)); return { value: v }; }
      case 'blank': return { bank: shuffle(range(q.blanks.length + (q.extra || []).length)), fill: Array(q.blanks.length).fill(null) };
      case 'crossword': { const e = q.entries[0]; return { letters: {}, cell: e.r + ',' + e.c, dir: e.dir }; }
      case 'diagram': return { pool: shuffle(range(q.diagram.regions.length)), place: {}, sel: null };
      case 'timeline': return { pool: shuffledNotSorted(q.items.length), place: {}, sel: null };
    }
    return {};
  }
  function solvedState(q) {
    switch (q.type) {
      case 'match': return { right: range(q.pairs.length), pairs: Object.fromEntries(range(q.pairs.length).map(i => [i, i])) };
      case 'order': return { shown: range(q.items.length), seq: range(q.items.length) };
      case 'sort': return { pool: [], place: Object.fromEntries(q.items.map((it, i) => [i, it.group])) };
      case 'labelmap': return { pool: [], place: Object.fromEntries(q.targets.map((t, i) => [i, t.name])) };
      case 'multimap': return { picked: q.answer.slice() };
      case 'estimate': return { value: q.answer };
      case 'blank': return { bank: range(q.blanks.length + (q.extra || []).length), fill: range(q.blanks.length) };
      case 'crossword': { const g = cwGrid(q); return { letters: Object.fromEntries(Object.entries(g.cells).map(([k, v]) => [k, v.letter])), cell: null, dir: 'across' }; }
      case 'diagram': return { pool: [], place: Object.fromEntries(range(q.diagram.regions.length).map(i => [i, i])) };
      case 'timeline': return { pool: [], place: Object.fromEntries(range(q.items.length).map(i => [i, i])) };
    }
    return {};
  }

  /* ---------- scoring ---------- */
  function blankWord(q, bi) { const all = q.blanks.concat(q.extra || []); return all[bi]; }
  function score(q, st) {
    let right = 0, total = 0, text = '';
    switch (q.type) {
      case 'match': total = q.pairs.length; right = range(total).filter(i => st.pairs[i] === i).length; text = `${right} of ${total} matched`; break;
      case 'order': total = q.items.length; right = range(total).filter(k => st.seq[k] === k).length; text = `${right} of ${total} in the right place`; break;
      case 'sort': total = q.items.length; right = range(total).filter(i => st.place[i] === q.items[i].group).length; text = `${right} of ${total} sorted correctly`; break;
      case 'labelmap': total = q.targets.length; right = range(total).filter(i => st.place[i] === q.targets[i].name).length; text = `${right} of ${total} labeled correctly`; break;
      case 'multimap': {
        const ans = new Set(q.answer), hits = st.picked.filter(n => ans.has(n)).length, wrong = st.picked.length - hits;
        total = q.answer.length; right = hits;
        const s = Math.max(0, hits - wrong) / total;
        return { score: s, text: `${hits} of ${total} found${wrong ? `, ${wrong} wrong pick${wrong > 1 ? 's' : ''}` : ''}` };
      }
      case 'estimate': {
        const v = st.value, a = q.answer, tol = q.tolerance;
        const err = q.scale === 'log' ? Math.abs(Math.log10(v / a)) : Math.abs(v - a);
        const s = err <= tol ? 1 : err >= tol * 4 ? 0 : 1 - (err - tol) / (3 * tol);
        return { score: s, text: `You said ${fmtNum(q, v)}. The answer is ${fmtNum(q, a)}.` };
      }
      case 'blank': total = q.blanks.length; right = range(total).filter(k => st.fill[k] !== null && norm(blankWord(q, st.fill[k])) === norm(q.blanks[k])).length; text = `${right} of ${total} blanks right`; break;
      case 'crossword': {
        const g = cwGrid(q); const keys = Object.keys(g.cells); total = keys.length;
        right = keys.filter(k => (st.letters[k] || '') === g.cells[k].letter).length;
        text = `${right} of ${total} letters right`; break;
      }
      case 'diagram': total = q.diagram.regions.length; right = range(total).filter(i => st.place[i] === i).length; text = `${right} of ${total} labeled correctly`; break;
      case 'timeline': total = q.items.length; right = range(total).filter(i => st.place[i] === i).length; text = `${right} of ${total} on the right year`; break;
    }
    return { score: total ? right / total : 0, text };
  }

  function fmtNum(q, v) {
    if (q.format === 'year') return v < 0 ? `${-v} BCE` : String(Math.round(v));
    const d = q.decimals ?? 0;
    const n = Number(v).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
    return `${q.prefix || ''}${n}${q.unit ? (q.unit.startsWith('°') || q.unit === '%' ? '' : ' ') + q.unit : ''}`;
  }

  /* ---------- tap / drag engine for chips ---------- */
  function draggable(el, { onTap, onDrop }) {
    el.addEventListener('pointerdown', e => {
      if (e.button) return;
      const sx = e.clientX, sy = e.clientY; let ghost = null;
      const move = ev => {
        if (!ghost && Math.hypot(ev.clientX - sx, ev.clientY - sy) > 8) {
          ghost = el.cloneNode(true); ghost.classList.add('ghost'); document.body.appendChild(ghost); el.classList.add('dragging');
        }
        if (ghost) { ev.preventDefault(); ghost.style.left = ev.clientX + 'px'; ghost.style.top = ev.clientY + 'px'; }
      };
      const up = ev => {
        window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up);
        if (ghost) {
          ghost.remove(); el.classList.remove('dragging');
          const t = document.elementFromPoint(ev.clientX, ev.clientY); const z = t && t.closest('[data-drop]');
          onDrop(z ? z.getAttribute('data-drop') : null);
        } else onTap();
      };
      window.addEventListener('pointermove', move, { passive: false }); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
    });
  }

  /* ---------- render ---------- */
  // ctx: { area, reveal, onChange(st), onSubmit(result), loadWorld, toast }
  function render(q, st, ctx) {
    const R = { match: rMatch, order: rOrder, sort: rSort, labelmap: rLabelMap, multimap: rMultiMap, estimate: rEstimate, blank: rBlank, crossword: rCrossword, diagram: rDiagram, timeline: rTimeline }[q.type];
    const out = R(q, st, ctx);
    if (ctx.reveal && ctx.animate) Promise.resolve(out).then(() => animateReveal(q, st, ctx.area));
    return out;
  }

  /* ---------- reveal animations ---------- */
  const calm = () => window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  // Slide each item from where you put it to where it belongs.
  function slideHome(els, fromIndex) {
    const tops = els.map(e => e.offsetTop);
    els.forEach((el, k) => {
      const p = fromIndex(k);
      if (p === undefined || p === k || p < 0) { el.animate([{ transform: 'scale(.96)', opacity: .4 }, { transform: 'scale(1.03)', opacity: 1, offset: .6 }, { transform: 'none' }], { duration: 420, delay: 120 + k * 90, easing: 'ease-out', fill: 'backwards' }); return; }
      const dy = tops[p] - tops[k];
      el.animate([{ transform: `translateY(${dy}px)`, filter: 'grayscale(1)', zIndex: 2 }, { transform: 'none', filter: 'none', zIndex: 2 }], { duration: 750, delay: 350 + k * 120, easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'backwards' });
    });
  }
  function stagger(els, step = 110, start = 80) {
    els.forEach((el, k) => el.animate([{ transform: 'translateY(6px) scale(.97)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 340, delay: start + k * step, easing: 'ease-out', fill: 'backwards' }));
  }
  function animateReveal(q, st, area) {
    if (calm() || !area.animate) return;
    const $$ = sel => [...area.querySelectorAll(sel)];
    if (q.type === 'order') {
      const rows = $$('.olist > li');
      slideHome(rows, k => st.seq.indexOf(k));
    } else if (q.type === 'timeline') {
      const cards = $$('.tl-row .tl-card');
      slideHome(cards, k => st.place[k]);
    } else if (q.type === 'match') {
      stagger($$('.mrow'), 140);
    } else if (q.type === 'sort') {
      stagger($$('.bin .tok'), 70);
    } else if (q.type === 'blank') {
      stagger($$('.slotw'), 220, 120);
    } else if (q.type === 'estimate') {
      const ans = area.querySelector('.est-mark.ans'), you = area.querySelector('.est-mark.you');
      if (ans && you) ans.animate([{ left: you.style.left, opacity: .3 }, { left: ans.style.left, opacity: 1 }], { duration: 900, delay: 200, easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'backwards' });
    } else if (q.type === 'diagram' || q.type === 'crossword') {
      stagger($$('.ia-details li, .cw-cell, td'), 25);
    }
  }
  const hint = t => `<p class="hint ia-hint">${esc(t)}</p>`;
  const checkBtn = (enabled, label = 'Check answer') => `<div class="ia-actions"><button class="btn primary" data-act="check" ${enabled ? '' : 'disabled'}>${label}</button><button class="btn ghost" data-act="reset">Start over</button></div>`;
  function bindCommon(q, st, ctx, canCheck) {
    const a = ctx.area;
    a.querySelector('[data-act=check]')?.addEventListener('click', () => { if (canCheck()) ctx.onSubmit(score(q, st)); });
    a.querySelector('[data-act=reset]')?.addEventListener('click', () => { const fresh = initState(q); Object.keys(st).forEach(k => delete st[k]); Object.assign(st, fresh); ctx.onChange(st); render(q, st, ctx); });
  }
  const changed = (q, st, ctx) => { ctx.onChange(st); render(q, st, ctx); };

  // Matching: tap a left item, then its partner on the right.
  function rMatch(q, st, ctx) {
    const n = q.pairs.length;
    if (ctx.reveal) {
      ctx.area.innerHTML = `<div class="ia-result">${range(n).map(i => {
        const got = st.pairs[i], ok = got === i;
        return `<div class="mrow ${ok ? 'ok' : 'bad'}"><b>${esc(q.pairs[i][0])}</b><span class="arrow">→</span><span>${esc(q.pairs[i][1])}${ok ? ' <i class="tick">✓</i>' : `<small>You chose: ${got === undefined ? 'nothing' : esc(q.pairs[got][1])}</small>`}</span>${q.pairAbout?.[i] ? `<small class="about">${esc(q.pairAbout[i])}</small>` : ''}</div>`;
      }).join('')}</div>`;
      return;
    }
    const pairOfRight = {}; Object.entries(st.pairs).forEach(([l, r]) => { pairOfRight[r] = +l; });
    ctx.area.innerHTML = hint('Tap an item on the left, then its match on the right') +
      `<div class="match">
        <div class="mcol">${q.leftLabel ? `<div class="mhead">${esc(q.leftLabel)}</div>` : ''}${range(n).map(i => `<button class="mi ${st.sel === i ? 'sel' : ''} ${st.pairs[i] !== undefined ? 'c' + i : ''}" data-l="${i}">${esc(q.pairs[i][0])}</button>`).join('')}</div>
        <div class="mcol">${q.rightLabel ? `<div class="mhead">${esc(q.rightLabel)}</div>` : ''}${st.right.map(r => `<button class="mi ${pairOfRight[r] !== undefined ? 'c' + pairOfRight[r] : ''}" data-r="${r}">${esc(q.pairs[r][1])}</button>`).join('')}</div>
      </div>${checkBtn(Object.keys(st.pairs).length === n)}`;
    ctx.area.querySelectorAll('[data-l]').forEach(b => b.addEventListener('click', () => { st.sel = +b.dataset.l; changed(q, st, ctx); }));
    ctx.area.querySelectorAll('[data-r]').forEach(b => b.addEventListener('click', () => {
      const r = +b.dataset.r;
      if (st.sel === null || st.sel === undefined) { if (pairOfRight[r] !== undefined) { delete st.pairs[pairOfRight[r]]; changed(q, st, ctx); } else ctx.toast('Tap an item on the left first.'); return; }
      if (pairOfRight[r] !== undefined) delete st.pairs[pairOfRight[r]];
      st.pairs[st.sel] = r;
      const next = range(n).find(i => st.pairs[i] === undefined);
      st.sel = next === undefined ? null : next;
      changed(q, st, ctx);
    }));
    bindCommon(q, st, ctx, () => Object.keys(st.pairs).length === n);
  }

  // Put in order: tap items in order.
  function rOrder(q, st, ctx) {
    const n = q.items.length;
    if (ctx.reveal) {
      ctx.area.innerHTML = `<p class="hint ia-hint">${esc(q.orderLabel?.first || 'First')} at the top</p><ol class="ia-result olist">${range(n).map(k => {
        const ok = st.seq[k] === k;
        return `<li class="${ok ? 'ok' : 'bad'}"><span class="onum">${k + 1}</span><span><b>${esc(q.items[k].text)}</b>${q.items[k].detail ? `<small class="detail">${esc(q.items[k].detail)}</small>` : ''}${q.items[k].about ? `<small class="about">${esc(q.items[k].about)}</small>` : ''}${ok ? '' : `<small>You put: ${st.seq[k] === undefined ? 'nothing' : esc(q.items[st.seq[k]].text)}</small>`}</span>${ok ? '<i class="tick">✓</i>' : ''}</li>`;
      }).join('')}</ol>`;
      return;
    }
    const left = st.shown.filter(i => !st.seq.includes(i));
    ctx.area.innerHTML = hint(`Tap them in order, ${(q.orderLabel?.first || 'first').toLowerCase()} first. Tap a placed item to take it back.`) +
      `<ol class="slots">${range(n).map(k => st.seq[k] !== undefined
        ? `<li><button class="slot filled" data-k="${k}"><span class="onum">${k + 1}</span>${esc(q.items[st.seq[k]].text)}</button></li>`
        : `<li><div class="slot"><span class="onum">${k + 1}</span><span class="muted">${k === 0 ? esc(q.orderLabel?.first || 'First') : k === n - 1 ? esc(q.orderLabel?.last || 'Last') : ''}</span></div></li>`).join('')}</ol>
      <div class="pool">${left.map(i => `<button class="tok" data-i="${i}">${esc(q.items[i].text)}</button>`).join('')}</div>${checkBtn(st.seq.length === n)}`;
    ctx.area.querySelectorAll('[data-i]').forEach(b => b.addEventListener('click', () => { st.seq.push(+b.dataset.i); changed(q, st, ctx); }));
    ctx.area.querySelectorAll('[data-k]').forEach(b => b.addEventListener('click', () => { st.seq.splice(+b.dataset.k, 1); changed(q, st, ctx); }));
    bindCommon(q, st, ctx, () => st.seq.length === n);
  }

  // Generic "place chips into zones" used by sort, blank and diagram.
  function bindPlace(q, st, ctx, { place, unplace }) {
    ctx.area.querySelectorAll('[data-chip]').forEach(ch => draggable(ch, {
      onTap: () => { const i = +ch.dataset.chip; st.sel = st.sel === i ? null : i; changed(q, st, ctx); },
      onDrop: zone => { if (zone === null) return; place(+ch.dataset.chip, zone); st.sel = null; changed(q, st, ctx); }
    }));
    ctx.area.querySelectorAll('[data-drop]').forEach(z => z.addEventListener('click', ev => {
      if (ev.target.closest('[data-chip]')) return;
      const zone = z.getAttribute('data-drop');
      if (st.sel !== null && st.sel !== undefined) { place(st.sel, zone); st.sel = null; changed(q, st, ctx); }
      else if (unplace && unplace(zone)) changed(q, st, ctx);
    }));
  }

  // Sort into groups.
  function rSort(q, st, ctx) {
    const n = q.items.length;
    const inBin = g => range(n).filter(i => st.place[i] === g);
    if (ctx.reveal) {
      ctx.area.innerHTML = `<div class="bins">${q.groups.map((g, gi) => `<div class="bin"><div class="binhead">${esc(g)}</div><div class="binbody">${range(n).filter(i => q.items[i].group === gi).map(i => {
        const ok = st.place[i] === gi;
        return `<span class="tok ${ok ? 'ok' : 'missed'}">${esc(q.items[i].text)}${ok ? ' ✓' : ''}</span>`;
      }).join('')}</div></div>`).join('')}</div>
      ${range(n).some(i => st.place[i] !== q.items[i].group) ? `<p class="small muted">Dashed items are ones you put somewhere else.</p>` : ''}`;
      return;
    }
    const pool = st.pool.filter(i => st.place[i] === undefined);
    ctx.area.innerHTML = hint('Tap an item, then tap its group. You can also drag.') +
      `<div class="pool">${pool.map(i => `<button class="tok ${st.sel === i ? 'sel' : ''}" data-chip="${i}">${esc(q.items[i].text)}</button>`).join('') || '<span class="muted small">All placed.</span>'}</div>
      <div class="bins">${q.groups.map((g, gi) => `<div class="bin" data-drop="${gi}"><div class="binhead">${esc(g)}</div><div class="binbody">${inBin(gi).map(i => `<button class="tok placed ${st.sel === i ? 'sel' : ''}" data-chip="${i}">${esc(q.items[i].text)}</button>`).join('')}</div></div>`).join('')}</div>
      ${checkBtn(pool.length === 0)}`;
    bindPlace(q, st, ctx, { place: (i, zone) => { st.place[i] = +zone; } });
    bindCommon(q, st, ctx, () => range(n).every(i => st.place[i] !== undefined));
  }

  // Fill in the blank from a word bank.
  function rBlank(q, st, ctx) {
    const words = q.blanks.concat(q.extra || []);
    const parts = q.text.split('___');
    if (ctx.reveal) {
      ctx.area.innerHTML = `<p class="sentence">${parts.map((p, k) => esc(p) + (k < q.blanks.length ? (() => {
        const got = st.fill[k] === null ? '' : words[st.fill[k]], ok = norm(got) === norm(q.blanks[k]);
        return `<span class="slotw ${ok ? 'ok' : 'bad'}">${esc(q.blanks[k])}${ok ? '' : `<small>you: ${esc(got || 'blank')}</small>`}</span>`;
      })() : '')).join('')}</p>`;
      return;
    }
    const used = new Set(st.fill.filter(x => x !== null));
    ctx.area.innerHTML = hint('Tap a word to fill the next blank. Tap a filled blank to clear it.') +
      `<p class="sentence">${parts.map((p, k) => esc(p) + (k < q.blanks.length ? `<span class="slotw ${st.fill[k] === null ? 'empty' : 'filled'}" data-drop="${k}">${st.fill[k] === null ? '&nbsp;' : esc(words[st.fill[k]])}</span>` : '')).join('')}</p>
      <div class="pool">${st.bank.filter(i => !used.has(i)).map(i => `<button class="tok" data-chip="${i}">${esc(words[i])}</button>`).join('')}</div>
      ${checkBtn(st.fill.every(x => x !== null))}`;
    ctx.area.querySelectorAll('[data-chip]').forEach(ch => draggable(ch, {
      onTap: () => { const k = st.fill.indexOf(null); if (k >= 0) { st.fill[k] = +ch.dataset.chip; changed(q, st, ctx); } },
      onDrop: zone => { if (zone === null) return; st.fill[+zone] = +ch.dataset.chip; changed(q, st, ctx); }
    }));
    ctx.area.querySelectorAll('.slotw.filled').forEach(s => s.addEventListener('click', () => { st.fill[+s.dataset.drop] = null; changed(q, st, ctx); }));
    bindCommon(q, st, ctx, () => st.fill.every(x => x !== null));
  }

  // Estimate with a slider.
  function rEstimate(q, st, ctx) {
    const log = q.scale === 'log';
    const toPos = v => log ? Math.round(1000 * (Math.log10(v) - Math.log10(q.min)) / (Math.log10(q.max) - Math.log10(q.min))) : v;
    const fromPos = p => {
      if (!log) return +p;
      const v = Math.pow(10, Math.log10(q.min) + (p / 1000) * (Math.log10(q.max) - Math.log10(q.min)));
      const mag = Math.pow(10, Math.max(0, Math.floor(Math.log10(v)) - 1));
      return Math.round(v / mag) * mag;
    };
    if (ctx.reveal) {
      const pct = v => Math.max(0, Math.min(100, log ? toPos(v) / 10 : (v - q.min) / (q.max - q.min) * 100));
      ctx.area.innerHTML = `<div class="est-reveal">
        <div class="est-track"><span class="est-mark you" style="left:${pct(st.value)}%"><em>You</em></span><span class="est-mark ans" style="left:${pct(q.answer)}%"><em>Answer</em></span></div>
        <div class="est-ends"><span>${esc(fmtNum(q, q.min))}</span><span>${esc(fmtNum(q, q.max))}</span></div>
        <p class="est-line">You said <b>${esc(fmtNum(q, st.value))}</b>. The answer is <b>${esc(fmtNum(q, q.answer))}</b>.</p></div>`;
      return;
    }
    const step = q.step || 1;
    ctx.area.innerHTML = hint(log ? 'Slide to your best guess. The scale stretches: each section is ten times bigger.' : 'Slide to your best guess, then fine-tune with − and +.') +
      `<div class="est">
        <div class="est-val">${esc(fmtNum(q, st.value))}</div>
        <input type="range" min="${log ? 0 : q.min}" max="${log ? 1000 : q.max}" step="${log ? 1 : step}" value="${toPos(st.value)}" aria-label="Your estimate">
        <div class="est-ends"><span>${esc(fmtNum(q, q.min))}</span><span>${esc(fmtNum(q, q.max))}</span></div>
        ${log ? '' : `<div class="est-fine"><button class="btn" data-d="-1">− ${esc(String(step))}</button><button class="btn" data-d="1">+ ${esc(String(step))}</button></div>`}
      </div>${`<div class="ia-actions"><button class="btn primary" data-act="check">Lock in my guess</button></div>`}`;
    const input = ctx.area.querySelector('input'), out = ctx.area.querySelector('.est-val');
    input.addEventListener('input', () => { st.value = fromPos(input.value); out.textContent = fmtNum(q, st.value); });
    input.addEventListener('change', () => ctx.onChange(st));
    ctx.area.querySelectorAll('[data-d]').forEach(b => b.addEventListener('click', () => {
      st.value = Math.min(q.max, Math.max(q.min, +(st.value + (+b.dataset.d) * step).toFixed(6))); input.value = toPos(st.value); out.textContent = fmtNum(q, st.value); ctx.onChange(st);
    }));
    ctx.area.querySelector('[data-act=check]').addEventListener('click', () => ctx.onSubmit(score(q, st)));
  }

  /* ---------- maps (label the map, multi-tap) ---------- */
  async function drawMap(q, ctx, paint) {
    const world = await ctx.loadWorld();
    const W = 600, H = Math.round(600 * (q.map.aspect || 0.8));
    const [[w, s], [e, n]] = q.map.bounds;
    const proj = d3.geoMercator().fitExtent([[0, 0], [W, H]], { type: 'Feature', geometry: { type: 'MultiPoint', coordinates: [[w, s], [e, n], [w, n], [e, s]] } }).clipExtent([[0, 0], [W, H]]);
    const path = d3.geoPath(proj);
    const merge = q.map.merge || {};
    const nameOf = f => merge[f.properties.name] || f.properties.name;
    const feats = world.filter(f => { const b = path.bounds(f); return isFinite(b[0][0]) && b[1][0] > 0 && b[0][0] < W && b[1][1] > 0 && b[0][1] < H && path.area(f) > 0.5; });
    return paint({ W, H, proj, path, feats, nameOf });
  }
  function labelAt(q, name, path, proj, feats, nameOf) {
    const at = q.map.labelAt?.[name];
    if (at) return proj(at);
    // biggest piece of the country that's on screen
    const f = feats.filter(x => nameOf(x) === name).sort((a, b) => path.area(b) - path.area(a))[0];
    if (!f) return null;
    if (f.geometry.type === 'MultiPolygon') {
      const parts = f.geometry.coordinates.map(c => ({ type: 'Polygon', coordinates: c })).sort((a, b) => path.area(b) - path.area(a));
      return path.centroid(parts[0]);
    }
    return path.centroid(f);
  }
  const svgText = (x, y, t, cls = '') => `<text class="lbl ${cls}" x="${x}" y="${y}">${esc(t)}</text>`;

  function rLabelMap(q, st, ctx) {
    const targets = q.targets, tnames = new Set(targets.map(t => t.name));
    const disp = name => (targets.find(t => t.name === name)?.label) || name;
    const placedOn = {}; Object.entries(st.place).forEach(([i, nm]) => { placedOn[nm] = +i; });
    const pool = st.pool.filter(i => st.place[i] === undefined);
    ctx.area.innerHTML = (ctx.reveal ? '' : hint('Tap a name, then tap its country (marked with a dot). You can also drag.')) +
      `${ctx.reveal ? '' : `<div class="pool">${pool.map(i => `<button class="tok ${st.sel === i ? 'sel' : ''}" data-chip="${i}">${esc(targets[i].label || targets[i].name)}</button>`).join('') || '<span class="muted small">All placed. Tap a country to take its label back.</span>'}</div>`}
      <div class="mapwrap ia-map"><p class="loading">Loading map…</p></div>${ctx.reveal ? '' : checkBtn(pool.length === 0)}`;
    drawMap(q, ctx, ({ W, H, proj, path, feats, nameOf }) => {
      let svg = feats.map(f => {
        const nm = nameOf(f), isT = tnames.has(nm);
        let cls = 'land' + (isT ? ' target' : '');
        if (ctx.reveal && isT) { const i = placedOn[nm]; cls += i !== undefined && targets[i].name === nm ? ' right' : ' wrong'; }
        return `<path class="${cls}" ${isT && !ctx.reveal ? `data-drop="${esc(nm)}"` : ''} d="${path(f)}"/>`;
      }).join('');
      for (const t of targets) {
        const c = labelAt(q, t.name, path, proj, feats, nameOf); if (!c) continue;
        const i = placedOn[t.name];
        if (ctx.reveal) {
          const ok = i !== undefined && targets[i].name === t.name;
          svg += svgText(c[0], c[1], disp(t.name), 'key');
          if (!ok) svg += svgText(c[0], c[1] + 15, `you: ${i === undefined ? '—' : (targets[i].label || targets[i].name)}`, 'youlbl');
        } else if (i !== undefined) svg += `<g class="placed-lbl" pointer-events="none">${svgText(c[0], c[1], targets[i].label || targets[i].name, 'key')}</g>`;
        else svg += `<circle class="tdot" cx="${c[0]}" cy="${c[1]}" r="6" pointer-events="none"/>`;
      }
      const box = ctx.area.querySelector('.ia-map'); if (!box) return;
      box.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Map to label">${svg}</svg>`;
      if (ctx.reveal) return;
      bindPlace(q, st, ctx, {
        place: (i, nm) => { if ((st.lock || []).includes(nm)) return ctx.toast('That one was filled in by a hint.'); Object.keys(st.place).forEach(k => { if (st.place[k] === nm) delete st.place[k]; }); st.place[i] = nm; },
        unplace: nm => { if ((st.lock || []).includes(nm)) return false; const i = placedOn[nm]; if (i === undefined) return false; delete st.place[i]; return true; }
      });
      box.querySelectorAll('path.land:not(.target)').forEach(p => p.addEventListener('click', () => { if (st.sel !== null && st.sel !== undefined) ctx.toast('Drop it on one of the marked countries.'); }));
    });
    bindCommon(q, st, ctx, () => targets.every((_, i) => st.place[i] !== undefined));
  }

  function rMultiMap(q, st, ctx) {
    const ans = new Set(q.answer);
    ctx.area.innerHTML = (ctx.reveal ? '' : hint(`Tap every country that fits. Tap again to unselect. ${st.picked.length} selected.`)) +
      `<div class="mapwrap ia-map"><p class="loading">Loading map…</p></div>${ctx.reveal ? `<div class="legend"><span><i class="sw g-good"></i>Found</span><span><i class="sw g-missed"></i>Missed</span><span><i class="sw g-bad"></i>Wrong pick</span></div>` : checkBtn(st.picked.length > 0)}`;
    drawMap(q, ctx, ({ W, H, proj, path, feats, nameOf }) => {
      const picked = new Set(st.picked);
      let svg = feats.map(f => {
        const nm = nameOf(f);
        let cls = 'land';
        if (ctx.reveal) { if (ans.has(nm) && picked.has(nm)) cls += ' right'; else if (ans.has(nm)) cls += ' missed'; else if (picked.has(nm)) cls += ' wrong'; }
        else if (picked.has(nm)) cls += ' sel';
        return `<path class="${cls}" data-name="${esc(nm)}" d="${path(f)}"/>`;
      }).join('');
      if (ctx.reveal) {
        const show = new Set([...q.answer, ...st.picked]);
        for (const nm of show) { const c = labelAt(q, nm, path, proj, feats, nameOf); if (c && c[0] > 20 && c[0] < W - 20 && c[1] > 8 && c[1] < H - 8) svg += svgText(c[0], c[1], nm, 'key'); }
      }
      if (q.map.lines && ctx.reveal) for (const ln of q.map.lines) svg += `<path class="vline river" d="${path({ type: 'LineString', coordinates: ln.coords })}"/>`;
      // tiny countries (like Bahrain) get a bigger round tap target so they can be hit with a finger
      for (const f of feats) {
        const bb = path.bounds(f), w = bb[1][0] - bb[0][0], h = bb[1][1] - bb[0][1];
        if (w > 22 || h > 22) continue;
        const nm = nameOf(f), c = path.centroid(f);
        if (!isFinite(c[0])) continue;
        let cls = 'hit';
        if (ctx.reveal) { if (ans.has(nm) && picked.has(nm)) cls += ' right'; else if (ans.has(nm)) cls += ' missed'; else if (picked.has(nm)) cls += ' wrong'; }
        else if (picked.has(nm)) cls += ' sel';
        svg += `<circle class="${cls}" data-name="${esc(nm)}" cx="${c[0]}" cy="${c[1]}" r="16"/>`;
      }
      const box = ctx.area.querySelector('.ia-map'); if (!box) return;
      box.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Map">${svg}</svg>`;
      if (ctx.reveal) return;
      box.querySelector('svg').addEventListener('click', ev => {
        const p = ev.target.closest('[data-name]'); if (!p) return;
        const nm = p.getAttribute('data-name');
        if ((st.lock || []).includes(nm)) return ctx.toast('That one was filled in by a hint.');
        st.picked = st.picked.includes(nm) ? st.picked.filter(x => x !== nm) : st.picked.concat(nm);
        changed(q, st, ctx);
      });
    });
    bindCommon(q, st, ctx, () => st.picked.length > 0);
  }

  /* ---------- label the diagram ---------- */
  function rDiagram(q, st, ctx) {
    const D = q.diagram, regs = D.regions, n = regs.length;
    const placedOn = {}; Object.entries(st.place).forEach(([i, z]) => { placedOn[z] = +i; });
    const W = 600;
    let svg = '', H;
    const lab = z => {
      const i = placedOn[z];
      if (ctx.reveal) return { text: regs[z].label, cls: i === z ? 'right' : 'wrong', sub: i === z ? '' : `you: ${i === undefined ? '—' : regs[i].label}` };
      return i === undefined ? { text: '?', cls: 'empty' } : { text: regs[i].label, cls: 'filled' };
    };
    if (D.shape === 'rings') {
      H = 440; const cx = W / 2, cy = H / 2, R = 210;
      const radii = range(n).map(k => R * (1 - k / n));
      svg += radii.map((r, k) => `<circle class="ring r${k} ${lab(k).cls}" data-drop="${k}" cx="${cx}" cy="${cy}" r="${r}"/>`).join('');
      svg += range(n).map(k => {
        const rOut = radii[k], rIn = k === n - 1 ? 0 : radii[k + 1], y = k === n - 1 ? cy : cy - (rOut + rIn) / 2;
        const L = lab(k);
        return `<text class="dlbl ${L.cls}" x="${cx}" y="${y}" pointer-events="none">${esc(L.text)}</text>${L.sub ? `<text class="dsub" x="${cx}" y="${y + 16}" pointer-events="none">${esc(L.sub)}</text>` : ''}`;
      }).join('');
    } else {
      const bh = 84; H = bh * n + (D.topLabel ? 34 : 0) + (D.bottomLabel ? 34 : 0);
      let y0 = D.topLabel ? 34 : 0;
      if (D.topLabel) svg += `<text class="dcap" x="${W / 2}" y="24">${esc(D.topLabel)}</text>`;
      svg += range(n).map(k => {
        const y = y0 + k * bh, L = lab(k);
        return `<rect class="band b${k} ${L.cls}" data-drop="${k}" x="0" y="${y}" width="${W}" height="${bh}"/>
          <text class="dlbl ${L.cls}" x="${W / 2}" y="${y + bh / 2 + (L.sub ? -6 : 0)}" pointer-events="none">${esc(L.text)}</text>${L.sub ? `<text class="dsub" x="${W / 2}" y="${y + bh / 2 + 14}" pointer-events="none">${esc(L.sub)}</text>` : ''}`;
      }).join('');
      if (D.bottomLabel) svg += `<text class="dcap" x="${W / 2}" y="${y0 + n * bh + 25}">${esc(D.bottomLabel)}</text>`;
    }
    const pool = st.pool.filter(i => st.place[i] === undefined);
    ctx.area.innerHTML = (ctx.reveal ? '' : hint('Tap a label, then tap its part of the diagram. You can also drag.')) +
      (ctx.reveal ? '' : `<div class="pool">${pool.map(i => `<button class="tok ${st.sel === i ? 'sel' : ''}" data-chip="${i}">${esc(regs[i].label)}</button>`).join('') || '<span class="muted small">All placed. Tap a part to take its label back.</span>'}</div>`) +
      `<div class="diagram ${D.shape} ${esc(D.theme || "")}"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Diagram">${svg}</svg></div>` +
      (ctx.reveal ? `<ul class="ia-details">${regs.map(r => `<li><b>${esc(r.label)}</b>${r.detail ? `: ${esc(r.detail)}` : ''}</li>`).join('')}</ul>` : checkBtn(pool.length === 0));
    if (ctx.reveal) return;
    bindPlace(q, st, ctx, {
      place: (i, z) => { z = +z; Object.keys(st.place).forEach(k => { if (st.place[k] === z) delete st.place[k]; }); st.place[i] = z; },
      unplace: z => { const i = placedOn[+z]; if (i === undefined) return false; delete st.place[i]; return true; }
    });
    bindCommon(q, st, ctx, () => range(n).every(i => st.place[i] !== undefined));
  }

  /* ---------- place events on a timeline ---------- */
  const yearText = y => y < 0 ? `${-y} BCE` : String(y);
  function gapText(a, b) {
    const d = Math.round(b - a);
    if (d <= 0) return '';
    if (d === 1) return '1 year later';
    if (d >= 1000) { const c = Math.round(d / 100) / 10; return `about ${c} thousand years later`; }
    return `${d} years later`;
  }
  function rTimeline(q, st, ctx) {
    const its = q.items, n = its.length;
    const placedOn = {}; Object.entries(st.place).forEach(([i, z]) => { placedOn[z] = +i; });
    const when = k => its[k].when || yearText(its[k].year);
    const rows = range(n).map(k => {
      const gap = k ? `<li class="tl-gap"><span>${esc(gapText(its[k - 1].year, its[k].year))}</span></li>` : '';
      const i = placedOn[k];
      let body;
      if (ctx.reveal) {
        const ok = i === k;
        body = `<div class="tl-card ${ok ? 'ok' : 'bad'}"><b>${esc(its[k].text)}</b>${ok ? ' <i class="tick">✓</i>' : ''}${its[k].about ? `<small class="about">${esc(its[k].about)}</small>` : ''}${ok ? '' : `<small class="you">You put: ${i === undefined ? 'nothing' : esc(its[i].text)}</small>`}</div>`;
      } else {
        body = i === undefined
          ? `<button class="tl-card slot" data-drop="${k}"><span class="muted">${st.sel !== null && st.sel !== undefined ? 'Tap to place here' : '?'}</span></button>`
          : `<button class="tl-card slot filled" data-drop="${k}">${esc(its[i].text)}</button>`;
      }
      return `${gap}<li class="tl-row"><span class="tl-year">${esc(when(k))}</span><span class="tl-dot"></span>${body}</li>`;
    }).join('');
    if (ctx.reveal) { ctx.area.innerHTML = `<ol class="tl-q">${rows}</ol>`; return; }
    const pool = st.pool.filter(i => st.place[i] === undefined);
    ctx.area.innerHTML = hint('Tap an event, then tap its year. You can also drag. Tap a placed event to take it back.') +
      `<div class="pool">${pool.map(i => `<button class="tok ${st.sel === i ? 'sel' : ''}" data-chip="${i}">${esc(its[i].text)}</button>`).join('') || '<span class="muted small">All placed.</span>'}</div>
      <ol class="tl-q">${rows}</ol>${checkBtn(pool.length === 0)}`;
    bindPlace(q, st, ctx, {
      place: (i, z) => { z = +z; Object.keys(st.place).forEach(k => { if (st.place[k] === z) delete st.place[k]; }); st.place[i] = z; },
      unplace: z => { const i = placedOn[+z]; if (i === undefined) return false; delete st.place[i]; return true; }
    });
    bindCommon(q, st, ctx, () => range(n).every(i => st.place[i] !== undefined));
  }

  /* ---------- mini crossword ---------- */
  function rCrossword(q, st, ctx) {
    const g = cwGrid(q);
    const entryAt = (key, dir) => q.entries.findIndex((e, idx) => e.dir === dir && g.cells[key]?.entries.includes(idx));
    let cur = st.cell && g.cells[st.cell] ? entryAt(st.cell, st.dir) : -1;
    if (cur < 0 && st.cell && g.cells[st.cell]) { st.dir = st.dir === 'across' ? 'down' : 'across'; cur = entryAt(st.cell, st.dir); }
    const curCells = new Set(cur >= 0 ? cwEntryCells(q.entries[cur]) : []);
    const clue = cur >= 0 ? q.entries[cur] : null;
    const cellW = Math.min(44, Math.floor(340 / g.C));
    let grid = '';
    for (let r = 0; r < g.R; r++) for (let c = 0; c < g.C; c++) {
      const key = r + ',' + c, cell = g.cells[key];
      if (!cell) { grid += `<div class="cw-b"></div>`; continue; }
      const val = st.letters[key] || '';
      let cls = 'cw-c';
      if (ctx.reveal) cls += val === cell.letter ? ' ok' : ' bad';
      else { if (key === st.cell) cls += ' cur'; else if (curCells.has(key)) cls += ' word'; }
      grid += `<button class="${cls}" data-cell="${key}" ${ctx.reveal ? 'disabled' : ''}>${g.num[key] ? `<i>${g.num[key]}</i>` : ''}<span>${esc(ctx.reveal ? cell.letter : val)}</span></button>`;
    }
    const clues = dir => q.entries.map((e, idx) => ({ e, idx })).filter(x => x.e.dir === dir)
      .sort((a, b) => g.num[a.e.r + ',' + a.e.c] - g.num[b.e.r + ',' + b.e.c]).map(({ e, idx }) => `<li class="${idx === cur ? 'on' : ''}" data-entry="${idx}"><b>${g.num[e.r + ',' + e.c]}</b> ${esc(e.clue)}</li>`).join('');
    const keys = ['QWERTYUIOP', 'ASDFGHJKL', 'ZXCVBNM'];
    ctx.area.innerHTML = `${ctx.reveal ? '' : `<div class="cw-clue">${clue ? `<b>${g.num[clue.r + ',' + clue.c]} ${clue.dir === 'across' ? 'Across' : 'Down'}</b> ${esc(clue.clue)}` : 'Tap a square to start'}</div>`}
      <div class="cw-grid" style="grid-template-columns:repeat(${g.C}, ${cellW}px)">${grid}</div>
      ${ctx.reveal ? '' : `<div class="cw-kb">${keys.map((row, ri) => `<div>${row.split('').map(k => `<button data-key="${k}">${k}</button>`).join('')}${ri === 2 ? '<button data-key="BS" class="wide">⌫</button>' : ''}</div>`).join('')}</div>`}
      <div class="cw-clues"><div><h4>Across</h4><ol>${clues('across')}</ol></div><div><h4>Down</h4><ol>${clues('down')}</ol></div></div>
      ${ctx.reveal ? '' : checkBtn(true, 'Check puzzle')}`;
    if (ctx.reveal) return;
    const move = (delta) => {
      if (cur < 0) return;
      const cells = cwEntryCells(q.entries[cur]); const i = cells.indexOf(st.cell);
      const j = i + delta; if (j >= 0 && j < cells.length) st.cell = cells[j];
    };
    const type = k => {
      if (!st.cell) return;
      if (k === 'BS') {
        if (st.letters[st.cell]) delete st.letters[st.cell];
        else { move(-1); delete st.letters[st.cell]; }
      } else { st.letters[st.cell] = k; move(1); }
      changed(q, st, ctx);
    };
    ctx.area.querySelectorAll('[data-cell]').forEach(b => b.addEventListener('click', () => {
      const key = b.dataset.cell;
      if (key === st.cell) { const other = st.dir === 'across' ? 'down' : 'across'; if (entryAt(key, other) >= 0) st.dir = other; }
      else { st.cell = key; if (entryAt(key, st.dir) < 0) st.dir = st.dir === 'across' ? 'down' : 'across'; }
      changed(q, st, ctx);
    }));
    ctx.area.querySelectorAll('[data-key]').forEach(b => b.addEventListener('click', () => type(b.dataset.key)));
    ctx.area.querySelectorAll('[data-entry]').forEach(li => li.addEventListener('click', () => { const e = q.entries[+li.dataset.entry]; st.cell = e.r + ',' + e.c; st.dir = e.dir; changed(q, st, ctx); }));
    // physical keyboard (laptop)
    if (ctx.area._cwKey) document.removeEventListener('keydown', ctx.area._cwKey);
    ctx.area._cwKey = ev => {
      if (!document.body.contains(ctx.area) || !ctx.area.querySelector('.cw-kb')) return document.removeEventListener('keydown', ctx.area._cwKey);
      if (/^[a-z]$/i.test(ev.key)) { type(ev.key.toUpperCase()); ev.preventDefault(); }
      else if (ev.key === 'Backspace') { type('BS'); ev.preventDefault(); }
    };
    document.addEventListener('keydown', ctx.area._cwKey);
    bindCommon(q, st, ctx, () => true);
  }

  window.Interactive = { TYPES, PASS, initState, solvedState, render, score, cwGrid };
})();

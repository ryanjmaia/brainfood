// Checks every question file for structural problems before it goes live.
// Run: node scripts/validate.mjs
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const idx = JSON.parse(readFileSync(join(root, 'questions/index.json'), 'utf8'));
const world = JSON.parse(readFileSync(join(root, 'data/countries-50m.json'), 'utf8'));
const countryNames = new Set(world.objects.countries.geometries.map(g => g.properties.name));
const SUBJECTS = ['history', 'science', 'vocabulary', 'idioms', 'geography', 'literature', 'religion', 'politics', 'current'];

const errors = [];
const warn = [];
const ids = new Set();
let total = 0;
const counts = {};

for (const file of idx.files) {
  const data = JSON.parse(readFileSync(join(root, 'questions', file), 'utf8'));
  for (const q of data.questions) {
    total++;
    const where = `${file} ${q.id || '(no id)'}`;
    const err = m => errors.push(`${where}: ${m}`);
    counts[q.subject] = (counts[q.subject] || 0) + 1;
    if (!q.id) err('missing id');
    if (ids.has(q.id)) err('duplicate id');
    ids.add(q.id);
    if (!SUBJECTS.includes(q.subject)) err(`unknown subject ${q.subject}`);
    if (q.subject !== data.subject) err(`subject ${q.subject} doesn't match file subject ${data.subject}`);
    if (!q.intro) err('missing intro statement');
    if (!q.prompt) err('missing prompt');
    if (!q.source?.url?.startsWith('https://')) err('source url missing or not https');
    if (q.expires && !/^\d{4}-\d{2}-\d{2}$/.test(q.expires)) err('expires must be YYYY-MM-DD');
    if (q.subject === 'current' && !q.expires) err('current-events questions need an expires date');
    if (/\b(NOT|EXCEPT)\b/.test(q.prompt)) err('no "NOT"/"EXCEPT" questions; use select-all instead');

    if (q.type === 'single' || q.type === 'multi') {
      if (!Array.isArray(q.options) || q.options.length !== 4) err('needs exactly 4 options');
      if (new Set(q.options).size !== q.options?.length) err('duplicate options');
      if (q.type === 'single' && !(Number.isInteger(q.answer) && q.answer >= 0 && q.answer < 4)) err('single answer must be an index 0-3');
      else if (q.type === 'single') {
        // The right answer shouldn't stand out by length: at least one wrong option of similar length, and no big outlier.
        const c = q.options[q.answer].length, w = q.options.filter((_, i) => i !== q.answer).map(o => o.length);
        const near = w.some(x => Math.abs(x - c) <= Math.max(6, 0.25 * c));
        if (!near || c > 1.35 * Math.max(...w) + 3 || c < Math.min(...w) / 1.35 - 3) err(`correct answer (${c} chars) stands out by length from the others (${w.join(', ')})`);
      }
      if (q.type === 'multi') {
        if (!Array.isArray(q.answer) || q.answer.length < 2 || q.answer.length > 3) err('multi answer must list 2 or 3 correct indexes');
        else if (q.answer.some(a => !(Number.isInteger(a) && a >= 0 && a < 4))) err('multi answer index out of range');
        if (q.pool) {
          const { correct = [], wrong = [], notes = {} } = q.pool;
          if (!correct.length || correct.length + wrong.length < 4 || wrong.length < 1) err('pool needs at least 1 correct, 1 wrong and 4 options in all');
          if (new Set(correct.concat(wrong)).size !== correct.length + wrong.length) err('pool options must be unique');
          q.answer.forEach(i => { if (!correct.includes(q.options[i])) err(`pool: default answer "${q.options[i]}" not in pool.correct`); });
          q.options.forEach((o, i) => { if (!q.answer.includes(i) && !wrong.includes(o)) err(`pool: default option "${o}" not in pool.wrong`); });
          for (const k of Object.keys(notes)) if (!correct.includes(k) && !wrong.includes(k)) err(`pool note for unknown option "${k}"`);
        }
      }
    } else if (q.type === 'map') {
      const m = q.map;
      if (!m?.bounds || m.bounds.length !== 2) err('map needs bounds [[west,south],[east,north]]');
      const t = m?.target;
      if (t?.kind === 'country') { if (!countryNames.has(t.name)) err(`map country "${t.name}" not found in map data`); }
      else if (t?.kind === 'point') {
        if (typeof t.lat !== 'number' || typeof t.lon !== 'number' || !t.radiusKm || !t.label) err('point target needs lat, lon, radiusKm, label');
        const [[w, s], [e, n]] = m.bounds;
        if (t.lon < w || t.lon > e || t.lat < s || t.lat > n) err('point target is outside the map bounds');
      } else err('map target kind must be country or point');
    } else if (q.type === 'match') {
      if (!Array.isArray(q.pairs) || q.pairs.length < 3 || q.pairs.length > 6) err('match needs 3 to 6 pairs');
      else if (new Set(q.pairs.map(p => p[1])).size !== q.pairs.length) err('match right-hand items must be unique');
      if (q.pairAbout && q.pairAbout.length !== q.pairs.length) err('pairAbout must have one entry per pair');
    } else if (q.type === 'order') {
      if (!Array.isArray(q.items) || q.items.length < 3 || q.items.some(it => !it.text)) err('order needs 3+ items with text');
    } else if (q.type === 'sort') {
      if (!Array.isArray(q.groups) || q.groups.length < 2) err('sort needs 2+ groups');
      if (!Array.isArray(q.items) || q.items.some(it => !(it.group >= 0 && it.group < q.groups.length))) err('sort items need a valid group');
      if (q.groups.some((_, g) => !q.items.some(it => it.group === g))) err('every sort group needs at least one item');
    } else if (q.type === 'labelmap' || q.type === 'multimap') {
      if (!q.map?.bounds) err('map needs bounds');
      const merge = q.map?.merge || {};
      const names = q.type === 'labelmap' ? (q.targets || []).map(t => t.name) : (q.answer || []);
      if (!names.length) err('map question needs targets/answer');
      for (const nm of names) if (!countryNames.has(nm) && !Object.values(merge).includes(nm)) err(`country "${nm}" not in map data`);
    } else if (q.type === 'estimate') {
      for (const k of ['min', 'max', 'answer', 'tolerance']) if (typeof q[k] !== 'number') err(`estimate needs numeric ${k}`);
      if (q.answer < q.min || q.answer > q.max) err('estimate answer outside slider range');
      if (q.scale === 'log' && q.min <= 0) err('log scale needs min > 0');
    } else if (q.type === 'blank') {
      const n = (q.text || '').split('___').length - 1;
      if (!n || n !== (q.blanks || []).length) err('blank: number of ___ must match blanks');
      if (!(q.extra || []).length) warn.push(`${where}: blank has no distractor words`);
    } else if (q.type === 'timeline') {
      if (!Array.isArray(q.items) || q.items.length < 3 || q.items.some(it => !it.text || typeof it.year !== 'number')) err('timeline needs 3+ items with text and a numeric year');
      else if (q.items.some((it, i) => i && it.year <= q.items[i - 1].year)) err('timeline items must be in strictly increasing year order');
    } else if (q.type === 'diagram') {
      if (!['stack', 'rings'].includes(q.diagram?.shape) || !(q.diagram?.regions?.length >= 3)) err('diagram needs shape stack/rings and 3+ regions');
    } else if (q.type === 'crossword') {
      const cells = {};
      for (const e of q.entries || []) {
        if (!/^[A-Z]+$/.test(e.answer) || !e.clue) err(`crossword entry ${e.answer} needs A-Z answer and a clue`);
        for (let k = 0; k < e.answer.length; k++) {
          const r = e.r + (e.dir === 'down' ? k : 0), c = e.c + (e.dir === 'across' ? k : 0);
          if (r >= q.size[0] || c >= q.size[1]) err(`crossword ${e.answer} runs off the grid`);
          const key = r + ',' + c;
          if (cells[key] && cells[key] !== e.answer[k]) err(`crossword letters clash at ${key}`);
          cells[key] = e.answer[k];
        }
      }
    } else err(`unknown type ${q.type}`);

    const INTERACTIVE = ['match', 'order', 'sort', 'labelmap', 'multimap', 'estimate', 'blank', 'crossword', 'diagram', 'timeline'];
    if ((q.subject === 'vocabulary' || q.subject === 'idioms') && !INTERACTIVE.includes(q.type)) {
      const v = q.vocab || {};
      for (const k of ['word', 'definition', 'connotation', 'example']) if (!v[k]) err(`vocab.${k} missing`);
    } else if (!q.explanation) err('missing explanation');

    const checkVisual = (v, label) => {
      if (v.kind === 'map') {
        for (const g of v.groups || []) for (const nm of g.names) if (!countryNames.has(nm)) err(`${label}: country "${nm}" not in map data`);
        const [[w, s], [e, n]] = v.bounds || [[0, 0], [0, 0]];
        const pts = (v.points || []).map(p => [p.lon, p.lat]).concat((v.lines || []).flatMap(l => l.coords));
        if (pts.some(([x, y]) => x < w - 1 || x > e + 1 || y < s - 3 || y > n + 3)) warn.push(`${where}: ${label} has a point or line outside the map bounds`);
      } else if (v.kind === 'timeline') {
        if (!Array.isArray(v.events) || v.events.length < 2) err(`${label}: timeline needs at least 2 events`);
      } else if (v.kind === 'flow') {
        if (!Array.isArray(v.steps) || v.steps.length < 2 || v.steps.some(st => !st.title)) err(`${label}: flow needs 2+ steps with titles`);
      } else if (v.kind === 'cards') {
        if (!Array.isArray(v.items) || v.items.length < 2 || v.items.some(it => !it.title)) err(`${label}: cards need 2+ items with titles`);
        if (v.style === 'equation' && (v.ops || []).length !== v.items.length - 1) err(`${label}: equation needs one operator between each card`);
      } else if (v.kind === 'bars') {
        if (!Array.isArray(v.items) || v.items.length < 2 || v.items.some(it => typeof it.value !== 'number')) err(`${label}: bars need 2+ items with numeric values`);
      } else err(`${label}: unknown visual kind ${v.kind}`);
    };
    [].concat(q.visual || []).forEach((vv, i) => checkVisual(vv, `visual ${i + 1}`));
    (q.learnMore?.visuals || []).forEach((v, i) => checkVisual(v, `learnMore visual ${i + 1}`));
    if (q.requires && !Array.isArray(q.requires)) err('requires must be a list of question ids');
    const text = JSON.stringify(q);
    if (text.includes('—')) warn.push(`${where}: contains an em dash`);
  }
}

const allIds = new Set(); for (const file of idx.files) for (const q of JSON.parse(readFileSync(join(root, 'questions', file), 'utf8')).questions) allIds.add(q.id);
for (const file of idx.files) for (const q of JSON.parse(readFileSync(join(root, 'questions', file), 'utf8')).questions) for (const r of q.requires || []) if (!allIds.has(r)) errors.push(`${q.id}: requires unknown question ${r}`);
console.log(`${total} questions in ${idx.files.length} files`);
console.log(Object.entries(counts).map(([k, v]) => `  ${k}: ${v}`).join('\n'));
if (warn.length) console.log('\nWarnings:\n' + warn.join('\n'));
if (errors.length) { console.error('\nErrors:\n' + errors.join('\n')); process.exit(1); }
console.log('\nAll good.');

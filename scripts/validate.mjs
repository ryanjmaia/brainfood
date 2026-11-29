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
      if (q.type === 'multi') {
        if (!Array.isArray(q.answer) || q.answer.length < 2 || q.answer.length > 3) err('multi answer must list 2 or 3 correct indexes');
        else if (q.answer.some(a => !(Number.isInteger(a) && a >= 0 && a < 4))) err('multi answer index out of range');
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
    } else err(`unknown type ${q.type}`);

    if (q.subject === 'vocabulary' || q.subject === 'idioms') {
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
      } else if (v.kind === 'bars') {
        if (!Array.isArray(v.items) || v.items.length < 2 || v.items.some(it => typeof it.value !== 'number')) err(`${label}: bars need 2+ items with numeric values`);
      } else err(`${label}: unknown visual kind ${v.kind}`);
    };
    if (q.visual) checkVisual(q.visual, 'visual');
    (q.learnMore?.visuals || []).forEach((v, i) => checkVisual(v, `learnMore visual ${i + 1}`));
    const text = JSON.stringify(q);
    if (text.includes('—')) warn.push(`${where}: contains an em dash`);
  }
}

console.log(`${total} questions in ${idx.files.length} files`);
console.log(Object.entries(counts).map(([k, v]) => `  ${k}: ${v}`).join('\n'));
if (warn.length) console.log('\nWarnings:\n' + warn.join('\n'));
if (errors.length) { console.error('\nErrors:\n' + errors.join('\n')); process.exit(1); }
console.log('\nAll good.');

// Turns the JSON question bank into readable Markdown pages in /browse.
// Run: node scripts/build-browse.mjs
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const NAMES = { history: 'History', science: 'Science', vocabulary: 'Vocabulary', idioms: 'Idioms', geography: 'Geography', literature: 'Literature', religion: 'Religion', politics: 'Global politics', current: 'Current events' };
const L = 'ABCDE';
const idx = JSON.parse(readFileSync(join(root, 'questions/index.json'), 'utf8'));
mkdirSync(join(root, 'browse'), { recursive: true });

const summary = [];
for (const file of idx.files) {
  const { subject, questions } = JSON.parse(readFileSync(join(root, 'questions', file), 'utf8'));
  const name = NAMES[subject] || subject;
  const byTopic = {};
  for (const q of questions) (byTopic[q.topic || 'General'] ||= []).push(q);
  let md = `# ${name}\n\n${questions.length} questions. [Back to all subjects](README.md)\n\n`;
  md += `> Spoiler warning: answers are marked with ✅.\n\n`;
  for (const [topic, qs] of Object.entries(byTopic)) {
    md += `## ${topic}\n\n`;
    for (const q of qs) {
      md += `### ${q.prompt}\n\n`;
      md += `*${q.intro}*\n\n`;
      const L4 = 'ABCD';
      if (q.type === 'match') md += `🔗 **Matching**\n\n| ${q.leftLabel || ''} | ${q.rightLabel || ''} |\n|---|---|\n` + q.pairs.map((p, i) => `| ${p[0]} | ${p[1]}${q.pairAbout?.[i] ? ` (${q.pairAbout[i]})` : ''} |`).join('\n') + '\n\n';
      else if (q.type === 'order') md += `↕️ **Put in order** (${q.orderLabel?.first || 'first'} to ${q.orderLabel?.last || 'last'})\n\n` + q.items.map((it, i) => `${i + 1}. **${it.text}**${it.detail ? ` (${it.detail})` : ''}${it.about ? `: ${it.about}` : ''}`).join('\n') + '\n\n';
      else if (q.type === 'sort') md += `🗂️ **Sort into groups**\n\n` + q.groups.map((g, gi) => `- **${g}:** ${q.items.filter(it => it.group === gi).map(it => it.text).join(', ')}`).join('\n') + '\n\n';
      else if (q.type === 'labelmap') md += `🗺️ **Label the map:** ${q.targets.map(t => t.label || t.name).join(', ')}\n\n`;
      else if (q.type === 'multimap') md += `🗺️ **Tap every country:** ${q.answer.join(', ')}\n\n`;
      else if (q.type === 'estimate') md += `🎚️ **Estimate:** ${q.answer}${q.unit ? ' ' + q.unit : ''} (full credit within ${q.scale === 'log' ? 'about ' + Math.round((Math.pow(10, q.tolerance) - 1) * 100) + '%' : q.tolerance})\n\n`;
      else if (q.type === 'blank') { let k = 0; md += `✍️ **Fill in the blank:** ${q.text.replace(/___/g, () => '**' + q.blanks[k++] + '**')} (decoys: ${(q.extra || []).join(', ')})\n\n`; }
      else if (q.type === 'timeline') md += `📅 **Place on the timeline**\n\n` + q.items.map(it => `- **${it.when || (it.year < 0 ? -it.year + ' BCE' : it.year)}:** ${it.text}${it.about ? `: ${it.about}` : ''}`).join('\n') + '\n\n';
      else if (q.type === 'diagram') md += `🧩 **Label the diagram** (${q.diagram.shape === 'rings' ? 'outside in' : 'top to bottom'})\n\n` + q.diagram.regions.map((r, i) => `${i + 1}. **${r.label}**${r.detail ? ': ' + r.detail : ''}`).join('\n') + '\n\n';
      else if (q.type === 'crossword') md += `🔤 **Mini crossword**\n\n` + ['across', 'down'].map(d => `**${d === 'across' ? 'Across' : 'Down'}:** ` + q.entries.filter(e => e.dir === d).map(e => `${e.clue} = ${e.answer}`).join('; ')).join('  \n') + '\n\n';
      else if (q.type === 'map') {
        const t = q.map.target;
        md += `🗺️ **Map question.** Answer: **${t.kind === 'country' ? t.name : t.label}**\n\n`;
      } else {
        const right = new Set(q.type === 'multi' ? q.answer : [q.answer]);
        if (q.type === 'multi') md += `_Select all that apply._\n\n`;
        if (q.pool) md += `_The app shows four of these at a time, with one to four correct:_\n\n` + q.pool.correct.map(o => `- ${o} ✅`).concat(q.pool.wrong.map(o => `- ${o}${q.pool.notes?.[o] ? ` (${q.pool.notes[o]})` : ''}`)).join('\n') + '\n\n';
        else md += q.options.map((o, i) => `- ${L[i]}) ${o}${right.has(i) ? ' ✅' : ''}`).join('\n') + '\n\n';
      }
      if (q.vocab) {
        const v = q.vocab, idiom = subject === 'idioms';
        md += `**${idiom ? 'Meaning' : 'Definition'}:** ${v.definition}  \n`;
        md += `**${idiom ? 'Tone and usage' : 'Connotation'}:** ${v.connotation}  \n`;
        md += `**In a sentence:** *"${v.example}"*  \n`;
        if (v.etymology) md += `**${idiom ? 'Origin' : 'Etymology'}:** ${v.etymology}\n`;
        md += '\n';
      } else {
        md += `${q.explanation}\n\n`;
      }
      if (q.eli5) md += `> **ELI5:** ${q.eli5}\n\n`;
      // visuals (answer screen and Learn More), written out as text
      for (const v of [].concat(q.visual || [], q.learnMore?.visuals || [])) {
        if (v.kind === 'cards') md += (v.title ? `**${v.title}**\n\n` : '') + v.items.map(it => `- ${it.symbol ? it.symbol + ' ' : ''}**${it.title}**${it.text ? ': ' + it.text : ''}`).join('\n') + '\n\n';
        else if (v.kind === 'timeline') md += v.events.map(e => `- **${e.year}**: ${e.label}`).join('\n') + '\n\n';
        else if (v.kind === 'flow') md += v.steps.map((st, i) => `${i + 1}. **${st.title}**${st.text ? ': ' + st.text : ''}`).join('\n') + '\n\n';
        else if (v.kind === 'bars') md += (v.title ? `**${v.title}**\n\n` : '') + v.items.map(it => `- ${it.label}: ${it.display ?? it.value}`).join('\n') + '\n\n';
        else if (v.kind === 'map') md += `🗺️ *The app shows a map here${v.caption ? ': ' + v.caption : '.'}*\n\n`;
      }
      md += `Source: [${q.source.label}](${q.source.url})${q.expires ? ` · expires ${q.expires}` : ''} · \`${q.id}\`\n\n---\n\n`;
    }
  }
  const out = file.replace('.json', '.md');
  writeFileSync(join(root, 'browse', out), md);
  summary.push(`| [${name}](${out}) | ${questions.length} |`);
}

const readme = `# Brainfood question bank\n\nEvery question in the app, organized by subject. These pages are generated from the JSON files in [\`/questions\`](../questions), so they're always in sync.\n\n| Subject | Questions |\n|---|---|\n${summary.join('\n')}\n`;
writeFileSync(join(root, 'browse', 'README.md'), readme);
console.log('Wrote browse pages for', idx.files.length, 'subjects');

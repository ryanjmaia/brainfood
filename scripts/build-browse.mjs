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
      if (q.type === 'map') {
        const t = q.map.target;
        md += `🗺️ **Map question.** Answer: **${t.kind === 'country' ? t.name : t.label}**\n\n`;
      } else {
        const right = new Set(q.type === 'multi' ? q.answer : [q.answer]);
        if (q.type === 'multi') md += `_Select all that apply._\n\n`;
        md += q.options.map((o, i) => `- ${L[i]}) ${o}${right.has(i) ? ' ✅' : ''}`).join('\n') + '\n\n';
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
      if (q.visual?.kind === 'timeline') md += q.visual.events.map(e => `- **${e.year}**: ${e.label}`).join('\n') + '\n\n';
      for (const lv of q.learnMore?.visuals || []) {
        if (lv.kind === 'timeline') md += lv.events.map(e => `- **${e.year}**: ${e.label}`).join('\n') + '\n\n';
        if (lv.kind === 'flow') md += lv.steps.map((st, i) => `${i + 1}. **${st.title}**${st.text ? ': ' + st.text : ''}`).join('\n') + '\n\n';
        if (lv.kind === 'bars') md += (lv.title ? `**${lv.title}**\n\n` : '') + lv.items.map(it => `- ${it.label}: ${it.display ?? it.value}`).join('\n') + '\n\n';
      }
      if (q.visual?.kind === 'map') md += `🗺️ *The app shows a map here${q.visual.caption ? ': ' + q.visual.caption : '.'}*\n\n`;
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

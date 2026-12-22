const fs = require('node:fs'),
  path = require('node:path');
const source = path.join(__dirname, '../content/records');
const seeds = {};
for (const file of fs.readdirSync(source).filter((v) => v.endsWith('.json'))) {
  const d = JSON.parse(fs.readFileSync(path.join(source, file), 'utf8'));
  const blocks = [
    { id: 'lead', type: 'lead', title: '소개', text: d.lead, source: d.events[0].url },
    ...d.events.map((e, i) => ({
      id: 'event' + i,
      type: 'event',
      date: e.date,
      title: e.work,
      text: e.note,
      source: e.url,
      category: e.kind,
    })),
    ...d.sections.map(([title, text], i) => ({
      id: 'part' + i,
      type: 'section',
      title,
      text,
      source: d.extra[i]?.url || d.events[0].url,
    })),
  ];
  seeds[d.slug] = { name: d.name, alias: d.alias, checked: d.checked, blocks };
}
const file = path.resolve(__dirname, '../../backend/src/data/wiki.json');
const output = JSON.stringify(seeds, null, 2) + '\n';
if (process.argv.includes('--check')) {
  if (fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n') !== output) throw Error('Regenerate wiki seeds');
} else {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, output);
}

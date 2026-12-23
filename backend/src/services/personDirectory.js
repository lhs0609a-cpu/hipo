const { Op, literal } = require('sequelize');
const groups = require('../data/directory.json');
const normalize = (s) =>
  String(s || '')
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '');
const entries = groups.flatMap(({ group, english, agency, source, role, members }) =>
  members.map(({ id, name, alias, code, wiki }) => {
    const job = role + ' · ' + (group ? group + ' (' + english + ')' : agency);
    const info = {
      name,
      catalogCode: code,
      group,
      english,
      alias: alias || '',
      job,
      agency: group ? agency + ' (그룹 활동 기준)' : agency,
      source,
      bio:
        name + (alias ? ' (' + alias + ')' : '') + ' · ' + job + (group ? ' · 그룹 활동 기준 ' + agency : ''),
      marketAccess: false,
      batch: true,
    };
    return {
      id,
      name,
      info,
      wiki,
      handle: source + '#hipo-' + code,
      keys: [
        '국내',
        name,
        alias,
        code,
        group,
        english,
        agency,
        role,
        group + name,
        english + name,
        name + group,
        name + agency,
        agency + name,
        english + (alias || ''),
      ].map(normalize),
    };
  }),
);

const extra = require('../data/international.json');
for (const { id, code, name, role, org, source, alias, area, tags } of extra) {
  const job = role + ' · ' + org;
  const nameLine = name + (alias ? ' (' + alias + ')' : '');
  const info = {
    catalogCode: code,
    name,
    alias,
    job,
    source,
    area,
    bio: nameLine + ' · ' + job,
    marketAccess: false,
    batch: true,
  };
  const individual = /^(MLB|NHL|KBO)-/.test(code);
  entries.push({
    id,
    name,
    info,
    handle: individual ? source : source + '#hipo-' + code,
    keys: [code, code.split('-')[0], name, alias, role, org, area, ...tags.split(' '), tags]
      .filter(Boolean)
      .map(normalize),
  });
}
// Keep the first screen mixed even when thousands of athletes arrive in a single import.
const featured = [
  'BTS-06',
  'EDAM-01',
  'KFA-21',
  'POP-01',
  'IVE-04',
  'MLB-660271',
  'MC-01',
  'MIA-01',
  'AC-01',
  'BP-02',
  'RMA-01',
  'NAS-01',
  'MLB-808982',
  'AES-01',
  'TXT-01',
  'WJSN-04',
  'NHL-8478402',
  'KBO-76715',
  'TV81519223-01',
  'TV80991107-02',
  'TV765912-01',
  'TV80200575-01',
  'TV81365087-01',
  'BTS-07',
  'ANT-05',
];
const featuredIds = featured.map((c) => entries.find((e) => e.info.catalogCode === c)?.id).filter(Boolean);
function order(q) {
  const key = normalize(q);
  const top = exactNames.has(key) ? [...exactNames.get(key)] : featuredIds;
  const result = [
    ['updatedAt', 'DESC'],
    ['id', 'ASC'],
  ];
  if (top.length) {
    if (!top.every((id) => /^[a-f0-9-]{36}$/.test(id))) throw Error('Invalid directory ID');
    result.unshift([
      literal(
        'CASE "id" ' +
          top.map((id, i) => "WHEN '" + id + "' THEN " + i).join(' ') +
          ' ELSE ' +
          top.length +
          ' END',
      ),
      'ASC',
    ]);
  }
  if (!key) result.unshift([literal('CASE WHEN "owner_id" IS NULL THEN 1 ELSE 0 END'), 'ASC']);
  return result;
}
const exactNames = new Map();
for (const e of entries) {
  for (const name of [e.name, e.info.alias, e.info.catalogCode, e.info.group, e.info.english]) {
    if (!name) continue;
    const k = normalize(name);
    if (!exactNames.has(k)) exactNames.set(k, new Set());
    exactNames.get(k).add(e.id);
  }
}
function search(q) {
  const key = normalize(q);
  const words = q.trim().split(/\s+/).map(normalize).filter(Boolean);
  const exact = exactNames.get(key);
  const league = ['mlb', 'nhl', 'kbo', 'kfa'].includes(key);
  const ids = exact
    ? [...exact]
    : !key
      ? []
      : entries
          .filter((e) =>
            league
              ? normalize(e.info.catalogCode.split('-')[0]) === key
              : e.keys.some((k) => k.includes(key)) ||
                (words.length > 1 && words.every((w) => e.keys.some((k) => k.includes(w)))),
          )
          .map((e) => e.id);
  const name = exact || league ? q.trim() : { [Op.like]: '%' + q + '%' };
  return { [Op.or]: [{ name }, { id: ids }] };
}
module.exports = { entries, normalize, search, order };

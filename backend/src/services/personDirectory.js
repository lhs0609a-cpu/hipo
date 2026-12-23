const { Op } = require('sequelize');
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
function search(q) {
  const key = normalize(q);
  const ids = key ? entries.filter((e) => e.keys.some((k) => k.includes(key))).map((e) => e.id) : [];
  return { [Op.or]: [{ name: { [Op.like]: '%' + q + '%' } }, { id: ids }] };
}
module.exports = { entries, normalize, search };

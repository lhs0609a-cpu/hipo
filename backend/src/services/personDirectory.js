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
        '연예인',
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

const creators = require('../data/creators.json').concat(require('../data/awardDirectory.json'));
const extra = require('../data/international.json').concat(creators);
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
    keys: [
      code,
      code.split('-')[0],
      name,
      alias,
      role,
      org,
      area,
      /배우|가수|방송인|뮤지션|팝 음악/.test(role) ? '연예인' : '',
      ...tags.split(' '),
      tags,
    ]
      .filter(Boolean)
      .map(normalize),
  });
}
// YouTube channel IDs are case-sensitive. Handle case and share parameters are not identity.
function channelKey(input) {
  try {
    const url = new URL(input);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.port) return;
    const host = url.hostname.replace(/^(www|m)\./, '');
    const [kind, value] = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
    if (host === 'youtube.com' && kind === 'channel' && /^UC[\w-]{22}$/.test(value || ''))
      return 'yt:' + value;
    const soop =
      ['sooplive.com', 'sooplive.co.kr'].includes(host) && kind === 'station'
        ? value
        : ['ch.sooplive.co.kr', 'bj.afreecatv.com'].includes(host)
          ? kind
          : null;
    if (soop && /^[a-zA-Z0-9_-]+$/.test(soop)) return 'soop:' + soop.toLowerCase();
    const handle = kind?.normalize('NFKC').toLowerCase();
    if (['youtube.com', 'tiktok.com'].includes(host) && /^@[\p{L}\p{N}._-]+$/u.test(handle || ''))
      return host + ':' + handle;
    if (host === 'instagram.com' && /^[a-z0-9_.]+$/.test(handle || '')) return host + ':' + handle;
  } catch {
    return;
  }
}
const byChannel = new Map(),
  profiles = new Map();
const channelsFor = (id) => profiles.get(id);
const channelOwner = (url) => byChannel.get(channelKey(url));
const links = new Map(creators.map((r) => [r.code, r.channels]));
for (const [code, urls] of Object.entries(require('../data/creatorLinks.json'))) {
  links.set(code, [...(links.get(code) || []), ...urls]);
}
for (const e of entries) {
  const urls = links.get(e.info.catalogCode);
  if (!urls?.length) continue;
  const display = [];
  let prevId = false;
  for (const url of urls) {
    const key = channelKey(url);
    if (!key || byChannel.has(key)) throw new Error('Invalid or duplicate channel ' + e.info.catalogCode);
    byChannel.set(key, e.id);
    const platform = key.startsWith('soop:')
      ? 'SOOP'
      : key.startsWith('instagram')
        ? 'Instagram'
        : key.startsWith('tiktok')
          ? 'TikTok'
          : 'YouTube';
    const label = { SOOP: '숲', Instagram: '인스타그램', TikTok: '틱톡', YouTube: '유튜브' }[platform];
    const isHandle = key.startsWith('youtube.com:');
    if (isHandle && prevId)
      display[display.length - 1].handle = decodeURIComponent(new URL(url).pathname.slice(1));
    else display.push({ platform, label, url });
    prevId = key.startsWith('yt:');
    if (platform === 'SOOP') e.keys.push(normalize('스트리머'), normalize('아프리카TV'));
    e.keys.push(normalize(platform), normalize(label), normalize(key.split(':')[1]));
  }
  profiles.set(e.id, display);
}
// Keep the first screen mixed even when thousands of athletes arrive in a single import.
const featured = [
  'BTS-06',
  'GD-01',
  'GD-04',
  'BA-2008-222',
  'SOOP-016',
  'GRAM-18441',
  'STY-2023-0003',
  'BA-2024-031',
  'BA-2025-007',
  'SOOP-040',
  'GRAM-6178',
  'BA-2020-082',
  'KRC-001',
  'YT-039',
  'SBX-300',
  'YT-002',
  'SME-010',
  'YT-016',
  'SBX-286',
  'YT-118',
  'TTK-001',
  'UU-000',
  'TRH-201',
  'YT-015',
  'YT-029',
  'YT-044',
  'YK-008',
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
// Additional stage names point to the original page without changing its ownership or market.
const aliases = new Map(
  Object.entries({
    'GD-01': ['GD', '권지용'],
    'BA-2024-028': ['BIBI'],
    'EDAM-01': ['이지은'],
    'TV81671440-02': ['윤아', 'Yoona'],
    'YK-049': ['동영배'],
    'YT-111': ['MoistCr1TiKaL', 'Cr1TiKaL'],
    'YT-161': ['Blogilates'],
    'YGX-164': ['Kris Collins'],
    'YGX-170': ['Nigel Ng'],
    'TV81161626-01': ['The Rock', '더 락'],
    'UU-000': ['HikakinTV'],
    'YT-039': ['MrBeast Gaming', 'Beast Reacts', 'MrBeast 2'],
  }),
);
const enrichment = require('./profileFacts');
const exactNames = new Map();
for (const e of entries) {
  enrichment.register(e, normalize);
  const extraNames = aliases.get(e.info.catalogCode) || [];
  e.keys.push(...extraNames.map(normalize));
  for (const name of [
    e.name,
    e.info.alias,
    e.info.catalogCode,
    e.info.group,
    e.info.english,
    ...extraNames,
  ]) {
    if (!name) continue;
    const k = normalize(name);
    if (!exactNames.has(k)) exactNames.set(k, new Set());
    exactNames.get(k).add(e.id);
  }
}
const collections = new Map();
for (const [tag, prefix] of [
  ['스트리미', 'STY-'],
  ['스트리미 어워즈', 'STY-'],
  ['백상', 'BA-'],
]) {
  collections.set(
    normalize(tag),
    entries.filter((e) => e.info.catalogCode.startsWith(prefix)).map((e) => e.id),
  );
}
const soop = entries.filter((e) => profiles.get(e.id)?.some((c) => c.platform === 'SOOP')).map((e) => e.id);
for (const tag of ['SOOP', '숲', '아프리카TV']) collections.set(normalize(tag), soop);
function search(q) {
  const linked = channelOwner(q);
  if (linked) return { [Op.or]: [{ id: linked }] };
  const key = normalize(q);
  const words = q.trim().split(/\s+/).map(normalize).filter(Boolean);
  const exact = collections.get(key) || exactNames.get(key);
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
module.exports = { displayProfile: enrichment.display, profileBlocks: enrichment.blocks, entries, normalize, search, order, channelOwner, channelsFor, channelKey };

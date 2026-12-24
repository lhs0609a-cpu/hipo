const facts = require('../data/profileFacts.json');
const photos = require('../data/profilePhotos.json');
const index = new Map();
const labels = {
  birthDate: '생년월일', birthPlace: '출생지', team: '팀 기록', position: '포지션',
  number: '등번호', draftYear: '드래프트 연도', nominations: '후보 기록',
  channelHandle: '유튜브 활동명', stationId: 'SOOP 방송국 ID', projectRecord: '프로젝트 기록',
};
const sections = { debut: '데뷔와 초기 활동', works: '참여 작품', awards: '수상 경력' };

function register(entry, normalize) {
  const f = facts[entry.info.catalogCode];
  if (!f) return;
  const base = entry.info;
  const details = Object.entries(labels)
    .filter(([k]) => k !== 'channelHandle' && f[k] && (k !== 'team' || f.position))
    .map(([k, title]) => title + ' · ' + f[k]);
  const work = [f.works, f.format, f.genre, f.released].filter(Boolean).join(' · ');
  const intro = f.bio || (f.team && f.position ? base.name + ' · ' + base.job.replace(/ #(?= · )/, '').split(' · ')[0] : base.bio);
  const sources = [];
  const add = (label, url) => {
    if (url && url !== (f.reference || base.source) && !sources.some(x => x.url === url))
      sources.push({ label, url });
  };
  add('작품·활동 출처', f.workSource);
  add('생년월일 출처', f.dateSource);
  add('등록 자료', base.source);
  for (const row of f.history || []) add(row.label, row.url);
  const lead = [intro, ...details, f.activity].filter(Boolean).join('\n');
  const channel = [f.channelHandle, f.subscribers && '구독자 ' + f.subscribers].filter(Boolean).join(' · ');
  const profile = {
    bio: f.channelHandle ? lead + '\n유튜브 활동명 · ' + channel : lead,
    references: sources,
    subscribers: f.subscribers,
    activity: f.activity,
    source: f.reference || base.source,
    agency: f.agency || base.agency,
    debut: f.debut,
    works: work || undefined,
    awards: f.awards,
  };
  for (const k of Object.keys(labels)) if (f[k]) profile[k] = f[k];
  for (const key of ['works', 'activity', 'stationId', 'projectRecord', 'channelHandle', 'channelName', 'awards', 'birthDate', 'agency']) {
    if (f[key]) entry.keys.push(normalize(f[key]));
  }
  index.set(entry.id, { base, profile, intro, channel, facts: f });
}

// Only enhance untouched directory records. Never replace a reviewed profile or its source.
function display(id, info) {
  const row = index.get(id);
  if (!row || row.base.catalogCode !== info.catalogCode || row.base.name !== info.name ||
      row.base.bio !== info.bio || row.base.source !== info.source ||
      Object.keys(sections).some(k => Object.hasOwn(info, k))) return info;
  return { ...info, ...row.profile };
}

function blocks(id, info) {
  const p = display(id, info);
  const source = p.source;
  const result = [{ type: 'lead', id: 'lead', title: '소개', text: p.bio, source }];
  if (p === info) return result;
  const { intro, channel, facts: f } = index.get(id);
  const section = (id, title, text, url = source) => {
    if (text) result.push({ type: 'section', id, title, text, source: url });
  };
  result[0].text = intro;
  const basics = Object.entries(labels)
    .filter(([k]) => k !== 'channelHandle' && k !== 'birthDate' && k !== 'nominations' && f[k])
    .map(([k, label]) => label + ' · ' + f[k]).join('\n');
  section('birth', '생년월일', f.birthDate, f.dateSource);
  section('facts', '활동 정보', basics);
  section('activity', '주요 활동', f.activity, f.workSource);
  section('channel', '유튜브 활동명', channel, f.channelSource);
  for (const [key, title] of Object.entries(sections)) {
    section(key, title, p[key], key === 'works' ? f.workSource : f.history?.[0]?.url);
  }
  section('nominations', '후보 기록', f.nominations);
  return result;
}

// Only return the portrait on the active detail route, never in search or trading lists.
function portrait(id, info) {
  const row = index.get(id);
  if (row && row.base.catalogCode === info.catalogCode && row.base.name === info.name)
    return photos[info.catalogCode];
}
module.exports = { register, display, blocks, portrait };

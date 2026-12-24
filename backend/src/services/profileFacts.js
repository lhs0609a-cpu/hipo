const facts = require('../data/profileFacts.json');
const index = new Map();
const labels = {
  birthDate: '생년월일', birthPlace: '출생지', team: '팀 기록', position: '포지션',
  number: '등번호', draftYear: '드래프트 연도', nominations: '후보 기록',
  channelHandle: '유튜브 활동명',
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
  const lead = [intro, ...details].join('\n');
  const profile = {
    bio: f.channelHandle ? lead + '\n유튜브 활동명 · ' + f.channelHandle : lead,
    source: f.reference || base.source,
    agency: f.agency || base.agency,
    debut: f.debut,
    works: work || undefined,
    awards: f.awards,
  };
  for (const k of Object.keys(labels)) if (f[k]) profile[k] = f[k];
  for (const key of ['works', 'channelHandle', 'channelName', 'awards', 'birthDate', 'agency']) {
    if (f[key]) entry.keys.push(normalize(f[key]));
  }
  index.set(entry.id, { base, profile, lead, channel: f.channelSource });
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
  if (p.channelHandle) {
    result[0].text = index.get(id).lead;
    result.push({ type: 'section', id: 'channel', title: '유튜브 활동명', text: p.channelHandle, source: index.get(id).channel });
  }
  for (const [key, title] of Object.entries(sections)) {
    if (p[key]) result.push({ type: 'section', id: key, title, text: p[key], source });
  }
  return result;
}
module.exports = { register, display, blocks };

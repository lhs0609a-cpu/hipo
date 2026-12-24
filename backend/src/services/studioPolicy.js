const kinds = ['post', 'poll', 'event', 'qa', 'live', 'goods', 'chat', 'guest', 'album', 'news', 'quiz', 'predict'];
const defaults = {
  revision: 0, daily: true, lounge: 'off', loungeDays: 0, match: 'all', comments: true,
  tiers: ['브론즈', '실버', '골드', '다이아', 'VIP'].map((name, i) => ({
    name, minimum: [1, 10, 50, 100, 500][i],
  })),
  features: Object.fromEntries(kinds.map(k => [k, 'public'])),
};
function read(page) {
  const saved = page.info.studioPolicy;
  return saved ? { ...defaults, ...saved, features: { ...defaults.features, ...saved.features } } : defaults;
}
const isTier = scope => /^tier[0-4]$/.test(scope);
function validate(page, input, check, trading) {
  const prev = read(page);
  check(input && input.revision === prev.revision, '설정이 변경됐어요. 다시 열어 주세요.', 409);
  const { lounge, comments, daily, features, tiers } = input;
  check(typeof daily === 'boolean' && typeof comments === 'boolean', '사용 여부를 확인하세요.');
  const { loungeDays = 0, match = 'all' } = input;
  check(Number.isInteger(loungeDays) && loungeDays >= 0 && loungeDays <= 5000 &&
    ['all','any'].includes(match), '라운지의 연속 보유 기간을 확인하세요.');
  check(lounge === 'off' || (typeof lounge === 'string' && isTier(lounge)), '라운지 입장 등급을 확인하세요.');
  check(Array.isArray(tiers) && tiers.length === 5, '등급 5개를 입력하세요.');
  const cleanTiers = tiers.map((t, i) => {
    check(t && typeof t.name === 'string' && t.name.trim() && t.name.length <= 16 &&
      Number.isInteger(t.minimum) && t.minimum <= 5000 &&
      (i === 0 ? t.minimum === 1 : t.minimum > tiers[i - 1].minimum),
    '첫 등급은 1주이며 수량은 오름차순으로 5,000주까지 설정할 수 있어요.');
    return { name: t.name.trim(), minimum: t.minimum };
  });
  check(new Set(cleanTiers.map(t => t.name)).size === 5, '등급 이름이 중복돼요.');
  const rules = {};
  for (const k of kinds) {
    const scope = features?.[k] ?? (kinds.indexOf(k) >= 6 ? prev.features[k] : undefined);
    check(typeof scope === 'string' && (['off','public','member','following'].includes(scope) || isTier(scope)),
      '공개 범위를 확인하세요.');
    rules[k] = scope;
  }
  check(trading || (lounge === 'off' && !Object.values(rules).some(isTier)), '주주 혜택은 거래 승인 후 열 수 있어요.', 403);
  return { revision: prev.revision + 1, lounge, loungeDays, match, comments, daily, features: rules, tiers: cleanTiers };
}
function gate(policy, s, trading) {
  const scope = policy.features[s.kind];
  const threshold = key => isTier(key) ? policy.tiers[Number(key.slice(-1))].minimum : 0;
  const minimum = Math.max(s.minimum || 0, threshold(scope));
  const active = !!scope && scope !== 'off' &&
    (trading || (!minimum && !['live','goods'].includes(s.kind))) &&
    (s.kind !== 'predict' || policy.daily) &&
    (!minimum || policy.lounge !== 'off');
  return { active, minimum, entrance: minimum ? threshold(policy.lounge) : 0,
    loungeDays: minimum ? policy.loungeDays : 0, match: policy.match,
    days: s.days || 0, followers: !!s.followers || scope === 'following', member: scope === 'member' };
}
function allowed(g, v) {
  const quantity = v.shares >= g.entrance;
  const duration = v.days >= g.loungeDays;
  const enter = g.loungeDays && g.match === 'any' ? quantity || duration : quantity && duration;
  return v.owner || (g.active && enter && (!g.member || v.member) && (!g.followers || v.following) &&
    v.shares >= g.minimum && v.days >= g.days);
}
module.exports = { read, validate, gate, allowed };

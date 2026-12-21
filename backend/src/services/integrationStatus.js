const present = key => Boolean(process.env[key]?.trim() && !/your[_-]|placeholder|example|^demo$/i.test(process.env[key]));
const https = key => { try { const url = new URL(process.env[key]); return url.protocol === 'https:' && !url.username && !url.password; } catch (_) { return false; } };
module.exports = function integrationStatus() {
  const definitions = [
    ['payments', '카드·간편 결제', ['TOSS_CLIENT_KEY', 'TOSS_SECRET_KEY']],
    ['google', 'Google 로그인', ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'GOOGLE_CALLBACK_URL', 'FRONTEND_URL']],
    ['payouts', '자동 은행 지급', ['TOSS_PAYOUT_SECRET_KEY', 'TOSS_PAYOUT_SECURITY_KEY']],
    ['postgres', '운영 PostgreSQL', ['POSTGRES_URL']],
    ['origins', '운영 웹·API 주소', ['API_URL', 'FRONTEND_URL']],
  ];
  const checks = definitions.map(([id, label, keys]) => ({ id, label, configured: keys.every(present), missing: keys.filter(key => !present(key)) }));
  const payouts = checks.find(item => item.id === 'payouts');
  if (present('TOSS_PAYOUT_SECURITY_KEY') && !/^[a-f0-9]{64}$/i.test(process.env.TOSS_PAYOUT_SECURITY_KEY)) { payouts.configured = false; payouts.missing.push('TOSS_PAYOUT_SECURITY_KEY (64자리 hex)'); }
  const origins = checks.find(item => item.id === 'origins');
  origins.configured = https('API_URL') && https('FRONTEND_URL');
  if (!origins.configured) origins.note = '운영 주소는 HTTPS여야 합니다. 로컬 HTTP 개발은 가능합니다.';
  const news = (present('NAVER_CLIENT_ID') && present('NAVER_CLIENT_SECRET')) || present('NEWS_API_KEY');
  checks.push({ id: 'news', label: '뉴스 검색', configured: news, missing: news ? [] : ['NAVER_CLIENT_ID + NAVER_CLIENT_SECRET 또는 NEWS_API_KEY'] });
  return { checks, configured: checks.every(item => item.configured), verifiedLive: false,
    note: '설정 존재 여부입니다. 실서비스 인증·결제·지급 성공을 보장하지 않습니다.',
    push: { note: '앱 EAS 프로젝트와 APNs/FCM 인증서 설정, 실기기 수신 확인이 필요합니다.' } };
};

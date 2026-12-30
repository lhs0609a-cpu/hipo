// Inventory registration and shared destinations. This is not a functional pass.
const fs = require('node:fs');
const path = require('node:path');
const parser = require('@babel/parser');
const root = path.resolve(__dirname, '../..');
const src = path.join(root, 'frontend/src');
const source = fs.readFileSync(path.join(src, 'navigation/AppNavigator.js'), 'utf8');
const tree = parser.parse(source, { sourceType: 'module', plugins: ['jsx'] });
const routes = new Map();
function walk(node) {
  if (!node || typeof node !== 'object') return;
  if (node.type === 'JSXOpeningElement' && node.name.property?.name === 'Screen') {
    const attr = name => node.attributes.find(a => a.name?.name === name)?.value;
    const name = attr('name')?.value;
    const component = attr('component')?.expression;
    if (!name || !component || routes.has(name)) throw new Error('Check route at line ' + node.loc.start.line);
    const dest = component.type === 'ConditionalExpression' && component.test.name === 'REAL_MONEY_ENABLED'
      ? component.alternate : component;
    routes.set(name, source.slice(dest.start, dest.end));
  }
  for (const child of Object.values(node)) {
    if (Array.isArray(child)) child.forEach(walk);
    else if (child?.type) walk(child);
  }
}
walk(tree.program);
if (!routes.size) throw new Error('No registered screens');
const groups = {
  '가입과 계정': 'Welcome Login Register AccountAccess Profile UserProfile EditProfile VerificationRequest SecuritySettings LoginHistory LanguageSelection Terms PrivacyPolicy',
  '탐색과 개인화': 'Home Menu Market People MainTabs CreatorStart Search Notification NotificationSettings News Watchlist',
  'PO와 보유 내역': 'Portfolio PortfolioAnalysis MyShareholders MyInvestments Dividend Wallet Charge TransactionHistory PaymentHistory POCharge Transfer',
  '마켓과 연습': 'Practice StockDetail StockMarket StockAlert Strategy StrategyDetail AdvancedOrder IPOManagement IPOEligibility IPOList IPODetail PreIPOList PreIPODetail MyPreIPOInvestments',
  '게시물과 대화': 'Community CreatePost PostDetail Feed CommunityDetail CommunityChat Messages ChatDetail ShareholderCommunity TierInfo',
  '팬 활동과 이벤트': 'Competition CompetitionDetail Event Story LiveStream LiveStreamDetail NFT NFTDetail Merchandise MerchandiseDetail Mission Ranking Invite Attendance FriendRanking',
  '운영 심사': 'WithdrawalAdmin AdminVerification AdminDashboard',
};
const names = Object.values(groups).flatMap(value => value.split(' '));
const unknown = [...routes.keys()].filter(name => !names.includes(name));
const missing = names.filter(name => !routes.has(name));
if (unknown.length || missing.length || new Set(names).size !== names.length) {
  throw new Error('Review feature groups ' + JSON.stringify({ unknown, missing }));
}
const targets = new Set(routes.values());
const lines = [
  '# HIPO 기능별 화면 목록', '',
  '가상 PO 설정에서 등록 경로 ' + routes.size + '개가 화면 구성 요소 ' + targets.size + '개로 연결된다. 같은 화면을 쓰는 경로는 전달 인자에 따라 동작이 달라질 수 있다. 이 목록은 동작 검증 결과와 별개다.',
  '', 'frontend/scripts/feature-map.cjs에서 생성한다. 경로가 바뀌면 기능 분류와 [검증 기준](quality-loop.md)을 함께 검토한다.',
];
for (const [group, keys] of Object.entries(groups)) {
  lines.push('', '## ' + group, '', '| 경로 | 가상 PO 화면 | 같은 화면을 쓰는 경로 수 |', '|---|---|---:|');
  for (const key of keys.split(' ')) {
    const dest = routes.get(key);
    const count = [...routes.values()].filter(value => value === dest).length;
    lines.push('| ' + key + ' | ' + dest + ' | ' + count + ' |');
  }
}
lines.push('', '## 별도 웹 화면', '', '아래 파일은 앱 내비게이션 외부의 웹 기능이다. 인물 기록, 검색, 팬 활동, 시세, 차트, 소식과 연결 경로를 브라우저에서 별도로 확인한다.', '');
for (const file of fs.readdirSync(path.join(root, 'frontend/web')).sort().filter(f => /\.(js|html)$/.test(f))) {
  lines.push('- [' + file + '](../frontend/web/' + file + ')');
}
const output = path.join(root, 'docs/feature-map.md');
const report = lines.join('\n') + '\n';
if (process.argv.includes('--write')) fs.writeFileSync(output, report);
else if (fs.readFileSync(output, 'utf8').replace(/\r\n/g, '\n') !== report) throw new Error('Review and regenerate docs/feature-map.md');
console.log('Feature inventory', routes.size, 'routes,', targets.size, 'components');

const { PersonAction } = require('../models');
const { Op, fn, col } = require('sequelize');
const policy = require('./studioPolicy');
const prompts = [
  ['처음 알게 된 계기는?', '친구 추천', '영상·방송', '기사·검색', '우연한 발견'],
  ['가장 궁금한 이야기는?', '처음 시작한 날', '요즘 일상', '준비 과정', '앞으로의 목표'],
  ['팬이 된 가장 큰 이유는?', '실력', '꾸준함', '개성', '팬과의 소통'],
  ['함께 보고 싶은 콘텐츠는?', '짧은 영상', '긴 인터뷰', '사진 일기', '라이브'],
  ['처음 온 팬에게 추천하고 싶은 건?', '초기 활동', '대표 활동', '최근 소식', '비하인드'],
  ['팬들과 함께하고 싶은 활동은?', '응원 문구 만들기', '기록 정리', '퀴즈 대결', '질문 모으기'],
  ['오늘 보내고 싶은 응원은?', '항상 응원해요', '건강 챙겨요', '덕분에 힘나요', '다음 활동이 기대돼요'],
  ['직접 질문할 수 있다면?', '하루 루틴', '좋아하는 취미', '인생의 전환점', '슬럼프 극복법'],
  ['팬으로서 가장 뿌듯할 때는?', '새 도전', '목표 달성', '따뜻한 한마디', '주변의 호평'],
  ['기록으로 오래 남기고 싶은 순간은?', '첫 활동', '뜻밖의 반전', '팬과의 만남', '최근의 성장'],
  ['팬 소식은 어떤 방식이 편한가요?', '하루 요약', '주간 모음', '새 소식 즉시', '직접 찾아보기'],
  ['새로운 도전으로 기대하는 것은?', '다른 분야와 협업', '해외 활동', '팬 참여 기획', '새로운 개인 프로젝트'],
  ['팬 활동을 즐기는 시간은?', '아침', '점심', '저녁', '밤'],
  ['팬이 된 지 얼마나 됐나요?', '오늘부터', '한 달 이내', '1년 이내', '1년 이상'],
];
const day = 86400000;
function roundFor(pageId, n) {
  const offset = parseInt(pageId.slice(0, 6), 16);
  const [question, ...options] = prompts[(n + offset) % prompts.length];
  return { date: new Date(n * day).toISOString().slice(0,10), question, options, kind: 'daily:' + n };
}
async function daily(page, userId, opt = {}, vote, check, time = Date.now()) {
  if (page.state !== 'active' || !policy.read(page).daily) {
    if (vote) check(false, '팬 투표 운영이 중단됐어요.', 403);
    return null;
  }
  const today = Math.floor((time + 9 * 3600000) / day);
  const round = n => roundFor(page.id, n);
  const rounds = Array.from({ length: 7 }, (_, i) => round(today - i));
  const current = rounds[0], pageId = page.id;
  if (vote) {
    check(vote.date === current.date, '새 질문이 열렸어요. 새로고침해 주세요.', 409);
    check(Number.isInteger(vote.choice) && !!current.options[vote.choice], '선택지를 확인하세요.');
    const uniqueKey = [current.kind, pageId, userId].join(':');
    const [, created] = await PersonAction.findOrCreate({
      where: { uniqueKey }, defaults: { pageId, userId, kind: current.kind, text: String(vote.choice) }, ...opt,
    });
    check(created, '오늘은 이미 참여했어요.', 409);
  }
  const counts = await PersonAction.findAll({
    where: { pageId, kind: rounds.slice(0,2).map(r => r.kind) },
    attributes: ['kind','text',[fn('COUNT',col('id')),'total']], group: ['kind','text'], raw: true, ...opt,
  });
  const mine = userId ? await PersonAction.findAll({
    where: { pageId, userId, kind: { [Op.in]: rounds.map(r => r.kind) } },
    attributes: ['kind','text'], raw: true, ...opt,
  }) : [];
  const summary = ({ kind, ...row }) => ({
    ...row, counts: row.options.map((_, i) => Number(counts.find(x => x.kind === kind && x.text === String(i))?.total || 0)),
    choice: mine.find(x => x.kind === kind)?.text ?? null,
  });
  return {
    today: summary(current), yesterday: summary(rounds[1]), participated: mine.length,
    week: rounds.reverse().map(r => ({ date: r.date, done: mine.some(row => row.kind === r.kind) })),
  };
}
module.exports = daily;
module.exports.roundFor = roundFor;

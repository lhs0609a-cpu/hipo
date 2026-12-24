const { PersonAction: Action } = require('../models');
const { fn, col } = require('sequelize');
const { roundFor } = require('./fanDaily');
const directory = require('./personDirectory');
const day = 86400000;
const today = (time = Date.now()) => Math.floor((time + 32400000) / day);
const fields = [
  ['job', '프로필에 등록된 활동 분야와 기록은?'],
  ['agency', '프로필의 소속 정보는?'],
  ['works', '프로필의 작품 기록은?'],
  ['birthDate', '공개 프로필에 기록된 생일은?'],
  ['team', '프로필에 기록된 팀은?'],
  ['debut', '프로필에 등록된 데뷔·초기 활동은?'],
  ['channelHandle', '유튜브 활동명은?'],
  ['position', '선수 포지션은?'],
  ['awards', '등록된 수상 기록은?'],
];
const pool = new Map();
function trialQuiz(page, n) {
  const seed = n + parseInt(page.id.slice(-6), 16);
  const options = [],
    job = page.info.job;
  for (let i = 0; i < directory.entries.length && options.length < 2; i++) {
    const row = directory.entries[(seed + i) % directory.entries.length];
    if (row.name !== page.name && row.info.job !== job && !options.includes(row.name)) options.push(row.name);
  }
  const correct = (seed * 7 + Math.floor(seed / 5)) % 3;
  options.splice(correct, 0, page.name);
  return { question: '체험 · ' + job + ' 프로필의 주인공은?', options, correct, source: page.info.source };
}
function quiz(page, n) {
  const p = directory.displayProfile(page.id, page.info);
  const value = (row, field) =>
    field === 'birthDate' ? row[field]?.slice(5).replace('-', '월 ') + '일' : row[field];
  const seed = n + parseInt(page.id.slice(-6), 16);
  const candidates = fields.filter(([field]) => p[field] && p[field].length <= 85);
  if (!candidates.length) return null;
  if (candidates.length === 1 && seed % 2 === 1) {
    const reverse = trialQuiz(page, n + 17);
    return { ...reverse, question: '다음 기록에 해당하는 인물은? ' + p[candidates[0][0]] };
  }
  const [field, label] = candidates[seed % candidates.length];
  const answer = value(p, field);
  if (!pool.has(field)) {
    const set = new Set();
    for (const e of directory.entries) {
      const row = directory.displayProfile(e.id, e.info);
      if (row[field] && row[field].length <= 85) set.add(value(row, field));
    }
    pool.set(field, [...set]);
  }
  const choices = pool.get(field);
  const options = [];
  for (let i = 0; i < choices.length && options.length < 2; i++) {
    const choice = choices[(seed * 17 + i) % choices.length];
    if (choice !== answer) options.push(choice);
  }
  if (options.length !== 2) return null;
  const correct = (seed * 11 + Math.floor(seed / 7)) % 3;
  options.splice(correct, 0, answer);
  const facts = require('../data/profileFacts.json')[p.catalogCode];
  const source =
    field === 'works'
      ? facts?.workSource
      : field === 'birthDate'
        ? facts?.dateSource
        : field === 'channelHandle'
          ? facts?.channelSource
          : null;
  return { question: page.name + ' · ' + label, options, correct, source: source || p.source };
}
const { rows } = require('./requestBatch');
const own = rows(Action, 'uniqueKey', { attributes: ['uniqueKey', 'text'], raw: true });
async function play(page, userId, type, body, opt, check, time = Date.now()) {
  const n = today(time),
    pageId = page.id;
  const target = type === 'predict' ? n + 1 : n;
  const prompt = type === 'predict' ? roundFor(pageId, target) : userId ? quiz(page, n) : trialQuiz(page, n);
  check(prompt, '아직 퀴즈를 만들 자료가 부족해요.', 404);
  const kind = type + ':' + target;
  const uniqueKey = [kind, pageId, userId].join(':');
  const date = roundFor(pageId, target).date;
  if (body) {
    check(
      body.date === date && (type !== 'quiz' || body.version === page.version),
      '문제가 바뀌었어요. 새로고침하세요.',
      409,
    );
    check(Number.isInteger(body.choice) && prompt.options[body.choice], '선택지를 확인하세요.');
    const data = { choice: body.choice };
    if (type === 'quiz') Object.assign(data, prompt);
    const [, created] = await Action.findOrCreate({
      where: { uniqueKey },
      defaults: { pageId, userId, kind, text: JSON.stringify(data) },
      ...opt,
    });
    check(created, '이미 참여했어요.', 409);
  }
  const current =
    userId &&
    (opt.transaction ? await Action.findOne({ where: { uniqueKey }, ...opt }) : (await own(uniqueKey))[0]);
  const saved = current ? JSON.parse(current.text) : null;
  const result = {
    date,
    version: page.version,
    question: prompt.question,
    options: prompt.options,
    choice: null,
    ...saved,
  };
  if (type === 'predict' && userId) {
    const previous = Array.from({ length: 7 }, (_, i) => n - 1 - i);
    const history = await Promise.all(
      [...previous, n].map(async (v) => {
        const kind = 'predict:' + v,
          uniqueKey = [kind, pageId, userId].join(':');
        const row = opt.transaction
          ? await Action.findOne({ where: { uniqueKey }, ...opt })
          : (await own(uniqueKey))[0];
        return row && { text: row.text, kind };
      }),
    );
    const pending = history.pop();
    const guesses = history.filter(Boolean);
    const counts = guesses.length
      ? await Action.findAll({
          where: { pageId, kind: previous.map((v) => 'daily:' + v) },
          attributes: ['kind', 'text', [fn('COUNT', col('id')), 'total']],
          group: ['kind', 'text'],
          raw: true,
          ...opt,
        })
      : [];
    result.history = guesses
      .map((row) => {
        const round = roundFor(pageId, Number(row.kind.split(':')[1]));
        const scores = round.options.map((_, i) =>
          Number(counts.find((c) => c.kind === round.kind && +c.text === i)?.total || 0),
        );
        const max = Math.max(...scores),
          choice = JSON.parse(row.text).choice;
        return {
          date: round.date,
          question: round.question,
          pick: round.options[choice],
          winners: round.options.filter((_, i) => max && scores[i] === max),
          hit: max > 0 && scores[choice] === max,
        };
      })
      .sort((a, b) => b.date.localeCompare(a.date));
    if (pending) result.pending = roundFor(pageId, n).options[JSON.parse(pending.text).choice];
  }
  return result;
}
module.exports = { play, today, quiz, trialQuiz };

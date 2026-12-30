'use strict';
window.fanImage = async function (title, details, url) {
  const c = document.createElement('canvas');
  c.width = 1080;
  c.height = 1920;
  const g = c.getContext('2d'),
    grad = g.createLinearGradient(0, 0, 1080, 1920);
  grad.addColorStop(0, '#172a7a');
  grad.addColorStop(1, '#5842d6');
  g.fillStyle = grad;
  g.fillRect(0, 0, 1080, 1920);
  g.fillStyle = '#bbfcdb';
  g.font = 'bold 60px sans-serif';
  g.fillText('HIPO   ✦', 90, 200);
  g.font = '340px sans-serif';
  g.fillText('✦', 360, 730);
  g.fillStyle = '#fff';
  g.font = 'bold 90px sans-serif';
  g.fillText(title, 90, 990, 900);
  g.font = '48px sans-serif';
  g.fillText(details, 90, 1120, 900);
  g.font = '38px sans-serif';
  g.fillText('나의 팬 활동 기록', 90, 1680);
  g.fillText(new URL(url).host, 90, 1750);
  const a = document.createElement('a');
  a.download = 'hipo.png';
  a.href = c.toDataURL();
  a.click();
};
window.openFanHome = async function (root) {
  const tab = params.get('home'),
    path = people + '/home/',
    href = (k) => '/?home=' + k;
  const save = (kind, data = {}) => api(path + 'save', { ...data, kind }, true);
  const login = () => {
    sessionStorage.setItem('hipo.fanReturn', location.search ? '/' + location.search : href('feed'));
    location.assign('/app?target=login&return=fans');
  };
  const status = el('div', null, 'fh-status');
  status.role = 'status';
  const action = (label, run, cls = '') => {
    const b = el('button', label, cls);
    b.type = 'button';
    b.onclick = async () => {
      b.disabled = true;
      status.textContent = '';
      try {
        await run(b);
      } catch (e) {
        status.textContent = e.message;
      } finally {
        b.disabled = false;
      }
    };
    return b;
  };
  const box = (title, desc, cls = '') => {
    const s = el('section', null, 'fh-box ' + cls);
    if (title) s.append(el('h2', title));
    if (desc) s.append(el('p', desc));
    root.append(s);
    return s;
  };
  const row = (...items) => {
    const r = el('div', null, 'fh-row');
    r.append(...items);
    return r;
  };
  const jump = (label, k) => link(label, href(k), k === tab ? 'fh-active' : 'fh-link');
  const person = (p, t) => '/person/' + p.id + (t ? '?club=' + t : '');
  const roomUrl = (code) => href('visit') + '&room=' + code;
  const nav = row(
    ...Object.entries({
      feed: '오늘',
      holders: '주주 소식',
      play: '팬 놀이터',
      pick: '관심 설정',
      inbox: '알림',
      room: '미니홈피',
      rank: '팬덤 리그',
      lab: '연습장',
    }).map(([k, v]) => jump(v, k)),
  );
  root.replaceChildren(el('small', 'HIPO   /   FAN CLUB'), el('h1', '마이 히포'), nav, status);
  document.title = '마이 히포 · HIPO';
  if(tab==='holders')return openHolderUpdates({box,row,action,login});
  const busy = box('오늘의 활동을 불러오는 중…');
  const data = await api(
    path +
      'feed?view=' +
      encodeURIComponent(tab) +
      (tab === 'play'
        ? '&ids=' +
          encodeURIComponent(params.get('ids') || '') +
          '&topic=' +
          encodeURIComponent(params.get('topic') || '')
        : ''),
    null,
    true,
  );
  busy.remove();
  const { stats: s, pages = [], room, board } = data;
  const track = (k) => s && save(k).catch(() => {});
  const incoming = params.get('src') || (tab === 'visit' ? 'invite' : '');
  if (
    ['invite', 'cup', 'quiz', 'taste', 'search', 'instagram', 'youtube', 'kakao', 'x'].includes(incoming) &&
    !sessionStorage.getItem('hipo.channel')
  )
    sessionStorage.setItem('hipo.channel', incoming);
  if (s && sessionStorage.getItem('hipo.sourceUser') !== data.accountId)
    save('source', { channel: sessionStorage.getItem('hipo.channel') || 'direct' })
      .then(() => sessionStorage.setItem('hipo.sourceUser', data.accountId))
      .catch(() => {});
  if (s && sessionStorage.getItem('hipo.visit') !== data.date + data.visitTag) {
    save('visit')
      .then(() => sessionStorage.setItem('hipo.visit', data.date + data.visitTag))
      .catch(() => {});
  }
  const share = async (url, title = '마이 히포') => {
    const full = location.origin + url;
    if (navigator.share) await navigator.share({ title, text: title, url: full });
    else {
      await navigator.clipboard.writeText(title === '마이 히포' ? full : title + ' ' + full);
      status.textContent = '초대 링크를 복사했어요.';
    }
    track('share');
  };
  const paint = (r, title, sub) => {
    const card = box(title, sub, 'fh-room ' + (r?.theme || 'sky'));
    card.append(el('div', r?.decoration || '🪴', 'fh-item'));
    return card;
  };
  const item = (p, parent, edit = false) => {
    const group = el('article');
    const name = link(p.name, person(p), 'fh-name');
    group.append(name, el('small', p.job || p.occasion || ''));
    if (edit) {
      const selected = pages.some((x) => x.id === p.id);
      group.append(
        action(
          selected ? '관심 해제' : '+ 관심',
          async (b) => {
            if (!s) return login();
            const enabled = !pages.some((x) => x.id === p.id);
            await api(people + '/' + p.id + '/fans', { kind: 'interest', enabled }, true);
            if (enabled) pages.push(p);
            else
              pages.splice(
                pages.findIndex((x) => x.id === p.id),
                1,
              );
            b.textContent = enabled ? '관심 해제' : '+ 관심';
            b.classList.toggle('fh-active', enabled);
            location.reload();
          },
          selected ? 'fh-active' : '',
        ),
      );
    } else {
      group.append(
        row(
          ...(p.missions?.quiz === false ? [] : [link('퀴즈', person(p, 'quiz'))]),
          ...(p.missions?.daily === false ? [] : [link('투표', person(p))]),
          link('관련 뉴스', person(p, 'news')),
          link('팬 공간', person(p, 'chat')),
        ),
      );
      for (const n of p.news || [])
        group.append(
          link(
            (n.kind === 'record' ? '승인 기록 · ' : '공식 · ') + n.title,
            '/app?person=' + p.id + '&tab=news',
            'fh-news',
          ),
        );
      if (p.schedule) group.append(el('p', '등록 일정 · ' + p.schedule));
    }
    parent.append(group);
  };
  const guestbook = (book, code, mine) => {
    if (!book) return;
    const panel = box('응원 방명록', '방마다 하루 한 번 · 최근 30개만 표시합니다. 작성자는 익명입니다.');
    if (!mine)
      panel.append(
        row(
          ...book.stamps.map((label, index) =>
            action(label, async () => {
              if (!s) return login();
              await save('stamp', { index, code });
              location.reload();
            }),
          ),
        ),
      );
    for (const n of book.notes) {
      const note = row(el('span', n.label), el('small', n.date));
      if (mine || n.mine)
        note.append(
          action('삭제', async () => {
            await save('eraseStamp', { id: n.id });
            note.remove();
          }),
        );
      panel.append(note);
    }
    if (!book.notes.length) panel.append(el('p', '첫 응원을 기다리고 있어요.'));
  };
  if (tab === 'creator' && validId(params.get('personId'))) {
    const id = params.get('personId');
    const { page } = await api(people + '/' + id);
    box(
      page.name + ' · 공식 프로필 신청',
      '로그인 후 본인 인증을 신청하고 공식 채널에 인증 코드를 게시하세요. 심사 후 콘텐츠 운영에 동의하면 팬 투표와 소식을 관리할 수 있습니다. 거래는 별도 계약과 심사가 필요합니다.',
    ).append(
      row(
        link(page.verified ? '공식 인물 페이지 보기' : '본인 인증 시작하기', '/app?person=' + id + (page.verified ? '' : '&tab=claim'), 'fh-active'),
        action('크리에이터 초대 링크 공유', () =>
          share(href('creator') + '&personId=' + id + '&src=invite', page.name + ' · 히포 공식 프로필 초대'),
        ),
      ),
    );
    return;
  }
  if (tab === 'inbox') {
    if (!s) {
      box('내 알림').append(action('로그인', login));
      return;
    }
    const panel = box(
      '내 알림',
      '최근 7일의 관심 인물 소식 · 피드 요약 주기는 미니홈피에서 변경할 수 있어요.',
    );
    const news = pages
      .flatMap((p) => (p.news || []).map((n) => ({ ...n, p })))
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    panel.append(row(jump('알림 설정', 'room'), jump('관심 설정', 'pick')));
    if (!news.length) panel.append(el('p', '아직 새 소식이 없어요.'));
    if (news.some((n) => Date.parse(n.createdAt) > data.readAt))
      panel.append(
        action('모두 읽음', async () => {
          await save('readNews');
          location.reload();
        }),
      );
    for (const n of news)
      panel.append(
        link(
          (Date.parse(n.createdAt) > data.readAt ? '● 새 소식 · ' : '') + n.p.name + ' · ' + n.title,
          n.kind === 'record' ? person(n.p, 'news') : '/app?person=' + n.p.id + '&tab=news',
          'fh-news',
        ),
      );
    return;
  }
  if (tab === 'play') {
    const play = (k) => href('play') + '&game=' + k + '&src=' + k;
    const mode = params.get('game');
    const area = box(
      '오늘의 팬 놀이터',
      '가입 없이 바로 즐겨요. 게임 결과는 XP와 주가에 영향을 주지 않아요.',
      'fh-games',
    );
    area.append(
      row(
        ...[
          ['cup', '최애 월드컵'],
          ['quiz', '팬심 퀴즈'],
          ['taste', '취향 테스트'],
        ].map(([k, v]) => link(v, play(k), mode === k ? 'fh-active' : 'fh-link')),
      ),
    );
    if (mode === 'cup' || mode === 'quiz') {
      const filters = el('div', null, 'fh-fields');
      filters.append(
        ...['전체', ...data.topics].map((t) =>
          link(
            t,
            play(mode) + '&topic=' + encodeURIComponent(t),
            (data.selected[0] || '전체') === t ? 'chosen' : 'field',
          ),
        ),
      );
      area.append(filters);
    }
    const stage = el('div', null, 'fh-stage');
    stage.setAttribute('aria-live', 'polite');
    area.append(stage);
    const pool = data.suggest.slice(0, 8),
      url =
        play(mode) +
        '&topic=' +
        encodeURIComponent(data.selected[0] || '') +
        '&ids=' +
        pool.map((p) => p.id).join(',');
    const finish = (title, sub, winner) => {
      stage.replaceChildren(
        el('small', 'HIPO  /  MY RESULT'),
        el('h2', title),
        el('p', sub),
        row(
          action('결과 카드 저장', async () => {
            await fanImage(title, sub, location.origin + url);
            track('download');
          }),
          action('친구에게 도전 보내기', () => share(url, title + ' · ' + sub)),
          link('다시 하기', play(mode)),
        ),
      );
      if (winner) {
        stage.append(
          row(
            link(winner.name + ' 프로필', person(winner)),
            link('관심 인물로 등록하기', href('pick') + '&candidate=' + winner.id),
            link('첫 퀴즈 풀기', person(winner, 'quiz')),
          ),
        );
      } else stage.append(jump('관심 인물 고르기', 'pick'));
    };
    if (mode === 'taste') {
      const tests = [
        ['처음 알게 된 인물, 제일 먼저 볼 것은?', '데뷔부터 지금까지의 기록', '오늘 올라온 새 소식'],
        ['기념일을 즐기는 방법은?', '지난 활동 사진과 연표 보기', '팬들과 축하 메시지 나누기'],
        ['친구에게 추천한다면?', '숨은 명작을 찾아 소개하기', '다음 활동을 함께 기다리기'],
        ['새 소식이 올라왔을 때 나는?', '기억해 둘 기록으로 저장', '바로 친구에게 공유'],
        ['오늘의 작은 목표는?', '프로필 퀴즈 만점 받기', '팬덤 공동 미션 함께 깨기'],
      ];
      function ask(i, score) {
        if (i === tests.length)
          return finish(
            score >= 4 ? '기록 수집가' : score <= 1 ? '응원 메신저' : '균형 잡힌 탐험가',
            '기록 ' + score + ' · 소통 ' + (5 - score) + ' / 재미로 보는 팬 유형',
          );
        const [q, ...answers] = tests[i];
        stage.replaceChildren(
          el('small', '취향 테스트 · ' + (i + 1) + ' / 5'),
          el('h2', q),
          row(...answers.map((v, j) => action(v, () => ask(i + 1, score + 1 - j)))),
        );
      }
      ask(0, 0);
    } else if (mode === 'cup') {
      let round = pool.slice(0, 2 ** Math.floor(Math.log2(pool.length))),
        next = [],
        i = 0;
      function pair() {
        if (round.length < 2) {
          stage.replaceChildren(el('p', '후보가 두 명 이상 필요해요. 취향 테스트도 즐겨 보세요.'));
          return;
        }
        const choices = round.slice(i, i + 2).map((p) =>
          action(p.name + ' · ' + (p.job || '프로필'), () => {
            next.push(p);
            i += 2;
            if (i === round.length) {
              if (next.length === 1) return finish('나의 최애 · ' + p.name, p.job || '오늘의 선택', p);
              round = next;
              next = [];
              i = 0;
            }
            pair();
          }),
        );
        choices.forEach((button, j) => {
          const p = round[i + j];
          button.classList.add('fh-contender');
          button.replaceChildren(el('strong', p.name), el('span', p.job || '프로필'));
        });
        stage.replaceChildren(
          el(
            'small',
            round.length === 2 ? '결승' : round.length + '강 · ' + (i / 2 + 1) + ' / ' + round.length / 2,
          ),
          el('h2', '누구를 더 응원하고 싶나요?'),
          row(...choices),
        );
      }
      pair();
    } else if (mode === 'quiz') {
      let hits = 0,
        played = 0;
      async function ask() {
        stage.replaceChildren(el('p', '문제를 고르고 있어요…'));
        while (pool.length && played < 5) {
          const p = pool.shift(),
            base = people + '/' + p.id;
          let q;
          try {
            q = await api(base + '/club/quiz');
          } catch (e) {
            if ([403, 404].includes(e.status)) continue;
            throw e;
          }
          stage.replaceChildren(
            el('small', '체험 ' + (played + 1) + '번째 문제'),
            el('h2', q.question),
            row(
              ...q.options.map((opt, choice) =>
                action(opt, async (btn) => {
                  const buttons = [...btn.parentElement.children];
                  buttons.forEach((b) => (b.disabled = true));
                  try {
                    const result = await api(base + '/try-quiz', {
                      date: q.date,
                      version: q.version,
                      choice,
                    });
                    played++;
                    const hit = result.correct === choice;
                    if (hit) hits++;
                    stage.replaceChildren(
                      el('h2', hit ? '정답이에요!' : '정답은 ' + q.options[result.correct]),
                      el('p', p.name + ' · ' + q.question),
                      row(
                        action(played === 5 || !pool.length ? '결과 보기' : '다음 문제', ask, 'fh-active'),
                        link('프로필 보기', person(p)),
                      ),
                    );
                  } finally {
                    buttons.forEach((b) => (b.disabled = false));
                  }
                }),
              ),
            ),
          );
          return;
        }
        if (!played) {
          stage.replaceChildren(el('p', '오늘은 풀 수 있는 문제가 없어요.'));
          return;
        }
        finish('팬심 퀴즈 · ' + hits + ' / ' + played, data.date + ' · 프로필 퀴즈');
      }
      await ask();
    } else
      stage.append(el('h2', '오늘 내 최애는 누구일까?'), link('월드컵 시작 →', play('cup'), 'fh-active'));
    return;
  }
  if (tab === 'lab') {
    const key = 'hipo.paper.v2.' + (data.accountId || 'guest');
    let a = JSON.parse(localStorage.getItem(key) || 'null') || {
      price: 100,
      cash: 10000,
      qty: 0,
      round: 1,
      history: [],
    };
    const panel = box(
      '연습 종목 A',
      '이 브라우저에만 저장되는 가상 시나리오입니다. 매 라운드 가상 상대방과 표시 가격에 1주씩 체결돼요. 실제 종목·PO와 연결되지 않습니다.',
    );
    const stage = el('div');
    panel.append(stage);
    function draw() {
      const total = a.cash + a.price * a.qty;
      stage.replaceChildren(
        el('h3', a.round + '회차 · 1주 ' + a.price + '점'),
        el('p', '보유 ' + a.qty + '주 · 잔여 ' + a.cash + '점'),
        el('h2', '평가액 ' + total + '점 (' + ((total - 10000) / 100).toFixed(2) + '%)'),
      );
      const step = (q) => {
        if (a.qty + q < 0 || a.cash < q * a.price) throw Error('보유 수량 또는 잔여 점수를 확인해 주세요.');
        a.qty += q;
        a.cash -= q * a.price;
        a.history.unshift(
          a.round + '회 · ' + (q === 1 ? '매수' : q === -1 ? '매도' : '관망') + ' · ' + a.price + '점',
        );
        a.history.length = Math.min(30, a.history.length);
        a.round++;
        a.price = Math.max(1, Math.round(a.price * (0.9 + Math.random() * 0.2)));
        localStorage.setItem(key, JSON.stringify(a));
        draw();
      };
      stage.append(
        row(
          action('1주 매수', () => step(1), 'fh-active'),
          action('1주 매도', () => step(-1)),
          action('관망', () => step(0)),
        ),
        el('p', '다음 가격은 현재가에서 무작위 ±10%를 적용해 반올림합니다.'),
        action('처음부터', () => {
          if (confirm('이 기기의 연습 기록을 초기화할까요?')) {
            localStorage.removeItem(key);
            location.reload();
          }
        }),
      );
      for (const h of a.history) stage.append(el('article', h));
    }
    draw();
    return;
  }
  if (tab === 'visit') {
    const code = params.get('room');
    if (!s && validId(code)) sessionStorage.setItem('hipo.invitation', code);
    if (!validId(code)) throw Error('초대 주소를 확인하세요.');
    const r = await api(path + 'visit/' + code, null, true);
    const card = paint(
      r,
      'Lv.' + r.level[0] + ' ' + r.level[2],
      '기념 카드 ' +
        r.cards +
        '장 · ' +
        (r.match == null ? '관심 인물을 설정하면 취향을 비교할 수 있어요.' : '취향 일치율 ' + r.match + '%'),
    );
    guestbook(r.book, code, r.mine);
    if (s && !r.mine && sessionStorage.getItem('hipo.invitation') === code) {
      await save('invitation', { code });
      sessionStorage.removeItem('hipo.invitation');
    }
    if (!r.mine)
      card.append(
        action(!s ? '로그인하고 팔로우' : r.following ? '팔로우 해제' : '팔로우', async () => {
          if (!s) return login();
          await save('friend', { code, enabled: !r.following });
          location.reload();
        }),
      );
    return;
  }
  if (tab === 'rank') {
    const list = (title, rows) => {
      const b = box(title, data.season + ' 시작 · 월요일 0시 KST에 새 시즌이 열립니다.');
      if (!rows.length) b.append(el('p', '아직 집계된 활동이 없어요.'), jump('첫 퀴즈 풀기', 'feed'));
      rows.forEach((p, i) => {
        const e = el('article');
        const bar = el('progress');
        bar.max = 30;
        bar.value = p.score;
        e.append(
          link(i + 1 + '위  ' + p.name, person(p, 'quiz')),
          el('p', p.total + '명 참여 · 지난주 대비 ' + (p.growth > 0 ? '+' : '') + p.growth + '명'),
          bar,
          el(
            'small',
            '공동 미션 ' + p.score + '/30회 · 퀴즈, 투표, 예측 합산' + (p.score >= 30 ? ' · 달성 🏆' : ''),
          ),
        );
        b.append(e);
      });
    };
    list('주간 참여 팬 순위', board);
    list('참여자 증가 순위', data.rising);
    list('작은 팬덤 · 참여자 10명 이하 활동 순위', data.small);
    return;
  }
  if (tab === 'pick') {
    const b = box('누구를 응원하세요?', '관심 인물은 한 명부터 선택할 수 있어요. 분야는 추천에 활용됩니다.');
    const candidate = params.get('candidate');
    if (validId(candidate)) {
      const { page } = await api(people + '/' + candidate);
      item(page, b, true);
    }
    const selected = new Set(data.selected);
    b.append(
      row(
        ...data.topics.map((t) =>
          action(
            t,
            async (btn) => {
              if (!s) return login();
              if (selected.has(t)) selected.delete(t);
              else selected.add(t);
              await save('room', { ...room, topics: [...selected] });
              location.reload();
            },
            selected.has(t) ? 'fh-active' : '',
          ),
        ),
      ),
    );
    const input = el('input');
    input.placeholder = '이름, 소속 또는 활동명';
    input.maxLength = 80;
    const results = el('div');
    async function find() {
      const found = input.value.trim()
        ? (await api(people + '?q=' + encodeURIComponent(input.value.trim()))).pages
        : data.suggest;
      results.replaceChildren();
      for (const p of found.slice(0, 20)) item(p, results, true);
      if (!found.length)
        results.append(el('p', '일치하는 인물이 없어요. 다른 이름이나 소속을 입력해 보세요.'));
    }
    const search = action('검색', find);
    input.onkeydown = (e) => {
      if (e.key === 'Enter') search.click();
    };
    b.append(row(input, search), jump('내 피드 보기 →', 'feed'), results);
    await find();
    if (pages.length) {
      const mine = box('등록한 인물');
      pages.forEach((p) => item(p, mine, true));
    }
    return;
  }

  if (tab === 'room') {
    if (!s) {
      box('나만의 미니홈피', '출석 카드와 활동 기록을 모아 보세요.').append(action('로그인', login));
      return;
    }
    const collected = [
      ['🌟', 1],
      ['🎀', 3],
      ['👑', 7],
      ['🪩', 15],
    ];
    const r = { theme: 'sky', decoration: '🪴', alerts: 'off', ...room };
    const card = paint(
      r,
      'Lv.' + s.level[0] + ' ' + s.level[2],
      s.xp + ' XP · 최장 ' + s.best + '일 연속 출석',
    );
    const config = box(
      '내 공간 꾸미기',
      '공개하면 링크로 테마, 장식, 등급, 카드 수와 취향 일치율을 볼 수 있습니다. 관심 목록과 활동 내역은 비공개입니다.',
    );
    const choose = (field, values) =>
      row(
        ...Object.entries(values).map(([k, v]) =>
          action(
            v,
            (btn) => {
              r[field] = k;
              for (const x of btn.parentElement.children) x.classList.toggle('fh-active', x === btn);
              card.className = 'fh-box fh-room ' + r.theme;
              card.querySelector('.fh-item').textContent = r.decoration;
            },
            r[field] === k ? 'fh-active' : '',
          ),
        ),
      );
    const open = el('input');
    open.type = 'checkbox';
    open.checked = !!r.open;
    const label = el('label', '링크로 공개 ');
    label.append(open);
    const allow = el('input');
    allow.type = 'checkbox';
    allow.checked = !!r.book;
    const bookLabel = el('label', '응원 방명록 열기 · 공개 시에만 사용 ');
    bookLabel.append(allow);
    config.append(
      choose('theme', { sky: '하늘', peach: '노을', mint: '정원', night: '밤' }),
      choose(
        'decoration',
        Object.fromEntries(
          [
            '🌻',
            '🎧',
            '🏆',
            '🪴',
            '🎸',
            ...collected.filter(([, n]) => s.cards.length >= n).map(([v]) => v),
          ].map((v) => [v, v]),
        ),
      ),
      el(
        'small',
        '기념 카드로 여는 장식 · ' +
          collected.map(([v, n]) => v + ' ' + n + '장' + (s.cards.length >= n ? ' ✓' : '')).join('　'),
      ),
      el('h3', '피드 알림'),
      choose('alerts', { off: '끄기', daily: '매일', weekly: '매주' }),
      row(
        label,
        bookLabel,
        action(
          '설정 저장',
          async () => {
            await save('room', { ...r, book: allow.checked, open: open.checked });
            location.reload();
          },
          'fh-active',
        ),
      ),
    );
    if (room?.open) config.append(action('친구 초대 링크 공유', () => share(roomUrl(room.code))));
    guestbook(data.book, r.code, true);
    const m = s.summary;
    const recap = box(
      m.month + ' 팬 활동 결산',
      '출석 ' +
        m.attendance +
        '일 · 활동 ' +
        m.actions +
        '회 · 퀴즈 정답 ' +
        m.correct +
        '회 · ' +
        m.xp +
        ' XP',
    );
    recap.append(
      action('월간 결산 저장', async () => {
        await fanImage(
          m.month + ' 팬 활동',
          '출석 ' + m.attendance + '일 · 활동 ' + m.actions + '회 · ' + m.xp + ' XP',
          location.origin,
        );
        track('download');
      }),
    );
    const friends = box('팔로우 중인 미니홈피', '서로 팔로우하면 각자의 목록에서 방문할 수 있어요.');
    for (const code of data.unavailable || [])
      friends.append(
        row(
          el('span', '비공개 #' + code.slice(0, 6)),
          action('팔로우 해제', async () => {
            await save('friend', { code, enabled: false });
            location.reload();
          }),
        ),
      );
    for (const f of data.friends)
      friends.append(link(f.decoration + ' 히포 #' + f.code.slice(0, 6), roomUrl(f.code), 'fh-link'));
    const cards = box(
      '기념 카드 ' + s.cards.length + '장',
      '첫 출석, 누적 출석 7일마다, 인물별 첫 퀴즈·투표·예측 참여 시 발급돼요.',
    );
    for (const c of s.cards.slice().reverse()) {
      const badge = el('article', c.title + ' · ' + c.date + ' · #' + c.code.slice(0, 8));
      badge.append(
        row(
          action('이미지 저장', () =>
            fanImage(c.title, c.date + ' · #' + c.code.slice(0, 8), location.origin),
          ),
        ),
      );
      cards.append(badge);
    }
    const report = box(
      '최근 7일 활동 ' + s.week + '회',
      '아래는 인물별 누적 기록입니다. 퀴즈 정답 누적 ' + s.correct + '회',
    );
    for (const p of s.history)
      report.append(link(p.name + ' · ' + p.count + '회 · ' + p.xp + ' XP', person(p, 'card'), 'fh-news'));
    report.append(
      action('스토리용 활동 카드 저장', async () => {
        await fanImage(
          'Lv.' + s.level[0] + ' ' + s.level[2],
          s.xp + ' XP · 최근 7일 ' + s.week + '회 참여',
          location.origin,
        );
        track('download');
      }),
    );
    return;
  }
  const target = pages[0] || data.suggest[0];
  if (s) {
    const hero = box(
      'Lv.' + s.level[0] + ' ' + s.level[2] + ' · ' + s.xp + ' XP',
      s.streak + '일 연속 출석' + (s.next ? ' · ' + s.next[2] + '까지 ' + (s.next[1] - s.xp) + ' XP' : ''),
      'fh-hero',
    );
    if (!pages.length) hero.append(row(jump('첫 관심 인물 선택', 'pick'), jump('내 공간 꾸미기', 'room')));
    if (!s.checked)
      hero.append(
        action('오늘 출석하기 +10 XP', async () => {
          await save('check');
          location.reload();
        }),
      );
    else hero.append(el('strong', '오늘 출석 완료 ✓'));
    if (target) {
      hero.append(
        row(
          ...[
            ['quiz', '퀴즈'],
            ['daily', '투표'],
            ['predict', '예측'],
          ]
            .filter(([k]) => target.missions?.[k] !== false)
            .map(([k, v]) =>
              link(
                (s.doneByPage?.[target.id]?.includes(k) ? '✓ ' : '') + v,
                person(target, k === 'daily' ? null : k),
                'fh-link',
              ),
            ),
        ),
        el('small', target.name + ' · 퀴즈 정답 20 · 오답 5 · 투표와 예측 각 10 XP · 인물별 하루 한 번'),
      );
    }
    if (room?.alerts && room.alerts !== 'off') {
      const since = room.alerts === 'daily' ? data.date : data.season;
      const fresh = pages.flatMap((p) =>
        p.news
          .filter((n) => new Date(+new Date(n.createdAt) + 32400000).toISOString().slice(0, 10) >= since)
          .map((n) => p.name + ' · ' + n.title),
      );
      if (fresh.length || !s.checked)
        box(
          (room.alerts === 'daily' ? '오늘' : '이번 주') + '의 알림',
          fresh.join(' / ') || '오늘 출석하고 첫 미션에 도전하세요.',
        );
    }
  } else {
    const intro = box(
      '첫 퀴즈부터 가볍게',
      '가입 없이 인물 퀴즈를 풀어 보세요. 로그인하면 내 피드와 출석 카드가 생겨요.',
      'fh-hero',
    );
    if (target) intro.append(link(target.name + ' 퀴즈 풀기', person(target, 'quiz'), 'fh-link'));
    intro.append(action('로그인하고 시작', login));
  }
  if (s) {
    const m = s.summary;
    const goals = box('나의 미션', '퀴즈, 투표, 예측으로 함께 채우는 활동 기록이에요.');
    for (const [label, count, goal] of [
      ['오늘', m.daily, 1],
      ['이번 주', m.weekly, 5],
      ['이번 달', m.actions, 20],
    ]) {
      const bar = el('progress');
      bar.max = goal;
      bar.value = Math.min(count, goal);
      goals.append(row(el('strong', label + ' ' + count + ' / ' + goal + (count >= goal ? ' ✓' : '')), bar));
    }
    goals.append(jump('월간 결산 보기', 'room'));
  }
  box('1분 팬 챌린지', '오늘의 후보로 친구와 같은 대진을 즐겨 보세요.', 'fh-games').append(
    row(
      ...[
        ['cup', '최애 월드컵'],
        ['quiz', '팬심 퀴즈'],
        ['taste', '취향 테스트'],
      ].map(([k, v]) => link(v, href('play') + '&game=' + k + '&src=' + k)),
    ),
  );
  const feedBox = box(
    pages.length ? '내 관심 인물 ' + pages.length + '명' : '좋아하는 인물을 골라 보세요',
    pages.length
      ? '최근 7일간 공식 소식과 승인된 활동 기록을 모았어요.'
      : '검색으로 찾거나 추천에서 등록하면 나만의 피드가 생겨요.',
  );
  feedBox.append(jump('관심 분야와 인물 선택 →', 'pick'));
  for (const p of pages) item(p, feedBox);
  if (data.calendar.length) {
    const cal = box('오늘의 기념일', data.date);
    for (const p of data.calendar)
      cal.append(link(p.occasion + ' · ' + p.name, person(p, 'guest'), 'fh-link'));
  }
  const rec = box('오늘의 추천', data.selected.join(' · ') || '매일 새로운 인물을 발견하세요.');
  for (const p of data.suggest) item(p, rec);
  if (!data.suggest.length) rec.append(jump('인물 검색하기', 'pick'));
  if (data.studio) {
    const o = data.studio;
    box(
      o.name + ' 크리에이터 대시보드',
      '관심 ' +
        o.interests +
        '명 · 이번 주 참여 ' +
        (o.season?.total || 0) +
        '명 · 활동 ' +
        (o.season?.score || 0) +
        '회',
    ).append(link('스튜디오에서 질문·공식 일정 관리', '/app?person=' + o.id));
  }
  if (s) {
    const fb = box('오늘 아쉬웠던 점은?', '하루 한 건만 저장하며 다시 선택하면 변경됩니다.');
    fb.append(
      row(
        ...Object.entries({
          content: '콘텐츠 부족',
          complex: '이용이 어려움',
          slow: '느린 속도',
          other: '기타',
        }).map(([reason, v]) =>
          action(v, async () => {
            await save('exit', { reason });
            fb.replaceChildren(el('p', '의견을 저장했어요.'));
          }),
        ),
      ),
    );
  }
  if (data.admin) {
    const a = await api(path + 'report', null, true);
    const metrics = box(
      '관리자 · 마이 히포 방문',
      '최근 60일 가입자 중 측정일이 지난 계정 기준 · 방문 ' +
        a.visits +
        '인일 · 공유 활동 ' +
        a.shares +
        '인일',
    );
    metrics.append(
      el('p', '초대 후 신규 계정으로 방문 ' + a.invited + '명 · 활동 카드 저장 ' + a.downloads + '인일'),
    );
    metrics.append(
      el(
        'p',
        '첫 로그인 홈 유입 · ' +
          (a.sources.map((x) => x.channel + ' ' + x.count + '명').join(' / ') || '기록 없음'),
      ),
    );
    for (const r of a.retention)
      metrics.append(el('p', 'D' + r.d + ' 방문 ' + r.returned + ' / ' + r.eligible));
    metrics.append(
      el(
        'p',
        '콘텐츠 부족 ' +
          (a.reasons.content || 0) +
          ' · 어려움 ' +
          (a.reasons.complex || 0) +
          ' · 속도 ' +
          (a.reasons.slow || 0) +
          ' · 기타 ' +
          (a.reasons.other || 0),
      ),
    );
  }
};

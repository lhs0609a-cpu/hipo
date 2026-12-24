'use strict';
window.openFanClub = async function (view, id, requested, { api, root, people, el, external, link, token }) {
  const base = people + '/' + id,
    path = base + '/club';
  const read = (url) => api(url, undefined, true);
  const [{ page }, initial] = await Promise.all([read(base), read(path)]);
  let club = initial;
  const tabs = {
    quiz: '인물 퀴즈',
    predict: '예상 맞히기',
    chat: '실시간 채팅',
    guest: '응원 방명록',
    album: '사진첩',
    news: '관련 뉴스',
    card: '내 카드와 배지',
  };
  const available = () =>
    Object.keys(tabs).filter((k) => club.access[k] !== 'off' && (k !== 'review' || club.manager));
  if (club.manager) tabs.review = '검수함';
  const tab = available().includes(requested) ? requested : available()[0];
  const heading = el('section', null, 'club-head'),
    nav = el('div', null, 'club-tabs'),
    panel = el('section', null, 'paper club-body');
  const status = el('p', null, 'club-status');
  status.setAttribute('role', 'status');
  document.title = page.name + ' 팬 공간 · HIPO';
  view.classList.add('club');
  view.replaceChildren(heading, nav, status, panel);
  heading.append(
    link('← 인물 페이지', '/person/' + id),
    link('마이 히포', '/?home=feed'),
    el('h1', page.name + ' 팬 공간'),
    el('p', page.job),
  );
  for (const key of available()) {
    const a = link(
      tabs[key] + (club.access[key] === 'locked' ? ' · 잠김' : ''),
      '/person/' + id + '?club=' + key,
      key === tab ? 'btn' : 'sub',
    );
    if (key === tab) a.setAttribute('aria-current', 'page');
    nav.append(a);
  }
  const login = () => {
    sessionStorage.setItem('hipo.clubReturn', JSON.stringify({ id, tab, until: Date.now() + 900000 }));
    location.assign('/app?target=login&return=club');
  };
  function button(label, run, cls = 'sub') {
    const b = el('button', label, cls);
    b.type = 'button';
    b.onclick = async () => {
      if (b.disabled) return;
      status.textContent = '';
      b.disabled = true;
      try {
        await run();
      } catch (e) {
        status.textContent = e.message;
      } finally {
        b.disabled = false;
      }
    };
    return b;
  }
  const write = (url, body) => (club.logged ? api(url, body, true) : login());
  const date = (x) =>
    new Date(x).toLocaleString('ko-KR', {
      timeZone: 'Asia/Seoul',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  const title = (text, sub) => panel.replaceChildren(el('h2', text), el('p', sub, 'club-note'));
  if (club.access[tab] === 'locked') {
    title(
      '공개 조건이 있는 공간입니다',
      '인물이 설정한 등급이나 관심 등록 조건을 인물 페이지에서 확인해 주세요.',
    );
    if (!club.logged) panel.append(button('로그인', login, 'btn'));
    return;
  }
  if (tab === 'card') {
    title('내 카드와 배지', '나에게만 보이는 참여 기록입니다.');
    if (!club.logged) return panel.append(button('로그인하고 확인', login, 'btn'));
    const card = el('div', null, 'club-card');
    const c = club.card;
    card.append(
      el('strong', c ? 'HIPO   /   모의 주주 카드' : 'HIPO   /   팬 활동 카드'),
      el('h2', page.name),
      el(
        'p',
        c
          ? c.level + ' · ' + c.shares + '주 · 연속 ' + c.days + '일 보유'
          : '배지 ' + club.earned.length + '개 수집',
      ),
      el('small', c?.code || page.catalogCode || 'FAN'),
    );
    panel.append(card);
    if (!c)
      panel.append(
        el('p', '거래 중인 모의 종목을 보유하면 등급과 보유 일수가 주주 카드에 표시됩니다.', 'club-note'),
      );
    const badges = el('div', null, 'club-badges');
    for (const name of [
      '첫 관심',
      '첫 투표',
      '일곱 번의 응원',
      '예측 도전자',
      '퀴즈 정답자',
      '응원 메신저',
      '대화의 시작',
      '사진 기록가',
    ]) {
      const earned = club.earned.includes(name);
      badges.append(el('span', (earned ? '★  ' : '○  ') + name, earned ? 'won' : ''));
    }
    panel.append(
      el('h3', '활동 배지'),
      badges,
      el('p', '7일 투표, 퀴즈 정답, 승인된 사진 등 실제 참여 기록에 따라 표시됩니다.', 'club-note'),
    );
    return;
  }
  if (tab === 'news') {
    title('관련 뉴스', '최근 7일간 이름으로 검색된 외부 기사입니다. 동명이인 기사가 섞일 수 있습니다.');
    const refresh = async () => {
      const data = await read(path + '/news');
      title('관련 뉴스', '최근 7일 · 매일 첫 조회 시 갱신 · 동명이인 기사에 주의하세요.');
      if (data.unavailable) panel.append(el('p', '외부 뉴스를 가져오지 못했습니다.'));
      if (!data.items.length && !data.unavailable) panel.append(el('p', '현재 연결된 기사가 없습니다.'));
      for (const item of [...data.items, ...data.records]) {
        const block = el('article');
        block.append(
          el('small', item.source + ' · ' + item.date.slice(0, 10)),
          external(item.title, item.url),
        );
        panel.append(block);
      }
      if (data.checkedAt) panel.append(el('p', '최근 확인 ' + date(data.checkedAt) + ' KST', 'club-note'));
    };
    await refresh();
    const day = () => Math.floor((Date.now() + 32400000) / 86400000);
    let last = day();
    setInterval(() => {
      if (!document.hidden && day() !== last) {
        last = day();
        refresh().catch((e) => (status.textContent = e.message));
      }
    }, 60000);
    return;
  }
  if (tab === 'quiz' || tab === 'predict') {
    const quiz = tab === 'quiz';
    function render(data) {
      title(
        quiz ? '오늘의 인물 퀴즈' : '내일의 1위를 맞혀 보세요',
        data.date +
          ' · ' +
          (quiz
            ? (club.logged?'히포 프로필 기준 · 하루 한 번':'체험 문제 · 로그인 후 오늘의 XP 퀴즈에 참여할 수 있어요.')
            : '내일 팬 투표의 최다 득표 선택지를 예측하세요. 동점은 공동 1위이며 무투표는 무효입니다.'),
      );
      panel.append(el('h3', data.question));
      const options = el('div', null, 'club-options');
      let busy = false;
      data.options.forEach((answer, i) => {
        const label =
          (data.choice === i ? '내 선택 · ' : '') + (data.correct === i ? '정답 · ' : '') + answer;
        if (data.choice !== null)
          options.append(
            el('div', label, data.correct === i ? 'correct' : data.choice === i ? 'picked' : ''),
          );
        else
          options.append(
            button(label, async () => {
              if (busy) return;
              busy = true;
              try {
                const answer = { date: data.date, choice: i, version: data.version };
                const result =
                  quiz && !club.logged
                    ? await api(base + '/try-quiz', answer)
                    : await write(path + '/' + tab, answer);
                if (result) render(result);
              } finally {
                busy = false;
              }
            }),
          );
      });
      panel.append(options);
      if (data.choice !== null) {
        panel.append(
          el(
            'h3',
            quiz
              ? data.correct === data.choice
                ? '정답이에요!'
                : '정답을 확인해 보세요'
              : '예측을 저장했습니다.',
          ),
        );
        if (quiz) {
          if (!club.logged)
            panel.append(
              button(
                '로그인하고 결과 저장',
                () => {
                  sessionStorage.setItem(
                    'hipo.try.' + id,
                    JSON.stringify({ date: data.date, choice: data.choice, version: data.version }),
                  );
                  login();
                },
                'btn',
              ),
            );
          panel.append(
            external('프로필 출처 확인', data.source),
            button('결과 카드 저장', () =>
              window.fanImage(
                page.name + ' 퀴즈',
                data.date + ' · ' + (data.correct === data.choice ? '정답!' : '도전 완료'),
                location.href,
              ),
            ),
            link('내 미션 확인', '/?home=feed'),
          );
        } else panel.append(el('p', '내일 투표가 끝난 뒤 이곳에서 결과를 확인하세요.'));
        panel.append(link('내 카드와 배지', '/person/' + id + '?club=card'));
        if (quiz && club.access.predict === 'open')
          panel.append(link('내일의 투표 예측하기', '/person/' + id + '?club=predict', 'btn'));
        if (!quiz) panel.append(link('오늘의 투표 참여', '/app?person=' + id, 'btn'));
      }
      if (data.pending) panel.append(el('p', '오늘 집계 중인 내 예측 · ' + data.pending));
      for (const r of data.history || []) {
        const block = el('article');
        block.append(
          el('small', r.date + ' · ' + (r.winners.length ? (r.hit ? '적중' : '불일치') : '투표 없음')),
          el('h3', r.question),
          el('p', '내 선택 · ' + r.pick),
          el('p', '최다 득표 · ' + (r.winners.join(', ') || '없음')),
        );
        panel.append(block);
      }
    }
    let state = await read(path + '/' + tab);
    if (quiz && club.logged) {
      const key = 'hipo.try.' + id,
        raw = sessionStorage.getItem(key);
      if (raw) {
        sessionStorage.removeItem(key);
        const attempt = JSON.parse(raw);
        if (attempt.date === state.date && attempt.version === state.version){
          const trial=await write(base+'/save-trial',attempt);
          status.textContent='체험 기록 저장 · '+(trial.hit?'정답':'참여 완료')+' · 아래 회원 퀴즈에서 XP를 받을 수 있어요.';
        }
      }
    }
    render(state);
    return;
  }
  const chat = tab === 'chat',
    album = tab === 'album',
    review = tab === 'review';
  title(
    tabs[tab],
    review
      ? '사진과 신고된 글을 검토하세요. 본인 게시물은 직접 승인할 수 없습니다.'
      : album
        ? '직접 촬영하고 공개 동의를 받은 사진을 올려 주세요. 검수 후 공개됩니다.'
        : chat
          ? '팬들과 지금 대화해 보세요. 연락처나 개인정보는 쓰지 마세요.'
          : '인물에게 전하고 싶은 응원을 남겨 보세요.',
  );
  const list = el('div', null, chat ? 'club-chat' : album ? 'club-album' : 'club-list');
  list.setAttribute('aria-live', 'polite');
  const editor = el('div', null, 'club-editor');
  if (!review && !club.logged) editor.append(button('로그인하고 참여', login, 'btn'));
  if (!review && club.logged) {
    let pendingMessage;
    const input = el(chat ? 'input' : 'textarea');
    input.placeholder = album ? '사진 설명' : chat ? '메시지 입력' : '응원 메시지';
    input.setAttribute('aria-label', input.placeholder);
    input.maxLength = album ? 120 : chat ? 250 : 500;
    const file = el('input'),
      rights = el('input');
    file.type = 'file';
    file.accept = 'image/jpeg,image/png,image/webp';
    rights.type = 'checkbox';
    if (album) {
      const consent = el('label');
      consent.append(rights, document.createTextNode('사진의 게시 권한과 인물 공개 동의를 확인했습니다.'));
      editor.append(file, consent);
    }
    const submit = button(
      album ? '검수 요청' : chat ? '보내기' : '응원 남기기',
      async () => {
        if (!input.value.trim()) throw Error('내용을 입력해 주세요.');
        let result;
        if (album) {
          if (!rights.checked || !file.files[0] || file.files[0].size > 4194304)
            throw Error('공개 동의와 4MB 이하 사진을 확인하세요.');
          const body = new FormData();
          body.append('photo', file.files[0]);
          body.append('caption', input.value.trim());
          body.append('rights', 'yes');
          const res = await fetch(root + base + '/club-photo', {
            method: 'POST',
            headers: { Authorization: 'Bearer ' + token() },
            body,
          });
          result = await res.json();
          if (!res.ok) throw Error(result.error || '업로드를 완료하지 못했습니다.');
          file.value = '';
          rights.checked = false;
        } else {
          const text=input.value.trim();
          if(pendingMessage?.text!==text)pendingMessage={text,key:crypto.randomUUID()};
          result=await write(path+'/'+tab,pendingMessage);
          pendingMessage=null;
        }
        input.value = '';
        status.textContent = chat ? '' : result.message;
        await refresh(true);
      },
      'btn',
    );
    if (chat)
      input.onkeydown = (e) => {
        if (e.key === 'Enter' && !e.isComposing) submit.click();
      };
    editor.append(input, submit);
  }
  if (chat) panel.append(list, editor);
  else panel.append(editor, list);
  let request = 0,
    last = '';
  async function refresh(force = false) {
    const seq = ++request;
    let rows;
    try {
      ({ rows } = await read(path + '/' + tab));
    } catch (e) {
      if (seq === request) {
        list.replaceChildren();
        last = '';
        status.textContent = e.message;
      }
      return;
    }
    if (seq !== request) return;
    const key = rows.map((r) => r.id + r.kind).join('/');
    if (!force && key === last) return;
    last = key;
    const end = list.scrollHeight - list.scrollTop - list.clientHeight < 90;
    const scroll = list.scrollTop;
    list.replaceChildren();
    if (!rows.length)
      list.append(
        el(
          'p',
          review
            ? '검수할 항목이 없습니다.'
            : album
              ? '첫 사진을 기다리고 있어요.'
              : '첫 메시지를 남겨 보세요.',
          'club-note',
        ),
      );
    for (const row of chat ? rows.reverse() : rows) {
      const block = el('article', null, row.mine ? 'mine' : '');
      block.append(
        el('small', row.author + ' · ' + date(row.date) + (row.kind === 'pending' ? ' · 검수 중' : '')),
      );
      if (row.photo) {
        const img = el('img');
        img.alt = row.text;
        block.append(img);
        const observer = new IntersectionObserver((entries) => {
          if (entries.some((e) => e.isIntersecting)) {
            observer.disconnect();
            read(path + '/photo/' + row.id)
              .then((d) => (img.src = d.url))
              .catch(() => img.remove());
          }
        });
        observer.observe(img);
      }
      block.append(el('p', row.text));
      const act = async (action) => {
        let reason = '';
        if (action === 'report') {
          reason = prompt('신고 사유를 입력하세요.');
          if (!reason?.trim()) return;
        }
        if (action === 'remove' && !confirm('이 게시물을 삭제할까요?')) return;
        const result = await write(path + '/items/' + row.id, { action, reason });
        if (result) {
          status.textContent = result.message;
          await refresh(true);
        }
      };
      if (review && row.reason) block.append(el('p', '신고 사유 · ' + row.reason, 'club-note'));
      if (review && !row.mine) block.append(button('승인', () => act('approve')));
      if (club.manager || row.mine) block.append(button('삭제', () => act('remove'), 'club-minor'));
      else if (club.logged) block.append(button('신고', () => act('report'), 'club-minor'));
      list.append(block);
    }
    if (chat) list.scrollTop = end || force ? list.scrollHeight : scroll;
  }
  await refresh(true);
  if (chat) {
    const stream = new EventSource(root + people + '/ticker/stream/' + id);
    stream.onmessage = () => refresh();
    const interval = setInterval(() => {
      if (!document.hidden) refresh();
    }, 15000);
    window.addEventListener(
      'pagehide',
      () => {
        stream.close();
        clearInterval(interval);
      },
      { once: true },
    );
  }
};

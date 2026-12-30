'use strict';
(() => {
  const root = document.querySelector('[data-wiki]');
  if (!root) return;
  const slug = root.dataset.wiki,
    mount = document.getElementById('wikiMount'),
    base = 'https://hipo-backend.fly.dev/api/virtual/people/wiki/' + slug;
  const seeds = [...root.querySelectorAll('[data-seed]')];
  const extra = seeds[1].querySelector('.further').cloneNode(true);
  const types = {
    section: '문단',
    event: '활동 연표',
    media: '사진·영상',
    related: '관련 인물',
    lead: '소개',
  };
  const el = (tag, text, cls) => {
    const n = document.createElement(tag);
    if (text != null) n.textContent = text;
    if (cls) n.className = cls;
    return n;
  };
  const box = (...nodes) => {
    const n = el('div', null, 'wikiRow');
    n.append(...nodes);
    return n;
  };
  const btn = (title, fn, cls = 'wikiBtn') => {
    const b = el('button', title, cls);
    b.type = 'button';
    b.onclick = async () => {
      b.disabled = true;
      try {
        await fn();
      } catch (e) {
        feedback(e.message);
      } finally {
        b.disabled = false;
      }
    };
    return b;
  };
  const link = (text, url) => {
    const a = el('a', text);
    a.href = url;
    a.rel = 'noopener noreferrer nofollow';
    a.target = '_blank';
    return a;
  };
  const date = (t) => new Date(t).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', hour12: false });
  const token = () => localStorage.getItem('token');
  const status = el('p', null, 'wikiStatus');
  status.setAttribute('role', 'status');
  let state,
    mode = 'read',
    focusBlock,
    reportTarget,
    restoreVersion,
    draft;
  const initialSession = token();
  const guestDraft = 'hipo.edit.guest.' + slug;
  const transfer = 'hipo.edit.login';
  let storage = guestDraft;
  if (initialSession) {
    try {
      const owner = JSON.parse(localStorage.getItem('user') || 'null')?.id;
      if (!owner) throw Error('Missing account');
      storage = 'hipo.edit.user.' + encodeURIComponent(owner) + '.' + slug;
      if (sessionStorage.getItem(transfer) === guestDraft) {
        sessionStorage.removeItem(transfer);
        const raw = sessionStorage.getItem(guestDraft);
        if (raw && !sessionStorage.getItem(storage)) {
          sessionStorage.setItem(storage, raw);
          sessionStorage.removeItem(guestDraft);
        }
      }
    } catch {
      storage = null;
    }
  }
  function refreshAccount() {
    if (initialSession !== token()) {
      mount.replaceChildren();
      location.reload();
    }
  }
  window.addEventListener('storage', refreshAccount);
  window.addEventListener('pageshow', e => { if (e.persisted) refreshAccount(); });
  function feedback(msg) {
    status.textContent = msg;
    status.scrollIntoView({ block: 'nearest' });
  }
  function login() {
    if (!initialSession && mode === 'edit') sessionStorage.setItem(transfer, guestDraft);
    sessionStorage.setItem('hipo.wikiReturn', '/records/' + slug + '.html#contribute');
    location.assign('/app?target=login&return=wiki');
  }
  async function request(path = '', body) {
    if (initialSession !== token()) throw Error('계정이 변경되었습니다. 새로고침해주세요.');
    const headers = {};
    if (token()) headers.Authorization = 'Bearer ' + token();
    if (body) headers['Content-Type'] = 'application/json';
    const res = await fetch(base + path, {
      method: body ? 'POST' : 'GET',
      headers,
      body: body ? JSON.stringify(body) : undefined,
      cache: 'no-store',
      signal: AbortSignal.timeout(15000),
    });
    const data = await res.json();
    if (initialSession !== token()) throw Error('계정이 변경되었습니다. 새로고침해주세요.');
    if (!res.ok) {
      if (res.status === 401 && body) {
        login();
        return;
      }
      throw Error(data.error || '다시 시도해 주세요.');
    }
    return data;
  }
  function go(next, block = null) {
    mode = next;
    focusBlock = block;
    status.textContent = '';
    render();
    mount.scrollIntoView({ block: 'start' });
  }
  async function submit(path, data, next = 'review') {
    if (!state.member) return login();
    const result = await request('/' + path, data);
    if (!result) return;
    if (path === 'suggest') {
      if (storage) sessionStorage.removeItem(storage);
      draft = null;
      restoreVersion = null;
    }
    mode = next;
    focusBlock = null;
    status.textContent = '';
    await load();
    feedback(result.message);
  }
  function summary(b) {
    const node = el('div', null, 'wikiSummary');
    if (!b) {
      node.append(el('small', '새 자료'));
      return node;
    }
    node.append(el('strong', [b.date, b.category, b.title].filter(Boolean).join(' · ')), el('p', b.text));
    if (b.media) node.append(link('사진·영상 원문 ↗', b.media), el('p', b.rights));
    if (b.related) node.append(link('관련 인물 읽기', '/records/' + b.related + '.html'));
    if (b.source) node.append(link('출처 · ' + new URL(b.source).hostname + ' ↗', b.source));
    return node;
  }
  function compare(before, after) {
    const wrap = el('div', null, 'wikiDiff');
    for (const [label, b] of [
      ['변경 전', before],
      ['변경 후', after],
    ]) {
      const panel = summary(b);
      panel.prepend(el('small', label));
      wrap.append(panel);
    }
    return wrap;
  }
  function field(form, key, title, value = '', max = 100, type = 'text') {
    const l = el('label', title),
      input = el(type === 'textarea' ? 'textarea' : 'input');
    if (type !== 'textarea') input.type = type;
    if (type === 'url') {
      input.placeholder = 'https://';
      input.pattern = 'https://.+';
    }
    if (type === 'date') input.max = new Date(Date.now() + 32400000).toISOString().slice(0, 10);
    input.name = key;
    input.value = value || '';
    input.required = true;
    input.maxLength = max;
    l.append(input);
    form.append(l);
    return input;
  }
  function form(parent, caption, send) {
    const f = el('form'),
      b = el('button', caption, 'btn');
    b.type = 'submit';
    parent.append(f);
    f.onsubmit = async (e) => {
      e.preventDefault();
      if (b.disabled) return;
      b.disabled = true;
      try {
        await send(Object.fromEntries(new FormData(f)));
      } catch (err) {
        feedback(err.message);
      } finally {
        b.disabled = false;
      }
    };
    return [f, b];
  }
  function edit(target, kind) {
    if (state.locked) return feedback('보호 중인 문서예요. 토론을 이용해 주세요.');
    draft = null;
    restoreVersion = null;
    go('edit', target || { type: kind });
  }
  function editForm(body) {
    const old = focusBlock,
      kind = old?.type;
    const data = draft?.data || old || {};
    body.append(el('h2', restoreVersion ? '이전 판 복구 제안' : types[kind] + (old?.id ? ' 수정' : ' 추가')));
    const [f, send] = form(body, state.member ? '심사 요청' : '로그인 후 심사 요청', async (values) => {
      remember();
      if (!state.member && !saved) return;
      if (!state.member) return login();
      if (!preview.childElementCount) return feedback('변경 비교를 먼저 확인해 주세요.');
      await submit('suggest', {
        ...values,
        type: kind,
        version: state.version,
        blockId: old?.id,
        restoreVersion: restoreVersion || undefined,
      });
    });
    if (!restoreVersion) {
      if (kind !== 'lead' && kind !== 'related')
        field(f, 'title', kind === 'event' ? '작품 또는 활동명' : '제목', data.title);
      if (kind === 'event') {
        field(f, 'date', '활동일', data.date, 10, 'date');
        field(f, 'category', '유형 · 예시  디지털 싱글', data.category, 40);
      }
      if (kind === 'related') {
        const l = el('label', '연결할 인물'),
          select = el('select');
        select.name = 'related';
        for (const who of Object.keys(registry)) if (who !== slug) select.add(new Option(registry[who], who));
        if (data.related) select.value = data.related;
        l.append(select);
        f.append(l);
      }
      field(f, 'text', kind === 'related' ? '관련된 이유' : '본문', data.text, 2400, 'textarea');
      field(f, 'source', '공개 출처 주소', data.source, 500, 'url');
      if (kind === 'media') {
        field(f, 'media', '사진 또는 영상 원문 주소', data.media, 500, 'url');
        field(f, 'rights', '저작자와 이용 권한 또는 라이선스', data.rights, 200);
      }
    } else
      f.append(
        el('p', '현재 ' + state.version + '판을 ' + restoreVersion + '판의 내용으로 복구하도록 요청합니다.'),
      );
    field(f, 'reason', '수정 이유', data.reason, 200);
    const preview = el('div');
    let saved = false;
    function remember() {
      saved = false;
      const data = Object.fromEntries(new FormData(f));
      if (kind === 'related') data.title = registry[data.related];
      try {
        if (!storage || initialSession !== token()) throw Error('Draft storage unavailable');
        sessionStorage.setItem(
          storage,
          JSON.stringify({ version: state.version, blockId: old?.id, kind, restoreVersion, data }),
        );
        saved = true;
      } catch {
        feedback('이 계정의 초안을 저장할 수 없어요. 화면을 떠나기 전에 복사해주세요.');
      }
      return data;
    }
    f.oninput = () => {
      preview.replaceChildren();
      remember();
    };
    const see = btn('변경 비교', async () => {
      if (!f.reportValidity()) return;
      const values = remember();
      if (restoreVersion) {
        const prior = await request('?version=' + restoreVersion);
        preview.replaceChildren(diffVersions(state.blocks, prior.blocks));
      } else preview.replaceChildren(compare(old?.id ? old : null, values));
    });
    f.append(
      el('small', '출처를 확인할 수 있는 공개 활동만 적어 주세요. 연락처와 사생활 정보는 제외해 주세요.'),
      box(
        see,
        send,
        btn('취소', () => go('read')),
      ),
      preview,
    );
    if (!state.member) f.append(el('p', '로그인하면 이 탭에서 제안을 이어 쓸 수 있어요.'));
  }
  function diffVersions(a, b) {
    const list = el('div');
    for (const id of new Set([...a, ...b].map((x) => x.id))) {
      const old = a.find((x) => x.id === id),
        now = b.find((x) => x.id === id);
      if (JSON.stringify(old) !== JSON.stringify(now)) {
        const row = compare(old, now);
        if (!now) row.lastChild.replaceChildren(el('b', '복구 시 제외되는 자료'));
        list.append(row);
      }
    }
    if (!list.children.length) list.append(el('p', '현재 판과 같습니다.'));
    return list;
  }
  function read(body) {
    const lead = state.blocks.find((b) => b.id === 'lead');
    const controls = box(
      btn('소개 수정', () => edit(lead)),
      link('소개 출처 ↗', lead.source),
    );
    if (state.locked) controls.firstChild.remove();
    body.append(controls);
    if (!state.locked) {
      const adds = box(
        ...['section', 'event', 'media', 'related'].map((k) => btn('＋ ' + types[k], () => edit(null, k))),
      );
      body.append(adds);
    }
    const events = state.blocks
      .filter((b) => b.type === 'event')
      .sort((a, b) => a.date.localeCompare(b.date));
    body.append(el('h2', '활동 연표'));
    const timeline = el('ol', null, 'trail');
    events.forEach((b, i) => {
      const li = el('li');
      if (i)
        li.append(
          el('span', (Date.parse(b.date) - Date.parse(events[i - 1].date)) / 86400000 + '일 뒤', 'gap'),
        );
      li.append(
        el('time', b.date),
        el('h3', b.title),
        el('b', b.category),
        el('p', b.text),
        link('활동 출처 ↗', b.source),
      );
      if (!state.locked) li.append(btn('이 활동 수정', () => edit(b)));
      timeline.append(li);
    });
    body.append(timeline);
    for (const b of state.blocks.filter((b) => !['lead', 'event'].includes(b.type))) {
      const section = summary(b);
      section.classList.add('wikiSection');
      if (!state.locked) section.append(btn('문단 편집', () => edit(b)));
      body.append(section);
    }
    body.append(extra.cloneNode(true));
    if (state.pageId && state.marketOpen) {
      const market = el('section');
      market.id = 'market';
      market.append(el('h2', '시세 · 주주 소식 · 종목 토론'));
      const frame = el('iframe');
      frame.loading = 'lazy';
      frame.title = '인물 마켓';
      frame.src = '/person/' + state.pageId + '?embedded=1';
      market.append(frame, link('전체 화면에서 열기', '/person/' + state.pageId + '?embedded=1'));
      body.append(market);
    } else if (!state.pageId) {
      const register = el('a', '인물 사전 등록 제안 →');
      register.href = '/write?name=' + encodeURIComponent(registry[slug]);
      body.append(
        el('p', '연결된 거래 종목이 없습니다. 이미 등록된 인물이 있다면 토론에 해당 주소를 남겨 주세요.'),
        register,
      );
    }
  }

  const registry = JSON.parse(root.dataset.names);
  const originTime = root.querySelector('.recHero small').textContent;
  function historyPanel(body) {
    body.append(el('h2', '기여자 순위'));
    if (!state.ranking.length) body.append(el('p', '승인된 편집부터 기록됩니다.'));
    state.ranking.forEach((r, i) =>
      body.append(
        el('p', i + 1 + '위　@' + r.author + ' · ' + r.count + '건' + (r.count >= 3 ? ' · 핵심 기여자' : '')),
      ),
    );
    body.append(el('h2', '편집 역사'));
    for (const r of [...state.history, { version: 1, author: 'HIPO', reason: '최초 편집 기록' }]) {
      const row = el('section', null, 'wikiSection'),
        details = el('div');
      row.append(
        el(
          'strong',
          r.version +
            '판 · ' +
            r.author +
            ({ primary: ' · 공식·원자료', secondary: ' · 보도·2차 자료', unclear: ' · 출처 확인 필요' }[
              r.sourceRating
            ] || '') +
            (r.holder ? ' · 편집 당시 보유자' : ''),
        ),
        el('small', r.date ? date(r.date) : '최초 원고'),
        el(
          'p',
          r.reason + (r.xp ? ' · ' + r.xp + ' XP' : '') + (r.reward ? ' · ' + r.reward + ' 가상 PO' : ''),
        ),
      );
      row.append(
        btn('판 보기', async () => {
          const d = await request('?version=' + r.version);
          details.replaceChildren(...d.blocks.map(summary));
        }),
      );
      if (r.version > 1)
        row.append(
          btn('변경 비교', async () => {
            if (r.restoreVersion) {
              const prev = await request('?version=' + (r.version - 1)),
                now = await request('?version=' + r.version);
              details.replaceChildren(diffVersions(prev.blocks, now.blocks));
            } else details.replaceChildren(compare(r.before, r.after));
          }),
        );
      if (!state.locked && r.version < state.version)
        row.append(
          btn('이 판으로 복구 제안', () => {
            restoreVersion = r.version;
            draft = null;
            go('edit');
          }),
        );
      row.append(details);
      body.append(row);
    }
  }
  function discuss(body) {
    const report = mode === 'report';
    body.append(el('h2', report ? '신고하기' : '편집 토론'));
    const [f, b] = form(body, state.member ? (report ? '신고 접수' : '의견 등록') : '로그인', (values) =>
      submit(
        'discuss',
        { ...values, kind: report ? 'report' : 'talk', target: reportTarget },
        report ? 'review' : 'talk',
      ),
    );
    field(
      f,
      'text',
      report ? '신고 이유' : '수정하고 싶은 내용과 근거',
      '',
      '' + (report ? 500 : 1200),
      'textarea',
    );
    f.append(b);
    if (!report)
      for (const c of state.comments) {
        const row = el('section', null, 'wikiSection');
        row.append(
          el('b', c.author),
          el('small', date(c.date)),
          el('p', c.text),
          btn('신고', () => {
            reportTarget = c.id;
            go('report');
          }),
        );
        if (c.mine || state.admin)
          row.append(
            btn('삭제', () => {
              if (confirm('이 의견을 삭제할까요?')) return submit('remove', { id: c.id }, 'talk');
            }),
          );
        body.append(row);
      }
  }
  function review(body) {
    body.append(el('h2', state.admin ? '심사 대기' : '내 검토 요청'));
    if (!state.member) {
      body.append(btn('로그인', login));
      return;
    }
    if (!state.queue.length)
      body.append(el('p', '대기 중인 요청이 없어요. 승인된 내용은 편집 역사에서 확인하세요.'));
    for (const q of state.queue) {
      const row = el('section', null, 'wikiSection'),
        d = q.data;
      row.append(
        el('b', q.author + ' · ' + (q.state === 'pending' ? '검토 중' : '반려')),
        el('p', d.reason || d.text),
      );
      if (q.kind === 'report')
        row.append(
          el('p', d.target ? '승인 시 토론 숨김 · ' + d.comment : '승인 시 문서 게시와 연결 종목 거래 중단'),
        );
      else if (d.restoreVersion)
        row.append(el('b', d.restoreVersion + '판 복구'), diffVersions(state.blocks, d.restore));
      else row.append(compare(d.before, d.after));
      if (q.note) row.append(el('p', q.note));
      if (q.kind === 'edit' && q.base !== state.version)
        row.append(el('p', '기준 판이 달라 반려 후 최신 판에서 다시 제안해야 합니다.'));
      if (state.admin && !q.mine) {
        const result = el('input');
        result.placeholder = '심사 사유';
        result.maxLength = 250;
        const reward = el('input');
        reward.type = 'checkbox';
        const label = el('label');
        label.append(reward, ' 유용한 기여로 선정 · 10 XP (하루 1회)');
        const rating = el('select');
        for (const [value, text] of [
          ['', '출처 평가 보류'],
          ['primary', '공식·원자료'],
          ['secondary', '보도·2차 자료'],
          ['unclear', '출처 추가 확인 필요'],
        ]) {
          const option = el('option', text);
          option.value = value;
          rating.append(option);
        }
        if (q.kind === 'edit') row.append(rating);
        if (d.holder) row.append(el('p', '제안 당시 보유자'));
        if (q.activity?.length) {
          row.append(el('b', '제안 24시간 전부터 최근 거래 최대 20건'));
          for (const t of q.activity)
            row.append(el('p', date(t.at) + ' · ' + t.side + ' ' + t.quantity + '주 × ' + t.price + ' PO'));
        }
        const review = el('input');
        review.type = 'checkbox';
        if (q.kind === 'edit') row.append(box(review, el('span', '편집 전후 거래 내역 검토 완료')));
        const decide = (approve) =>
          submit('moderate', {
            id: q.id,
            approve,
            sourceRating: rating.value,
            tradeReviewed: review.checked,
            note: result.value,
            reward: reward.checked,
          });
        row.append(result);
        if (q.kind === 'edit' && !d.restoreVersion) row.append(label);
        const buttons = box(btn('반려', () => decide(false)));
        if (q.kind === 'report' || (!state.locked && q.base === state.version))
          buttons.append(btn('승인', () => decide(true), 'btn'));
        row.append(buttons);
      }
      body.append(row);
    }
    if (state.admin) {
      body.append(el('h2', '문서 관리'));
      const [f, b] = form(body, '설정 저장', (v) =>
        submit('policy', { pageId: v.page.trim(), handle: v.handle.trim(), locked: lock.checked }),
      );
      const lock = el('input');
      lock.type = 'checkbox';
      lock.checked = state.locked;
      const l = el('label');
      l.append(lock, ' 문서 보호');
      f.append(l);
      const page = field(f, 'page', '동일인 확인을 마친 공개 인물 ID', state.pageId);
      page.required = false;
      field(f, 'handle', '공식 채널 주소 대조', '').required = false;
      f.append(el('small', '연결을 해제하려면 비워 두세요. 공식 채널과 활동명이 일치하는지 확인하세요.'), b);
    }
  }
  function fanPanel() {
    const f = state.fans;
    const card = el('section', null, 'paper wikiFans');
    if (!state.marketOpen) card.id = 'market';
    const art = el('img');
    art.src = '/clay/people.png';
    art.alt = '';
    const title = state.marketOpen
      ? '공식 참여 중'
      : state.verified
        ? '본인 인증 완료 · 계약 확인 전'
        : '팬이 만드는 인물 기록';
    card.append(
      art,
      el('h2', title),
      el('p', '관심 ' + f.interests + '명 · 공식 참여 요청 ' + f.requests + '명'),
    );
    if (state.catalogCode) {
      card.append(el('b', state.catalogCode + ' · ' + state.catalogJob));
      if (!state.marketOpen) card.append(
        el('p', '거래 대기 · 본인 인증과 계약 확인, 발행 심사 후 단일가 거래를 시작해요.'),
        link('모의 발행 수요 확인', '/app?person=' + state.pageId),
      );
    }
    if (state.pageId) card.append(link('팬 공간 · 퀴즈와 채팅', '/person/' + state.pageId + '?club=quiz'));
    if (f.early) card.append(el('b', '초기 팬 · 인증 전 참여'));
    if (!state.marketOpen)
      card.append(
        el(
          'small',
          state.verified
            ? '계약 확인 후 모의 마켓이 열려요.'
            : ({sent:'공식 초대 전달 완료',reviewing:'운영자 확인 중',declined:'공식 참여 거절'})[state.outreach]||'초대 요청 집계 중 · 자동으로 발송되지 않습니다.',
        ),
      );
    const actions = box(
      btn(f.following ? '관심 해제' : '관심 등록', () =>
        submit('fans', { kind: 'interest', enabled: !f.following }, mode),
      ),
    );
    if (!state.verified)
      actions.append(
        btn(f.requested ? '참여 요청 취소' : '공식 참여 요청', () =>
          submit('fans', { kind: 'invite', enabled: !f.requested }, mode),
        ),
      );
    actions.append(
      btn('공유', async () => {
        const url = location.origin + location.pathname;
        const text =
          document.querySelector('h1').textContent +
          ' · 관심 ' +
          f.interests +
          '명 · 공식 참여 요청 ' +
          f.requests +
          '명';
        if (navigator.share) await navigator.share({ text, url });
        else {
          await navigator.clipboard.writeText(text + ' ' + url);
          feedback('공유 문구를 복사했어요.');
        }
      }),
    );
    if (!state.verified)
      actions.append(
        link(
          state.pageId ? '본인 인증 안내' : '본인이신가요? 인물 등록',
          state.pageId ? '/app?person=' + state.pageId : '/write?name=' + encodeURIComponent(registry[slug]),
        ),
      );
    card.append(actions);
    return card;
  }
  function render() {
    const toolbar = el('section', null, 'paper wikiTools');
    toolbar.id = 'contribute';
    const nav = box();
    for (const [key, title] of [
      ['read', '자료 추가'],
      ['history', '편집 역사'],
      ['talk', '토론'],
      ['review', state.admin ? '심사 관리' : '내 요청'],
      ['report', '신고'],
    ]) {
      const b = btn(title, () => {
        reportTarget = null;
        go(key);
      });
      b.setAttribute('aria-pressed', mode === key);
      nav.append(b);
    }
    toolbar.append(
      el(
        'b',
        state.version +
          '판 · 기여자 ' +
          state.ranking.length +
          '명' +
          (state.locked ? ' · 편집 보호 중' : ''),
      ),
      nav,
      status,
    );
    const body = el('div', null, 'paper wikiBody');
    if (mode === 'edit') editForm(body);
    else if (mode === 'history') historyPanel(body);
    else if (mode === 'report' || mode === 'talk') discuss(body);
    else if (mode === 'review') review(body);
    else read(body);
    mount.replaceChildren(toolbar, ...(state.fans && mode === 'read' ? [fanPanel()] : []), body);
  }
  async function load() {
    state = await request();
    if (!state || !state.blocks?.length || state.version < Number(root.dataset.version))
      throw Error('자료를 갱신하지 못했습니다.');
    if (location.hash === '#contribute' && !mount.children.length) {
      try {
        if (storage) draft = JSON.parse(sessionStorage.getItem(storage));
      } catch {}
      if (draft && !state.locked && draft.version === state.version) {
        restoreVersion = draft.restoreVersion;
        focusBlock = state.blocks.find((b) => b.id === draft.blockId) || { type: draft.kind };
        mode = 'edit';
      } else if (draft) status.textContent = '기준 판이 변경되었거나 문서가 보호되어 최신 내용을 표시합니다.';
    }
    render();
    if (state.history.length)
      root.querySelector('.recHero small').textContent =
        originTime + ' · 최종 편집 ' + date(state.history[0].date);
    root.querySelector('.recHero p').textContent = state.blocks.find((b) => b.type === 'lead').text;
    for (const n of seeds) n.hidden = true;
    if (['#contribute', '#market'].includes(location.hash))
      document.querySelector(location.hash)?.scrollIntoView();
  }
  function retry() {
    load().catch(() => mount.replaceChildren(btn('공동 편집 연결 다시 시도', retry)));
  }
  retry();
})();

'use strict';
window.openHolderUpdates = async function ({ box, row, action, login }) {
  document.title = '주주 소식 · HIPO';
  const intro = box(
    '주주 소식',
    '인물이 직접 올린 근황과 영상, 질문에 달린 공식 답글을 모아 봅니다.',
    'hu-top',
  );
  const session = token();
  if (!session) {
    intro.append(action('로그인하고 내 소식 보기', login, 'fh-active'));
    return;
  }
  const { rooms } = await api(people + '/home/holders', null, true);
  const page = params.get('personId');
  const current =
    rooms.find((r) => r.id === page) || (!page && rooms.find((r) => r.open)) || (!page && rooms[0]);
  const href = (id) => '/?home=holders&personId=' + id;
  const channels = row(
    ...rooms.map((r) =>
      link(r.name + (r.owner ? ' · 운영' : ''), href(r.id), r === current ? 'fh-active' : 'fh-link'),
    ),
  );
  intro.append(channels);
  if (!current) {
    intro.append(
      el(
        'p',
        page
          ? '해당 인물의 주주 또는 운영자만 볼 수 있어요.'
          : '현재 보유하거나 운영 중인 승인 종목이 없습니다.',
      ),
      link('인물 사전으로', '/'),
    );
    return;
  }
  intro.querySelector('p')?.remove();
  const path = people + '/' + current.id;
  const studio = await api(path + '/studio?holders=1', null, true);
  const { viewer: v, policy, feed } = studio;
  const open = studio.trading && policy.lounge !== 'off';
  const title = v.owner
    ? '크리에이터 · ' + studio.analytics.holders + '명 보유'
    : v.level + ' · ' + v.shares + '주 · 연속 ' + v.days + '일';
  const panel = box(current.name, title);
  if (!v.owner)
    panel.append(
      action(v.following ? '관심 등록·소식 알림 해제' : '관심 등록하고 새 소식 알림 받기', async () => {
        await api(path + '/follow', {}, true);
        location.reload();
      }),
    );
  const manage = link('등급·혜택 관리', '/app?person=' + current.id + '&tab=studio');
  const levels = policy.tiers;
  const threshold = (k) => (k.startsWith('tier') ? levels[Number(k.slice(-1))].minimum : 0);
  const requirement = threshold(policy.lounge);
  if (v.owner) {
    panel.append(
      row(
        manage,
        action(open ? '라운지 닫기' : '주주 라운지 열기', async () => {
          if (
            !confirm(
              open
                ? '모든 주주 전용 글과 미디어를 닫을까요?'
                : '1주 이상 보유한 주주에게 라운지를 열까요? 기존 글의 추가 조건도 적용됩니다.',
            )
          )
            return;
          await api(
            path + '/studio-policy',
            { ...policy, lounge: open ? 'off' : 'tier0', ...(open ? {} : { loungeDays: 0, match: 'all' }) },
            true,
          );
          location.reload();
        }),
      ),
    );
  }
  if (!open) {
    panel.append(el('p', '현재 주주 라운지가 닫혀 있습니다.'));
    return;
  }
  const duration = policy.loungeDays;
  panel.append(
    el(
      'small',
      '라운지 입장 · ' +
        requirement +
        '주 이상' +
        (duration ? (policy.match === 'any' ? ' 또는 ' : ' 그리고 ') + duration + '일 보유' : '') +
        ' · 글마다 추가 조건이 있을 수 있어요.',
    ),
  );
  if (
    !v.owner &&
    !(
      v.shares &&
      (duration && policy.match === 'any'
        ? v.shares >= requirement || v.days >= duration
        : v.shares >= requirement && v.days >= duration)
    )
  ) {
    panel.append(el('p', '아직 입장 조건을 충족하지 않았어요.'));
    return;
  }
  const scope = policy.features.post;
  if (v.owner && scope === 'off')
    panel.append(el('p', '등급·혜택 관리에서 글·미디어 기능을 먼저 열어주세요.'));
  if (v.owner && scope !== 'off') {
    const editor = box(
      '주주에게만 쓰기',
      '제목 없이 근황 한 줄이나 촬영한 영상만 올려도 됩니다.',
      'hu-write',
    );
    const content = el('textarea');
    content.placeholder = '오늘은 어떤 일이 있었나요?';
    content.maxLength = 5000;
    const heading = el('input');
    heading.placeholder = '제목이나 소식 이름 · 선택';
    heading.maxLength = 100;
    const category = el('select');
    category.setAttribute('aria-label', '소식 종류');
    for (const name of ['근황', '주주 뉴스', '비하인드', '영상 편지']) category.add(new Option(name, name));
    const level = el('select');
    level.setAttribute('aria-label', '열람 등급');
    for (const tier of levels.filter((t) => t.minimum >= threshold(scope)))
      level.add(
        new Option(
          (tier.minimum === 1 ? '전체 주주' : tier.name + ' 이상') + ' · ' + tier.minimum + '주부터',
          tier.minimum,
        ),
      );
    const days = el('input');
    days.type = 'number';
    days.min = '0';
    days.max = '5000';
    days.value = '0';
    days.setAttribute('aria-label', '추가 연속 보유 일수');
    const upload = el('input');
    upload.type = 'file';
    upload.accept = 'image/jpeg,image/png,video/mp4,video/webm';
    upload.hidden = true;
    const camera = el('input');
    camera.type = 'file';
    camera.accept = 'video/mp4,video/webm';
    camera.setAttribute('capture', 'user');
    camera.hidden = true;
    const note = el('small', '사진·영상 1개 · 최대 16MB');
    let file = null;
    for (const input of [upload, camera])
      input.onchange = () => {
        if (!input.files.length) return;
        file = input.files[0];
        input.value = '';
        if (
          file.size > 16777216 ||
          !['image/jpeg', 'image/png', 'video/mp4', 'video/webm'].includes(file.type)
        ) {
          file = null;
          note.textContent = '16MB 이하의 JPG, PNG, MP4, WebM 파일을 선택하세요.';
          return;
        }
        note.textContent = file.name + ' · ' + (file.size / 1048576).toFixed(1) + 'MB';
      };
    const audience = el('p');
    const preview = () => {
      audience.textContent =
        '🔒 ' +
        level.selectedOptions[0].text +
        ' · 라운지 입장 조건 적용' +
        (Number(days.value) > 0 ? ' · ' + days.value + '일 이상' : '') +
        (scope === 'following' ? ' · 관심 등록 필수' : '');
    };
    level.onchange = days.oninput = preview;
    preview();
    const publish = action(
      '주주에게 게시',
      async () => {
        if (!content.value.trim() && !file) throw Error('글이나 사진·영상을 추가하세요.');
        if (!days.checkValidity()) throw Error('보유 일수는 0~5,000 사이 정수입니다.');
        if (token() !== session) return location.reload();
        const payload = {
          kind: 'post',
          holderOnly: true,
          revision: policy.revision,
          title: heading.value.trim() || category.value,
          body: content.value.trim(),
          minimum: Number(level.value),
          days: Number(days.value),
        };
        if (file) {
          const form = new FormData();
          for (const [key, value] of Object.entries(payload)) form.append(key, String(value));
          form.append('asset', file);
          const res = await fetch(root + path + '/upload', {
            method: 'POST',
            headers: { Authorization: 'Bearer ' + session },
            body: form,
          });
          if (!res.ok) throw Error((await res.json()).error || '업로드하지 못했어요.');
        } else await api(path + '/stories', payload, true);
        history.replaceState(null, '', href(current.id) + '#updates');
        location.reload();
      },
      'fh-active',
    );
    editor.append(
      row(category, heading),
      content,
      upload,
      camera,
      row(
        action('사진·영상 선택', () => upload.click()),
        action('영상 촬영', () => camera.click()),
        action('첨부 해제', () => {
          file = null;
          note.textContent = '첨부 없음';
        }),
      ),
      note,
      el('h3', '누가 볼 수 있나요?'),
      row(level, el('span', '추가 보유 일수'), days),
      audience,
      publish,
    );
  }
  const updates = box('소식 피드', null, 'hu-feed');
  updates.id = 'updates';
  const controls = row(action('새로고침', () => location.reload()));
  updates.append(controls);
  if (!feed.length) updates.append(el('p', '지금 볼 수 있는 주주 소식이 없어요.'));
  const urls = new Set();
  function release() {
    urls.forEach((url) => URL.revokeObjectURL(url));
    urls.clear();
    updates.replaceChildren();
  }
  window.addEventListener('pagehide', release);
  window.addEventListener('pageshow', (e) => {
    if (e.persisted) location.reload();
  });
  window.addEventListener('storage', () => {
    if (token() !== session) {
      release();
      location.reload();
    }
  });
  const list = el('div');
  updates.append(list);
  const render = (item) => {
    const post = el('article');
    post.id = 'update-' + item.id;
    const run = async (kind, data = {}) => {
      await api(path + '/stories/' + item.id, { kind, ...data }, true);
      const latest = await api(path + '/studio?holders=1', null, true);
      const updated = latest.feed.find((t) => t.id === item.id);
      if (updated) post.replaceWith(render(updated));
      else post.remove();
    };
    post.append(
      el(
        'small',
        current.name +
          ' · ' +
          new Date(item.createdAt).toLocaleString('ko-KR') +
          ' · 🔒 ' +
          item.minimum +
          '주 이상' +
          (item.days ? ' · ' + item.days + '일' : '') +
          (item.followers ? ' · 관심 팬' : ''),
      ),
      el('h3', item.title),
    );
    if (['goods', 'live'].includes(item.kind)) post.append(external('공식 링크 열기', item.body));
    else if (item.body) post.append(el('p', item.body, 'hu-text'));
    if (item.mime) {
      const type = item.mime.split('/')[0];
      post.append(
        action(type === 'video' ? '영상 보기' : type === 'image' ? '사진 보기' : '음성 듣기', async (b) => {
          const { ticket } = await api(path + '/media/' + item.id, null, true);
          const response = await fetch(
            root + path + '/file/' + item.id + '?ticket=' + encodeURIComponent(ticket),
            { headers: { Authorization: 'Bearer ' + session }, cache: 'no-store' },
          );
          if (!response.ok || session !== token()) throw Error('현재 열람할 수 없는 파일입니다.');
          const player = el(type === 'image' ? 'img' : type);
          const url = URL.createObjectURL(await response.blob());
          urls.add(url);
          player.src = url;
          player.alt = item.title;
          player.controls = true;
          player.playsInline = true;
          player.setAttribute('controlslist', 'nodownload');
          b.replaceWith(player);
        }),
      );
    }
    if (item.kind !== 'post')
      post.append(link('투표·이벤트 참여', '/app?person=' + current.id + '&tab=holders'));
    const edit = row(
      action((item.liked ? '♥ ' : '♡ ') + item.hearts, () => run('heart', { enabled: !item.liked })),
      el('small', '댓글 ' + item.comments.length),
    );
    if (v.owner)
      edit.append(
        action('게시물 삭제', () => confirm('첨부 파일과 함께 게시물을 삭제할까요?') && run('hide')),
      );
    post.append(edit);
    function form(parent) {
      const field = el('input');
      field.placeholder = parent ? '답글 쓰기' : '댓글이나 질문 남기기';
      field.maxLength = 400;
      return row(
        field,
        action('등록', () => run(parent ? 'reply' : 'comment', { parent, text: field.value.trim() })),
      );
    }
    function comment(c, child) {
      const group = el('div', null, child ? 'hu-reply' : 'hu-comment');
      group.append(
        el('strong', c.official ? '공식 답변' : c.mine ? '나' : '주주'),
        el('p', c.text, 'hu-text'),
      );
      if (v.owner || c.mine)
        group.append(
          action('삭제', () => confirm('답글도 함께 삭제됩니다. 계속할까요?') && run('remove', { id: c.id })),
        );
      if (!child) {
        if (item.commentsEnabled)
          group.append(
            action('답글', (b) => {
              const f = form(c.id);
              b.replaceWith(f);
              f.firstChild.focus();
            }),
          );
        for (const r of c.replies) group.append(comment(r, true));
      }
      return group;
    }
    for (const c of item.comments) post.append(comment(c, false));
    if (item.commentsEnabled) post.append(form());
    return post;
  };
  for (const [name, test] of [
    ['전체', () => true],
    ['영상', (x) => x.mime?.startsWith('video/')],
    ['사진', (x) => x.mime?.startsWith('image/')],
    ['공식 답변', (x) => x.comments.some((c) => c.official || c.replies.some((r) => r.official))],
  ]) {
    controls.append(
      action(name, async (b) => {
        const fresh = await api(path + '/studio?holders=1', null, true);
        for (const btn of controls.children) btn.classList.toggle('fh-active', btn === b);
        const posts = fresh.feed.filter(test);
        list.replaceChildren(...posts.map(render));
        if (!posts.length) list.append(el('p', '해당 소식이 없어요.'));
      }),
    );
  }
  list.append(...feed.map(render));
  if (location.hash === '#updates') updates.scrollIntoView();
};

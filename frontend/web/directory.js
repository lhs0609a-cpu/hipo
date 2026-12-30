'use strict';
const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const writing = location.pathname.replace(/\/$/, '') === '/write';
const stockMode = location.pathname.startsWith('/stock/');
const id = writing
  ? params.get('edit')
  : params.get('person') || location.pathname.match(/^\/(?:person|stock)\/([^/]+)\/?$/)?.[1];
const validId = (value) => /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(value);
const root = 'https://hipo-backend.fly.dev/api';
const people = '/virtual/people';
const fields = {
  name: ['이름 또는 활동명', 80, '공식 채널에서 사용하는 이름'],
  job: ['활동 분야', 60, '예시　싱어송라이터, 영상 제작자'],
  handle: ['공식 채널 주소', 255, 'https://'],
  bio: ['소개와 주요 활동', 1200, '공개적으로 확인할 수 있는 활동을 직접 작성해 주세요.'],
  source: ['확인 가능한 출처', 500, 'https://'],
  agency: ['소속사'],
  debut: ['데뷔와 초기 활동'],
  works: ['대표 작품'],
  awards: ['수상 경력'],
  schedule: ['공개 일정'],
  related: ['관련 인물', 600, '예시　협업 · 활동명 (한 줄에 한 명)'],
};
function el(tag, text, cls, href) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (cls) node.className = cls;
  if (href) node.href = href;
  return node;
}
const link = (text, path, cls = 'sub') => el('a', text, cls, path);
function external(text, address) {
  try {
    const u = new URL(address);
    if (u.protocol === 'https:') {
      const a = link(text, u.href);
      a.target = '_blank';
      a.rel = 'noopener noreferrer nofollow';
      return a;
    }
  } catch {}
  return el('span', '');
}
function token() {
  return localStorage.getItem('token');
}
const initialSession = token();
function refreshAccount() {
  if (initialSession !== token()) {
    document.body.hidden = true;
    location.reload();
  }
}
window.addEventListener('storage', refreshAccount);
window.addEventListener('pageshow', e => { if (e.persisted) refreshAccount(); });
function resumeAfterLogin(intent) {
  sessionStorage.setItem('hipo.resume', JSON.stringify({ id, intent, until: Date.now() + 900000 }));
  location.assign('/app?target=login&return=person');
}
async function api(path, body, privateRequest = false, method = body ? 'POST' : 'GET') {
  const headers = {};
  if (body) headers['Content-Type'] = 'application/json';
  if (privateRequest && token()) headers.Authorization = 'Bearer ' + token();
  const response = await fetch(root + path, {
    method,
    cache: 'no-store',
    headers,
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(18000),
  });
  const data = await response.json().catch(() => ({}));
  if (headers.Authorization && headers.Authorization !== 'Bearer ' + token())
    throw Error('계정이 변경되었습니다. 현재 계정으로 다시 시도해주세요.');
  const expired = response.status === 401 || (response.status === 403 &&
    (['TOKEN_EXPIRED', 'INVALID_TOKEN', 'ACCOUNT_RESTRICTED'].includes(data.code) ||
     ['토큰이 만료되었습니다', '유효하지 않은 토큰입니다', '이용이 제한된 계정입니다.'].includes(data.error)));
  const signIn = expired && headers.Authorization && headers.Authorization === 'Bearer ' + token();
  if (signIn) {
    localStorage.removeItem('token');
    localStorage.removeItem('user');
  }
  if (!response.ok)
    throw Object.assign(new Error(data.error || data.message || '요청을 완료하지 못했어요.'), {
      status: response.status, signIn,
    });
  return data;
}
// Keep the original entry point stable even when the author corrects the name.
const seedName = writing && !id ? (params.get('name') || '').trim().slice(0, 80) : '';
const draftTarget = id || (seedName ? 'new.' + seedName : 'new');
const guestDraft = 'hipo.draft.guest.' + draftTarget;
const transferKey = 'hipo.draft.login';
function resolveDraft() {
  if (!initialSession) return guestDraft;
  const owner = JSON.parse(localStorage.getItem('user') || 'null')?.id;
  if (!owner) throw Error('계정을 확인할 수 없어요. 다시 로그인해주세요.');
  const key = 'hipo.draft.user.' + encodeURIComponent(owner) + '.' + draftTarget;
  if (sessionStorage.getItem(transferKey) === guestDraft) {
    sessionStorage.removeItem(transferKey);
    const pending = sessionStorage.getItem(guestDraft);
    if (pending && !sessionStorage.getItem(key)) {
      sessionStorage.setItem(key, pending);
      sessionStorage.removeItem(guestDraft);
    }
  }
  return key;
}
const writePath = id ? '/write?edit=' + id : seedName ? '/write?' + new URLSearchParams({ name: seedName }) : '/write';
const login = '/app?target=login&return=write';
function remember() {
  try {
    if (writing) sessionStorage.setItem('hipo.writeReturn', writePath);
    return true;
  } catch {
    return false;
  }
}
async function account() {
  const current = token();
  if (!current) return;
  try {
    const { user } = await api('/auth/me', null, true);
    if (current !== token()) return;
    $('account').textContent = '@' + user.username;
    $('account').href = '/app?target=people';
    if (writing) {
      $('submit').textContent = id ? '편집 심사 요청' : '등록 심사 요청';
      $('signup').hidden = true;
    }
  } catch (e) {
    if (current === token() && (e.status === 401 || e.status === 403)) {
      localStorage.removeItem('token');
      localStorage.removeItem('user');
    }
  }
}
function art(name, cls) {
  const img = el('img', null, cls);
  img.src = '/clay/' + name + '.png';
  img.alt = '';
  return img;
}
function avatar(name) {
  let n = 0;
  for (const c of name) n = (n * 31 + c.codePointAt(0)) % 9;
  return art('face' + n, 'avatar');
}
function empty(title, message, cta) {
  const box = el('div', null, 'paper empty');
  box.append(
    art(title.includes('접수') ? 'shield' : title.includes('첫 발견') ? 'face1' : 'search', 'emptyArt'),
    el('strong', title),
    el('p', message),
    cta,
  );
  return box;
}
let seq = 0;
async function search(q = '', offset = 0, focusResults = false) {
  const i = ++seq,
    results = $('results');
  const norm = (s) => s.toLowerCase().replace(/\s+/g, '');
  let recordCount = 0;
  for (const node of document.querySelectorAll('#records [data-find]')) {
    node.hidden = !norm(node.dataset.find).includes(norm(q));
    if (!node.hidden) recordCount++;
  }
  if ($('records')) $('records').hidden = !recordCount;
  results.textContent = '인물을 불러오고 있어요.';
  results.setAttribute('aria-busy', 'true');
  $('resultTitle').textContent = '인물 사전';
  if ($('foundCount')) $('foundCount').textContent = q ? q + ' 검색 중…' : '인물 수 확인 중…';
  function move(start) {
    const url = new URL(location.href);
    if (start) url.searchParams.set('page', String(start / 100 + 1));
    else url.searchParams.delete('page');
    history.replaceState(null, '', url);
    search(q, start, true);
  }
  try {
    const { pages, total } = await api(people + '/?q=' + encodeURIComponent(q) + '&offset=' + offset);
    if (i !== seq) return;
    if (offset && offset >= total) return move(Math.max(0, Math.ceil(total / 100) - 1) * 100);
    const count = total.toLocaleString('ko-KR');
    $('resultTitle').textContent = q
      ? '인물 ' + count + '명' + (recordCount ? ' · 기록 ' + recordCount + '건' : '')
      : '인물 사전 · ' + count + '명';
    if ($('foundCount')) $('foundCount').textContent = (q ? q + ' · ' : '전체 ') + total.toLocaleString('ko-KR') + '명';
    results.replaceChildren();
    for (const p of pages) {
      const card = link('', '/person/' + p.id, 'result');
      const copy = el('div');
      copy.append(el('strong', p.name + (p.catalogCode ? ' · ' + p.catalogCode : '')), el('p', p.job + (p.verified ? ' · 본인 인증' : '')));
      card.append(avatar(p.name), copy, el('span', p.catalogCode && !p.marketAccess ? '거래 대기 ›' : '기록 보기 ›'));
      results.append(card);
    }
    if (total > 100) {
      const pager = el('nav', null, 'directory-pages');
      pager.setAttribute('aria-label', '인물 사전 페이지');
      const range = el('span', (offset / 100 + 1) + ' / ' + Math.ceil(total / 100) + '쪽');
      for (const [label, start] of [
        ['이전', offset - 100],
        ['다음', offset + 100],
      ]) {
        if (label === '다음') pager.append(range);
        const b = el('button', label, 'btn');
        b.type = 'button';
        b.disabled = start < 0 || start >= total;
        b.onclick = () => move(start);
        pager.append(b);
      }
      results.append(pager);
    }
    if (!pages.length && recordCount) {
      results.append(link('관련 기록 ' + recordCount + '건 보기', '#records', 'sub'));
    } else if (!pages.length) {
      results.append(
        empty(
          q ? '일치하는 인물이 없어요' : '첫 발견자를 기다리고 있어요',
          q
            ? '다른 활동명으로 검색하거나 새 인물을 등록해 주세요.'
            : '처음 등록한 문서가 승인되면 최초 발견자로 기록됩니다.',
          link('인물 작성하기', '/write?name=' + encodeURIComponent(q), 'btn'),
        ),
      );
    }
  } catch {
    if (i !== seq) return;
    if ($('foundCount')) $('foundCount').textContent = q ? q + ' · 인물 수 확인 실패' : '인물 수 확인 실패';
    const again = el('button', '다시 시도', 'sub');
    again.type = 'button';
    again.onclick = () => search(q, offset, true);
    results.replaceChildren(empty('목록을 불러오지 못했어요', '연결 상태를 확인해 주세요.', again));
  } finally {
    if (i === seq) {
      results.removeAttribute('aria-busy');
      if (focusResults) {
        $('resultTitle').tabIndex = -1;
        $('resultTitle').focus({ preventScroll: true });
        $('resultTitle').scrollIntoView({ block: 'start' });
      }
    }
  }
}
function show(name) {
  for (const section of ['directory', 'editor', 'profile']) $(section).hidden = section !== name;
}
async function profile() {
  show('profile');
  const view = $('profile');
  view.textContent = '기록을 불러오고 있어요.';
  if (!validId(id)) throw Error('잘못된 인물 주소입니다.');
  if (stockMode) return openMarket(view, 'stock', id);
  const canonical = await api(people + '/' + id + '/canonical');
  if (canonical.id !== id) {
    location.replace('/person/' + canonical.id + location.search);
    return;
  }
  if (params.has('club')) return window.openFanClub(view, id, params.get('club'), {api, root, people, el, external, link, token});
  if (params.has('embedded')) {
    document.querySelector('header').hidden = true;
    document.querySelector('.mobile').style.setProperty('display', 'none', 'important');
    document.body.style.paddingBottom = '0';
    document.body.style.background = 'white';
  } else {
    const binding = await api(people + '/wiki/linked/' + id).catch(() => null);
    if (binding?.slug && binding.slug !== id && /^[a-z0-9-]+$/.test(binding.slug)) {
      location.replace('/records/' + binding.slug + '.html#market');
      return;
    }
  }
  const [{ page: p, holders, fans, demand, daily, benefits }, growth] = await Promise.all([
    api(people + '/' + id, undefined, true),
    api(people + '/' + id + '/growth'),
  ]);
  document.title = p.name + ' · ' + p.job + ' | HIPO';
  const head = el('div', null, 'top');
  head.append(
    link('← 인물 사전', '/', ''),
    avatar(p.name),
    el('h1', p.name + (p.catalogCode ? ' · ' + p.catalogCode : '')),
    el('p', p.job + (p.verified ? ' · 공식 인증' : ' · 본인 미인증')),
  );
  const cols = el('div', null, 'columns'),
    bio = el('section', null, 'paper'),
    side = el('aside');
  if (p.portrait && !stockMode) {
    const photo = p.portrait;
    const figure = el('figure');
    figure.style.cssText = 'margin:0 0 18px;display:flex;align-items:center;gap:16px';
    const img = el('img');
    img.alt = p.name + ' 인물 사진';
    img.referrerPolicy = 'no-referrer';
    img.style.cssText = 'width:clamp(94px,30%,155px);max-height:210px;object-fit:contain;border-radius:12px';
    img.onerror = () => figure.remove();
    img.src = photo.url;
    const caption = el('figcaption');
    caption.style.cssText = 'font-size:12px;overflow-wrap:anywhere;line-height:1.7';
    caption.append(el('strong', p.name), el('br'), el('span', '사진 · ' + photo.credit),
      el('br'), external('Wikimedia Commons', photo.source), el('br'), external(photo.license, photo.terms));
    figure.append(img, caption);
    bio.append(figure);
  }
  const intro = el('p', p.bio);
  intro.style.whiteSpace = 'pre-line';
  bio.append(el('h2', '소개'), intro);
  for (const k of Object.keys(fields).slice(5))
    if (p[k]) bio.append(el('hr'), el('h3', fields[k][0]), el('p', p[k]));
  const links = el('div', null, 'links');
  links.append(
    link('팬 공간 · 퀴즈와 채팅', '/person/' + id + '?club=quiz','btn'),
    ...(!p.verified?[link('본인 인증 신청 안내','/?home=creator&personId='+id)]:[]),
    link('공동 위키 열기', '/records/' + p.id + '.html'),
    ...(!p.catalogCode ? [external('공식 채널', p.handle)] : []),
    external(p.catalogCode ? '등록 근거' : '출처 확인', p.source),
    link('편집 제안', '/write?edit=' + id),
  );
  if (p.channels?.length) {
    const channels = el('div',null,'links');
    for (const [i,c] of p.channels.entries()) {
      const multiple = p.channels.filter(other=>other.platform===c.platform).length > 1;
      const suffix = c.handle || (multiple ? String(i+1) : '');
      channels.append(external(c.label + (suffix ? ' · ' + suffix : ''), c.url));
    }
    bio.append(el('h3','활동 채널'),channels);
  }
  for (const ref of p.references || []) links.append(external(ref.label, ref.url));
  bio.append(links);
  if (growth.events.length) bio.append(el('hr'), el('h2', '성장 기록'));
  for (const event of growth.events.slice().reverse())
    bio.append(
      el(
        'p',
        event.date +
          '　' +
          event.title +
          (event.metric ? ' · ' + event.metric + ' ' + event.count.toLocaleString() + '명' : ''),
      ),
      external('출처', event.source),
    );
  for (const r of growth.related || []) bio.append(link(r.label + ' · ' + r.name, '/person/' + r.id));
  side.append(
    art('trophy', 'guideArt'),
    el('h2', '문서 완성도 ' + growth.percent + '%'),
    el('p', '기여자 ' + growth.contributors + '명'),
  );
  if (growth.founder) side.append(el('p', '최초 발견자 @' + growth.founder.username));
  side.append(
    el('hr'),

    p.marketAccess
      ? link('인물 마켓 열기', '/app?person=' + id, 'btn')
      : el('p', demand ? '거래 대기 · 본인 인증, 계약 확인, 발행 심사 후 첫 배정과 3시간 단일가 거래가 시작돼요.' : '거래 중단'),
    ...(demand ? [link('발행 수요 조사 · 최근 30일 ' + demand.count + '명 참여', '/app?person=' + id, 'btn')] : []),
    link('공식 소식 · 팬 활동', '/app?person=' + id + '&tab=news'),
    link('기록 추가 · 인증 · 신고', '/app?person=' + id),
  );
  if (benefits) {
    const { policy, perks } = benefits;
    const levels = policy.tiers.map(t => t.name + ' · ' + t.minimum + '주 이상');
    const entrance = policy.lounge === 'off' ? -1 : Number(policy.lounge.slice(-1));
    side.append(el('hr'), el('h3', '주주 혜택'), el('p', entrance < 0 ? '라운지 미개설' : '라운지 입장 · ' + levels[entrance]));
    if(entrance>=0)side.append(link('주주 전용 소식·영상','/?home=holders&personId='+id,'btn'));
    if (entrance >= 0 && policy.loungeDays)
      side.append(el('p', (policy.match === 'any' ? '또는 ' : '그리고 ') + policy.loungeDays + '일 연속 보유 · 최소 1주 필요'));
    perks.forEach((text,i) => { if (text) side.append(el('p', (levels[i] || '90일 장기 보유') + ' · ' + text)); });
    if (!perks.some(Boolean)) side.append(el('p', '등록된 추가 혜택이 없습니다.'));
  }
  if (daily) {
    const card = el('section');
    card.style.cssText = 'padding:18px;border-radius:18px;background:#f1f6ff;margin:16px 0;overflow-wrap:anywhere';
    function renderPoll({ today, yesterday, participated, week }) {
      const voted = today.choice !== null, count = today.counts.reduce((a,b) => a+b,0);
      const status = el('p', count + '명 참여 · 최근 7일 중 ' + participated + '일 참여');
      status.setAttribute('role','status');
      card.replaceChildren(el('strong','오늘의 팬 투표 · HIPO'),el('h3',today.question),status);
      const days = el('div');
      days.style.cssText = 'display:flex;justify-content:space-between;gap:3px;margin:12px 0 16px';
      for (const day of week) {
        const badge = el('span',day.date.slice(8)+'일');
        badge.title = day.date + (day.done ? ' 참여 완료' : ' 미참여');
        badge.setAttribute('aria-label',badge.title);
        badge.style.cssText = 'text-align:center;padding:6px 0;flex:1;font-size:12px;border-radius:8px;' +
          (day.done ? 'background:#215dcd;color:white' : 'background:white;color:#52657e');
        days.append(badge);
      }
      card.append(days);
      const choices = el('div');
      choices.style.cssText = 'display:grid;gap:8px';
      today.options.forEach((label,choice) => {
        const selected = today.choice === String(choice);
        const b = el('button', (selected ? '✓ ' : '') + label + (voted ? ' · '+today.counts[choice]+'표' : ''));
        b.style.cssText = 'text-align:left;min-height:44px;border:1px solid #ceddf6;border-radius:12px;padding:10px 14px;font:inherit;cursor:pointer;color:#173876;background:'+(selected?'#d7e5ff':'white');
        b.disabled = voted;
        b.onclick = async () => {
          const intent = { kind: 'daily', date: today.date, choice };
          if (!token()) return resumeAfterLogin(intent);
          for (const child of choices.children) child.disabled = true;
          try {
            renderPoll(await api(people+'/'+id+'/daily',{date:today.date,choice},true));
          } catch(e) {
            if (e.signIn) return resumeAfterLogin(intent);
            status.textContent = e.message;
            for (const child of choices.children) child.disabled = false;
            if (e.status === 409) {
              const refresh = el('button','결과 새로고침','btn');
              refresh.onclick = () => location.reload();
              status.append(refresh);
            }
          }
        };
        choices.append(b);
      });
      card.append(choices,el('p',voted ? '참여 완료 · 한국 시간 자정에 다음 질문이 열려요.' : '로그인 후 하루 한 번 · 인물의 공식 투표와 별도로 진행됩니다.'));
      if (yesterday.counts.some(Boolean)) {
        const history = el('details');
        history.append(el('summary','어제의 결과 · '+yesterday.question));
        yesterday.options.forEach((text,i) => history.append(el('p',text+' · '+yesterday.counts[i]+'표')));
        card.append(history);
      }
    }
    renderPoll(daily);
    side.prepend(card);
  }
  cols.append(bio, side);
  if (fans) {
    const controls = el('div', null, 'links'),
      notice = el('p');
    notice.setAttribute('role', 'status');
    const action = (label, kind, enabled) => {
      const b = el('button', label, 'btn');
      b.onclick = async () => {
        const intent = { kind: enabled ? kind : 'visit' };
        if (!token()) return resumeAfterLogin(intent);
        b.disabled = true;
        try {
          await api(people + '/' + id + '/fans', { kind, enabled }, true);
          location.reload();
        } catch (e) {
          if (e.signIn) return resumeAfterLogin(intent);
          notice.textContent = e.message;
          b.disabled = false;
        }
      };
      controls.append(b);
    };
    action(fans.following ? '관심 해제' : '관심 등록', 'interest', !fans.following);
    if (!p.verified) action(fans.requested ? '참여 요청 취소' : '공식 참여 요청', 'invite', !fans.requested);
    const share = el('button', '공유', 'btn');
    share.onclick = async () => {
      try {
        const text = p.name + ' · 공식 참여 요청 ' + fans.requests + '명',
          url = location.origin + '/person/' + id;
        if (navigator.share) await navigator.share({ text, url });
        else {
          await navigator.clipboard.writeText(text + ' ' + url);
          notice.textContent = '주소를 복사했어요.';
        }
      } catch (e) {
        if (e.name !== 'AbortError') notice.textContent = '주소창의 링크를 복사해 주세요.';
      }
    };
    controls.append(share);
    controls.prepend(link('팬 공간', '/person/' + id + '?club=quiz','btn'));
    head.append(
      el(
        'p',
        '관심 ' +
          fans.interests +
          '명 · 공식 참여 요청 ' +
          fans.requests +
          '명' +
          (fans.early ? ' · 초기 팬' : ''),
      ),
      controls,
      notice,
    );
  }
  if (!p.marketAccess) {
    view.replaceChildren(head, cols);
    return;
  }
  await openMarket(view, 'person', id, { head, cols });
}
async function editor() {
  let draftKey;
  try { draftKey = resolveDraft(); } catch {}
  show('editor');
  remember();
  $('account').href = login;
  $('submit').disabled = true;
  $('submit').textContent = token() ? '심사 요청' : '로그인 후 심사 요청';
  const original = id
    ? (await api(people + '/' + id)).page
    : { name: seedName };
  if (id) {
    $('editTitle').textContent = '인물 정보 수정 제안';
    document.title = '편집 · ' + original.name + ' | HIPO';
  } else document.title = '새 인물 작성 | HIPO';
  let saved;
  try {
    if (!draftKey) throw Error('Draft storage unavailable');
    const stored = JSON.parse(sessionStorage.getItem(draftKey) || 'null');
    if (stored && typeof stored === 'object' && !Array.isArray(stored)) saved = stored;
  } catch {
    $('draft').textContent = '임시 저장한 내용을 읽지 못했어요. 작성 전 저장 공간을 확인해주세요.';
  }
  const stale = saved && id && saved.version !== original.version;
  const form = $('document');
  const controls = {};
  for (const [k, [title, max = 600, placeholder = '']] of Object.entries(fields)) {
    const optional = Object.keys(controls).length >= 5;
    const label = el('label', title + (optional ? ' (선택)' : ''));
    const input = el(k === 'bio' || optional ? 'textarea' : 'input');
    input.name = k;
    input.maxLength = max;
    input.required = !optional;
    input.placeholder = placeholder;
    if (k === 'source' || k === 'handle') {
      input.type = 'url';
      input.pattern = 'https://.+';
    }
    input.readOnly = !!id && (['name', 'handle'].includes(k) || (!!original.catalogCode && ['job', 'agency'].includes(k)));
    input.value = !stale && !input.readOnly && typeof saved?.[k] === 'string' ? saved[k] : original[k] ?? '';
    controls[k] = input;
    label.append(input);
    $(optional ? 'extra' : 'fields').append(label);
  }
  if (!id) {
    const candidates = el('div', null, 'links');
    controls.name.parentNode.after(candidates);
    const suggest = async () => {
      const q = controls.name.value.trim();
      candidates.replaceChildren();
      if (!q) return;
      try {
        const { pages } = await api(people + '/?q=' + encodeURIComponent(q));
        if (controls.name.value.trim() !== q) return;
        for (const p of pages.slice(0, 4))
          candidates.append(link(p.name + ' · 기존 인물 확인', '/person/' + p.id, 'sub'));
        for (const r of document.querySelectorAll('#records [data-find]'))
          if (r.dataset.find.toLowerCase().includes(q.toLowerCase())) {
            const a = r.matches('a') ? r : r.querySelector('a');
            if (a) candidates.append(link('기존 위키 확인', a.href, 'sub'));
          }
      } catch {}
    };
    controls.name.addEventListener('blur', suggest);
    suggest();
  }
  function snapshot() {
    const data = Object.fromEntries(Object.entries(controls).map(([k, c]) => [k, c.value.trim()]));
    if (id) {
      data.version = original.version;
      data.kind = 'edit';
    }
    $('previewName').textContent = data.name || '이름 또는 활동명';
    $('job').textContent = data.job;
    $('bio').textContent = data.bio || '소개를 입력하면 여기에 표시됩니다.';
    $('more').replaceChildren(
      ...Object.keys(fields)
        .slice(5)
        .filter((k) => data[k])
        .map((k) => el('p', fields[k][0] + '　' + data[k])),
    );
    return data;
  }
  snapshot();
  if (stale)
    $('draft').textContent =
      '다른 편집이 승인돼 최신 문서를 열었습니다. 이전 초안은 자동으로 반영하지 않았어요.';
  else if (saved) $('draft').textContent = '이 탭에 저장했던 초안을 불러왔어요.';
  let persisted = false;
  function save() {
    const data = snapshot();
    persisted = false;
    try {
      if (!draftKey || initialSession !== token()) throw Error('Draft storage unavailable');
      const raw = Object.fromEntries(Object.entries(controls).map(([key, input]) => [key, input.value]));
      sessionStorage.setItem(draftKey, JSON.stringify({ ...data, ...raw }));
      persisted = true;
      $('draft').textContent = '이 탭에 임시 저장됨 · 탭을 닫으면 사라져요.';
    } catch {
      $('draft').textContent = '임시 저장에 실패했어요. 화면을 떠나기 전에 작성한 내용을 복사해주세요.';
    }
    return data;
  }
  form.oninput = save;
  const beforeLogin = (event) => {
    save();
    if (persisted && remember()) {
      try {
        sessionStorage.setItem(transferKey, draftKey);
        return true;
      } catch {}
    }
    event.preventDefault();
    $('feedback').textContent = '초안을 저장할 수 없어 입력 화면을 유지했어요. 내용을 복사하고 브라우저 저장 공간을 확인해주세요.';
    return false;
  };
  if (!token()) {
    $('account').addEventListener('click', beforeLogin);
    $('signup').addEventListener('click', beforeLogin);
  }
  $('submit').disabled = false;
  form.onsubmit = async (e) => {
    e.preventDefault();
    if ($('submit').disabled) return;
    if (token() !== initialSession) return refreshAccount();
    if (!token()) {
      if (beforeLogin(e)) location.assign(login);
      return;
    }
    const data = save();
    $('submit').disabled = true;
    $('feedback').textContent = '심사 요청 중…';
    try {
      const result = await api(people + (id ? '/' + id + '/review' : '/'), data, true);
      try {
        if (draftKey) sessionStorage.removeItem(draftKey);
        sessionStorage.removeItem('hipo.writeReturn');
      } catch {}
      $('editor').replaceChildren(
        empty(
          '심사 요청이 접수됐어요',
          result.message + ' 승인 후 인물 사전에 공개됩니다.',
          link('내 신청 내역 확인', '/app?target=people', 'btn'),
        ),
      );
      window.scrollTo(0, 0);
    } catch (err) {
      $('feedback').textContent = err.status
        ? err.message
        : '연결을 확인하세요. 다시 제출하기 전에 내 신청 내역을 확인해 주세요.';
      if (err.signIn && beforeLogin(e)) location.assign(login);
      $('submit').disabled = false;
    }
  };
}
async function start() {
  if (id && !validId(id)) throw Error('잘못된 인물 주소입니다.');
  if (!id && !writing && params.has('home')) {
    show('fanHome');
    $('fanHome').hidden=false;
    await account();
    return openFanHome($('fanHome'));
  }
  if (writing) await editor();
  else if (id) {
    await profile();
  } else {
    $('search').onsubmit = (e) => {
      e.preventDefault();
      const q = $('search').elements[0].value.trim();
      history.replaceState(null,'',q ? '/?q=' + encodeURIComponent(q) : '/');
      search(q);
      if (quoteFilter === 'watch') {
        quoteQuery = q;
        $('filters').querySelector('button').click();
      } else loadQuotes(q);
      const dest = 'quotes';
      $(dest).scrollIntoView({ behavior: 'smooth' });
    };
    for (const b of document.querySelectorAll('#quickFind button')) {
      b.onclick = () => {
        $('search').elements[0].value = b.dataset.query ?? b.textContent;
        $('search').requestSubmit();
      };
    }
    const initial = (params.get('q') || '').trim().slice(0,80);
    $('search').elements[0].value = initial;
    quoteQuery = initial;
    const page = Number(params.get('page'));
    const start = Number.isSafeInteger(page) && page > 1 && page <= 100001 ? (page - 1) * 100 : 0;
    search(initial, start, start > 0);
    initQuotes();
    if (initial && !start) $('quotes').scrollIntoView();
    api(people + '/pulse', undefined, true)
      .then(({ pages, records }) => {
        const box = $('pulseNews');
        if (!box) return;
        const updates = pages.filter((p) => p.news.length || p.schedule).slice(0, 5);
        box.append(el('h2', updates.length ? '오늘 확인할 활동' : '첫 기여를 시작해 보세요'));
        for (const p of updates)
          box.append(
            link(
              p.name + ' · ' + (p.news[0]?.title || p.schedule),
              '/app?person=' + p.id + '&tab=news',
              'result',
            ),
          );
        if (!updates.length) {
          box.append(el('p', '활동 연표에 빠진 작품이 있나요? 공식 출처 하나로 편집을 제안할 수 있어요.'));
          for (const r of records.slice(0, 3))
            box.append(link(r.name + ' 활동 기록 보기 ›', '/records/' + r.slug + '.html#contribute', 'sub'));
          if (!records.length) box.append(link('인물 등록 신청', '/write', 'btn'));
        }
        box.hidden = false;
      })
      .catch(() => {});
  }
  await account();
}
start().catch((e) => {
  $('fanHome').hidden=true;
  show('profile');
  $('profile').replaceChildren(empty('페이지를 열 수 없습니다.', e.message, link('인물 사전으로', '/')));
});

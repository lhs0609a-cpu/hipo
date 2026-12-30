'use strict';
const ticker = '/virtual/people/ticker/';
const num = (n) => (n == null ? '—' : Number(n).toLocaleString('ko-KR', { maximumFractionDigits: 2 }));
const fmtDate = (d, day = true) =>
  new Date(d).toLocaleString('ko-KR', {
    timeZone: 'Asia/Seoul',
    ...(day ? { month: 'numeric', day: 'numeric' } : {}),
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
const phaseName = {
  wiki: '인물 기록',
  pre: '일괄 체결',
  batch: '3시간 일괄 체결',
  opening: '개장 대기',
  live: '실시간',
  halt: '거래 중지',
};
const pct = (v) => (v == null ? '—' : (v > 0 ? '+' : '') + num(v) + '%');
const tone = (n) => (n > 0 ? 'rise' : n < 0 ? 'fall' : 'flat');
function button(text, handler, cls = 'chip') {
  const b = el('button', text, cls);
  b.type = 'button';
  b.onclick = handler;
  return b;
}
function switcher(options, initial, select) {
  const box = el('div', null, 'switcher');
  for (const [key, label] of options) {
    const b = button(label, () => {
      for (const n of box.children) n.setAttribute('aria-pressed', String(n === b));
      select(key);
    });
    b.setAttribute('aria-pressed', String(key === initial));
    box.append(b);
  }
  return box;
}
function liveUpdates(key, run, status) {
  let stream,
    delay,
    busy = false,
    again = false;
  const refresh = async () => {
    if (document.hidden) return;
    if (busy) {
      again = true;
      return;
    }
    busy = true;
    try {
      await run();
      status.textContent =
        (stream?.readyState === 1 ? '연결됨' : '자동 갱신') + ' · ' + fmtDate(Date.now(), false);
    } catch (e) {
      status.textContent = '갱신 지연 · 다시 연결 중';
      if (e.status === 404 && id) location.reload();
    } finally {
      busy = false;
      if (again) {
        again = false;
        queue();
      }
    }
  };
  function queue() {
    if (!delay)
      delay = setTimeout(() => {
        delay = null;
        refresh();
      }, 400);
  }
  function connect() {
    stream?.close();
    if (!document.hidden && window.EventSource) {
      stream = new EventSource(root + ticker + 'stream/' + key);
      stream.onmessage = queue;
      stream.onerror = () => (status.textContent = '재연결 중 · 자동 갱신');
    }
  }
  document.addEventListener('visibilitychange', () => {
    connect();
    queue();
  });
  window.addEventListener('pagehide', () => stream?.close());
  window.addEventListener('pageshow', (e) => {
    if (e.persisted) {
      connect();
      queue();
    }
  });
  setInterval(refresh, 25000);
  connect();
  return refresh;
}
let quoteQuery = '',
  offset = 0,
  quoteFilter = 'all',
  quoteSeq = 0;
function initQuotes() {
  const q = $('quotes');
  q.innerHTML =
    '<div class="spread"><h2>인물 종목</h2><small id="qtime"></small></div><p id="foundCount" aria-live="polite"></p><div id="filters"></div><div id="tickers">시세를 불러오고 있어요.</div><div id="qpages"></div>';
  $('filters').append(
    switcher(
      [
        ['all', '전체'],
        ['person', '인물 사전'],

        ['watch', '기기 북마크'],
      ],
      quoteFilter,
      (k) => {
        quoteFilter = k;
        loadQuotes(quoteQuery);
      },
    ),
  );
  liveUpdates('all', () => loadQuotes(quoteQuery, offset, true), $('qtime'))();
}
function favorites() {
  try {
    return new Set(JSON.parse(localStorage.getItem('hipo.watch') || '[]'));
  } catch {
    return new Set();
  }
}
function star(key) {
  const b = button(
    '',
    () => {
      const list = favorites();
      if (list.has(key)) list.delete(key);
      else if (list.size >= 100) return alert('북마크는 이 기기에서 최대 100개까지 저장할 수 있어요.');
      else list.add(key);
      localStorage.setItem('hipo.watch', JSON.stringify([...list]));
      paint();
      if (quoteFilter === 'watch') loadQuotes(quoteQuery);
    },
    'watch',
  );
  function paint() {
    const on = favorites().has(key);
    b.textContent = on ? '★' : '☆';
    b.setAttribute('aria-label', on ? '이 기기 북마크 해제' : '이 기기 북마크 추가');
    b.setAttribute('aria-pressed', String(on));
  }
  paint();
  return b;
}
async function loadQuotes(q = '', start = 0, automatic = false) {
  quoteQuery = q;
  offset = start;
  const seq = ++quoteSeq,
    rows = $('tickers');
  try {
    const data = await api(
      ticker +
        'list?q=' +
        encodeURIComponent(q) +
        '&offset=' +
        start +
        (quoteFilter === 'watch' ? '&watch=' + [...favorites()].map((k) => k.split('/')[1]).join(',') : ''),
    );
    if (seq !== quoteSeq) return;
    const frag = document.createDocumentFragment(),
      fav = favorites();
    for (const p of data.items) {
      const key = p.type + '/' + p.id;
      if (quoteFilter === 'watch' ? !fav.has(key) : quoteFilter !== 'all' && quoteFilter !== p.type) continue;
      const row = el('div', null, 'ticker'),
        a = link('', '/' + key, 'ticklink'),
        name = el('div'),
        value = el('div', null, 'tickprice');
      name.append(
        el('strong', p.name + (p.catalogCode ? ' · ' + p.catalogCode : '')),
        el('small', p.type === 'person' ? p.job : '개인 주식 · @' + p.username),
      );
      value.append(
        el('strong', p.phase === 'wiki' ? '거래 대기' : num(p.price) + ' PO'),
        el(
          'small',
          p.type === 'stock' && p.phase !== 'halt' ? pct(p.change) : phaseName[p.phase],
          tone(p.change),
        ),
      );
      a.append(
        avatar(p.name),
        name,
        el('span', p.type === 'stock' ? '거래량 ' + num(p.volume) + '주' : phaseName[p.phase], 'wide'),
        value,
        el('span', '›'),
      );
      row.append(star(key), a);
      frag.append(row);
    }
    if (!frag.childElementCount)
      frag.append(
        el(
          'p',
          quoteFilter === 'watch'
            ? '이 기기에서 별표를 누른 종목이 여기에 표시돼요.'
            : '개장한 종목이 없어요. 인물 기록에서 관심 등록과 활동 제안에 참여해 보세요.',
          'muted',
        ),
      );
    rows.replaceChildren(frag);
    if (!automatic) $('qtime').textContent = '갱신 · ' + fmtDate(Date.now(), false);
    $('qpages').replaceChildren();
    const move = async (n) => {
      await loadQuotes(q, n);
      $('quotes').scrollIntoView();
    };
    if (start) $('qpages').append(button('이전', () => move(start - 60)));
    if (data.more || start) $('qpages').append(el('span', (start / 60 + 1) + '쪽'));
    if (data.more) $('qpages').append(button('다음', () => move(start + 60)));
  } catch (e) {
    if (seq !== quoteSeq) return;
    rows.replaceChildren(button('시세 다시 불러오기', () => loadQuotes(q, start)));
    $('qpages').replaceChildren();
    $('qtime').textContent = '갱신 지연 · 다시 연결 중';
    if (automatic) throw e;
  }
}
async function openMarket(view, type, symbol, profile) {
  const person = type === 'person',
    key = type + '/' + symbol,
    base = ticker + key,
    path = people + '/' + symbol;
  const fetchQuote = () => (person ? api(path, null, true) : api(base, null, true));
  let data = await fetchQuote(),
    sort = 'new',
    reply = null,
    skip = 0,
    talk = [],
    posting = false;
  const shell = el('div', null, 'market');
  shell.innerHTML = `<a href="/#quotes" class="back">← 전체 시세</a>
 <div class="marketHead"><div id="identity"></div><div id="last"></div></div>
 <div class="spread"><div id="phase"></div><small id="liveState" role="status"></small></div>
 <div class="marketNav"><a href="#graph">차트</a><a href="#depth">호가·체결</a><a href="#ticket">주문</a><a href="#talk">토론</a><a href="#posts">발행인 글</a><a href="#about">인물 정보</a></div>
 <div class="marketGrid"><div class="stack">
 <section class="paper" id="graph"><div class="spread"><h2>주가 차트</h2><div id="stylePick"></div></div><div id="range"></div><div id="summaryStats"></div><div id="plot"></div><small id="chartNote"></small></section>
 <section class="paper" id="depth"><div class="books"><div><h2>호가</h2><small>잔량 0주는 빈 가격입니다. 눌러서 지정가를 입력하세요.</small><div id="book"></div></div><div><h2>최근 체결</h2><small>한국 시간 · 가격(PO) · 수량</small><div id="trades"></div></div></div></section></div>
 <section id="ticket" class="paper"><h2>모의 주문</h2><div id="funds"></div><div id="sidePick"></div>
 <form id="order"><label>가격 (PO)<input type="number" inputmode="numeric" name="price" step="1" min="1" required></label><label>수량 (주)<input name="qty" step="1" min="1" type="number" inputmode="numeric" value="1" required></label>
 <strong id="total"></strong><small id="limits"></small><button class="btn">매수 주문</button></form><p id="orderStatus" role="status"></p><div id="pending"></div></section></div>
 <div class="communityGrid"><section class="paper" id="talk"><div class="spread"><h2>종목 토론</h2><div id="talkSort"></div></div><form id="compose"><div id="reply"></div><textarea maxlength="1200" aria-label="토론 내용" placeholder="이 인물의 최근 활동에 대해 어떻게 생각하세요?"></textarea>
 <div class="spread"><small>개인정보와 확인되지 않은 소문은 올리지 마세요.</small><button class="btn">등록</button></div></form><p id="notice" role="status"></p><div id="threads"></div><div id="pages"></div></section>
 <section class="paper" id="posts"><h2>발행인 글</h2><div id="feed"></div></section></div><section id="about"></section>`;
  view.replaceChildren(shell);
  const p = data.page;
  document.title = p.name + ' 시세 · 토론 | HIPO';
  const who = el('div');
  who.append(
    el('h1', p.name),
    el('small', person ? p.job + (p.verified ? ' · 본인 인증' : ' · 인증 전') : '개인 주식 · @' + p.job),
  );
  $('identity').append(avatar(p.name), who, star(key));
  if (profile) {
    $('about').append(profile.cols);
    $('about').prepend(el('h2', '인물 정보'));
  } else {
    const info = el('div', null, 'paper');
    info.append(el('h2', '발행인 소개'), el('p', p.bio || '등록된 소개가 없습니다.'));
    $('about').append(info);
  }
  const loginMarket = () => {
    sessionStorage.setItem('hipo.marketReturn', '/' + key + (location.hash === '#talk' ? '#talk' : ''));
    location.assign('/app?target=login&return=market');
  };
  $('account').onclick = (e) => {
    if (!token()) {
      e.preventDefault();
      loginMarket();
    }
  };
  const form = $('order'),
    price = form.elements.price,
    qty = form.elements.qty,
    submit = form.querySelector('button');
  let side = 'buy',
    sending = false,
    reference = data.referencePrice,
    accountInfo = null;
  price.value = p.price;
  qty.max = person ? 100 : 100000000;
  function total() {
    const amount = Number(price.value) * Number(qty.value);
    $('total').textContent = '주문 금액 ' + (Number.isSafeInteger(amount) ? num(amount) : '—') + ' PO';
    submit.textContent = !token()
      ? '로그인 후 주문'
      : { buy: '매수', sell: '매도', issue: '신규 발행분 신청' }[side] + ' 확인';
    submit.className = 'btn ' + (side === 'sell' ? 'sell' : 'buy');
    submit.disabled = sending || data.phase === 'halt';
  }
  form.oninput = total;
  const sides = [
    ['buy', '매수'],
    ['sell', '매도'],
  ];
  if (person) sides.push(['issue', '발행분']);
  $('sidePick').append(
    switcher(sides, 'buy', (s) => {
      side = s;
      price.readOnly = s === 'issue';
      price.value = s === 'issue' ? 100 : data.page.price;
      total();
    }),
  );
  const reloadChart = createCandles(base, () => ({
    ref: reference || data.page.price,
    bid: data.bids[0]?.price,
    ask: (data.offers || data.asks)[0]?.price,
  }));
  function book() {
    const box = $('book');
    box.replaceChildren();
    const levels = (rows, ask) =>
      HipoGrid.levels(
        rows,
        ask,
        data.page.price,
        person ? 50 : data.lowerLimit,
        person ? 1000000 : data.upperLimit,
      ).map((r) => [r.price, r.quantity]);
    const asks = levels(person ? data.offers : data.asks, true),
      bids = levels(data.bids, false);
    const max = Math.max(1, ...asks.concat(bids).map((v) => v[1]));
    for (const [list, label, cls] of [
      [asks.reverse(), '매도', 'fall'],
      [bids, '매수', 'rise'],
    ]) {
      if (cls === 'rise') box.append(el('strong', '현재가 ' + num(data.page.price) + ' PO', 'midPrice'));
      if (!list.length) box.append(el('small', label + ' 가격 범위 끝'));
      for (const [value, n] of list) {
        const row = button(
          '',
          () => {
            if (side === 'issue') $('sidePick').querySelector('button').click();
            price.value = value;
            total();
            price.focus();
          },
          'level ' + cls,
        );
        if (!n) row.classList.add('vacant');
        row.setAttribute('aria-label', label + ' 구간 ' + num(value) + ' PO, 잔량 ' + n + '주, 지정가 입력');
        row.style.setProperty('--fill', (100 * n) / max + '%');
        row.append(el('small', label), el('b', num(value)), el('span', num(n) + '주'));
        box.append(row);
      }
    }
    const ts = $('trades');
    ts.replaceChildren();
    for (const t of (person ? data.trades : [...data.chart].reverse()).slice(0, 10)) {
      const row = el('div', null, 'level');
      row.append(
        el('small', t.kind === 'issue' ? '발행' : fmtDate(t.createdAt, false)),
        el('b', num(t.price), tone(t.price - reference)),
        el('span', num(t.quantity) + '주'),
      );
      row.title = fmtDate(t.createdAt);
      ts.append(row);
    }
    if (!ts.children.length) ts.append(el('p', '아직 체결이 없어요.', 'muted'));
  }
  function render() {
    const d = data,
      v = d.page.price,
      change = reference ? (100 * (v - reference)) / reference : null;
    $('last').replaceChildren(
      el('strong', num(v) + ' PO'),
      el('b', pct(change), tone(change)),
      el('small', '기준가 ' + num(reference) + ' PO'),
    );
    const phase = phaseName[d.phase] + ' · 주주 ' + num(d.holders) + '명';
    $('phase').textContent =
      phase +
      (person
        ? (d.nextAt ? ' · 다음 체결 ' + fmtDate(d.nextAt) : '') +
          (d.estimate ? ' · 예상 ' + num(d.estimate.price) + ' PO' : '')
        : ' · 거래량 ' + num(d.volume) + '주');
    $('funds').textContent = token()
      ? '주문 가능 ' +
        num(person ? d.available : accountInfo?.availableBalance) +
        ' PO · 매도 가능 ' +
        num(person ? (d.position?.shares || 0) - (d.position?.reserved || 0) : accountInfo?.availableShares) +
        '주'
      : '가상 PO 전용 · 현금 교환 불가';
    price.min = person ? 50 : d.lowerLimit;
    price.max = person ? 1000000 : d.upperLimit;
    $('limits').textContent = person
      ? '지정가 50~1,000,000 PO · 발행 잔여 ' +
        num(d.page.remaining) +
        '주 · 발행가 100 PO' +
        (d.phase === 'opening' && d.page.allocation === 'rounds'
          ? ' · 신청순 계정당 1주씩 반복 배정, 미배정 PO 반환'
          : '') +
        ' · 매수 대기 ' +
        (d.marketDepth?.bidVolume ?? 0) +
        '주 · 매도 체결 미보장'
      : '지정가 ' + num(d.lowerLimit) + '~' + num(d.upperLimit) + ' PO · 24시간 유효';
    reloadChart();
    book();
    total();
    const pending = $('pending');
    pending.replaceChildren();
    const list = person
      ? [...d.mine, ...d.offers.filter((o) => o.mine).map((o) => ({ ...o, ask: true }))]
      : d.mine;
    if (list.length) pending.append(el('h3', '내 미체결'));
    for (const o of list) {
      const row = el('div', null, 'spread');
      row.append(
        el(
          'span',
          (o.ask || o.orderType === 'SELL' ? '매도' : o.primarySale ? '발행' : '매수') +
            ' ' +
            num(o.price ?? o.limitPrice) +
            ' PO × ' +
            num(o.remaining ?? o.quantity - o.filledQuantity) +
            '주',
        ),
        button('취소', () => cancel(o)),
      );
      pending.append(row);
    }
  }
  async function transact(action) {
    if (sending) return;
    sending = true;
    total();
    try {
      const result = await action();
      $('orderStatus').textContent = result.message || '처리됐어요.';
    } catch (e) {
      $('orderStatus').textContent = e.status
        ? e.message
        : '응답이 지연돼요. 재주문 전에 거래 내역을 확인하세요.';
    } finally {
      sending = false;
      total();
      refresh();
    }
  }
  function cancel(o) {
    if (!confirm('이 미체결 주문을 취소할까요?')) return;
    transact(() =>
      person
        ? api(path + '/cancel', o.ask ? { offerId: o.id } : { bidId: o.id }, true)
        : api('/stock-orders/' + o.id, null, true, 'DELETE'),
    );
  }
  form.onsubmit = (e) => {
    e.preventDefault();
    if (!token()) return loginMarket();
    const n = Number(qty.value),
      v = Number(price.value);
    const lowest = person
      ? Math.min(data.offers[0]?.price ?? Infinity, data.page.remaining > 0 ? 100 : Infinity)
      : Infinity;
    const acknowledgedPrice = side !== 'sell' && v > lowest ? lowest : undefined;
    if (!Number.isSafeInteger(n * v)) return ($('orderStatus').textContent = '주문 금액을 확인해 주세요.');
    if (
      !confirm(
        p.name +
          ' · ' +
          { buy: '매수', sell: '매도', issue: '발행분 신청' }[side] +
          '\n' +
          num(v) +
          ' PO × ' +
          num(n) +
          '주 = ' +
          num(n * v) +
          ' 가상 PO\n' +
          (person && side === 'sell' ? '체결 시 플랫폼 수수료와 창작자 몫이 차감됩니다.\n' : '') +
          (acknowledgedPrice
            ? '현재 더 낮은 가격의 물량이 있어요. 최저가 ' + num(lowest) + ' PO를 확인하세요.\n'
            : '') +
          '모의 주문을 접수할까요?',
      )
    )
      return;
    const key=crypto.randomUUID();
    transact(() =>
      person
        ? api(
            path + (side === 'sell' ? '/offer' : '/buy'),
            { key, kind: side, quantity: n, price: v, acknowledgedPrice },
            true,
          ).catch(e=>{if(e.status && e.status<500)throw e;return api(path+'/order-result/'+key,null,true)})
        : api(
            '/stock-orders',
            {
              stockId: symbol,
              orderType: side.toUpperCase(),
              orderMode: 'limit',
              limitPrice: v,
              quantity: n,
            },
            true,
          ),
    );
  };
  const compose = $('compose'),
    input = compose.querySelector('textarea');
  function replying(entry) {
    reply = entry;
    input.maxLength = reply ? 500 : 1200;
    $('reply').replaceChildren();
    if (reply) {
      $('reply').append(
        el('strong', '@' + reply.author + '에게 답글'),
        button('취소', () => replying(null)),
      );
      input.focus();
    }
  }
  async function act(payload) {
    if (!token()) return loginMarket();
    if (posting) return;
    if (payload.kind === 'delete' && !confirm('글과 답글을 삭제할까요?')) return;
    if (payload.kind === 'flag' && !confirm('운영자 검토를 위해 신고할까요?')) return;
    posting = true;
    input.readOnly = true;
    try {
      const res = await api(base + '/talk', payload, true);
      $('notice').textContent = res.message;
      if (payload.text) {
        input.value = '';
        replying(null);
        skip = 0;
      }
      await getTalk();
    } catch (e) {
      $('notice').textContent = e.message;
    } finally {
      posting = false;
      input.readOnly = false;
    }
  }
  compose.onsubmit = (e) => {
    e.preventDefault();
    if (!token()) return loginMarket();
    const text = input.value.trim();
    if (text) act({ kind: reply ? 'reply' : 'post', parent: reply?.id, text, key: crypto.randomUUID() });
  };
  function message(m, nested = false) {
    const row = el('article', null, nested ? 'nested' : 'thread'),
      head = el('div', null, 'author');
    head.append(
      avatar(m.author),
      el('strong', m.author + (m.official ? ' · 발행인' : '')),
      el('small', fmtDate(m.date)),
    );
    row.append(head, el('p', m.text));
    const tools = el('div', null, 'tools');
    const action = (title, kind) => button(title, () => act({ kind, parent: m.id }), 'plain');
    tools.append(action((m.liked ? '♥' : '♡') + ' 공감 ' + num(m.likes), 'like'));
    if (!nested)
      tools.append(
        button(
          '답글 ' + m.replies.length,
          () => {
            if (!token()) return loginMarket();
            replying(m);
          },
          'plain',
        ),
      );
    tools.append(action('신고', 'flag'));
    if (m.canDelete) tools.append(action('삭제', 'delete'));
    if (m.reports) tools.append(el('b', '신고 ' + m.reports + '건'));
    row.append(tools);
    if (!nested) for (const r of m.replies) row.append(message(r, true));
    return row;
  }
  function showTalk() {
    const items = [...talk];
    if (sort === 'liked') items.sort((a, b) => b.likes - a.likes);
    $('threads').replaceChildren(...items.map((m) => message(m)));
    if (!talk.length) $('threads').append(el('p', '첫 의견을 남겨 보세요.', 'muted'));
  }
  let talkSeq = 0;
  async function getTalk() {
    const n = ++talkSeq;
    const res = await api(base + '/talk?offset=' + skip, null, true);
    if (n !== talkSeq) return;
    talk = res.posts;
    showTalk();
    $('pages').replaceChildren();
    const jump = (by) => {
      skip += by;
      getTalk().catch((e) => ($('notice').textContent = e.message));
    };
    if (skip) $('pages').append(button('이전', () => jump(-20)));
    if (res.more) $('pages').append(button('다음', () => jump(20)));
  }
  $('talkSort').append(
    switcher(
      [
        ['new', '최신순'],
        ['liked', '페이지 공감순'],
      ],
      sort,
      (k) => {
        sort = k;
        showTalk();
      },
    ),
  );
  function feed(items) {
    const box = $('feed');
    box.replaceChildren();
    for (const entry of items) {
      const row = el('article', null, 'thread');
      row.append(el('small', fmtDate(entry.createdAt)));
      if (entry.title) row.append(el('strong', entry.title));
      row.append(
        el(
          'p',
          entry.locked ? '열람 조건이 있는 게시글입니다.' : entry.body || entry.content || '첨부 게시글',
        ),
      );
      box.append(row);
    }
    if (!items.length) box.append(el('p', '공개된 글이 없어요.', 'muted'));
    if (person) box.append(link('주주 전용 콘텐츠 보기', '/app?person=' + symbol));
  }
  let first = true;
  async function update() {
    const [quote, ref, studio, acct, discussion] = await Promise.allSettled([
      first ? data : fetchQuote(),
      person ? api(base + '/reference') : null,
      person ? api(path + '/studio', null, true) : null,
      !person && token() ? api('/stock-orders/stock/' + symbol + '/account', null, true) : null,
      getTalk(),
    ]);
    first = false;
    if (quote.status === 'rejected') throw quote.reason;
    data = quote.value;
    reference = person ? ref.value?.referencePrice : data.referencePrice;
    accountInfo = acct.value;
    render();
    if (studio.status === 'fulfilled') feed(person ? studio.value.feed : data.feed);
    else $('feed').textContent = '글을 불러올 수 없어요.';
    if (discussion.status === 'rejected') $('threads').textContent = '토론을 불러오지 못했어요.';
    if ([ref, studio, acct, discussion].some((r) => r.status === 'rejected')) throw Error('일부 갱신 지연');
  }
  const refresh = liveUpdates(symbol, update, $('liveState'));
  render();
  await refresh();
  if (['#graph', '#depth', '#ticket', '#talk', '#posts', '#about'].includes(location.hash))
    $(location.hash.slice(1)).scrollIntoView();
}

'use strict';
function createCandles(base, quote) {
  const cfg = CandleSettings,
    host = $('plot'),
    graph = $('graph'),
    range = $('range'),
    stats = $('summaryStats');
  let unit = '60m',
    mode = 'candle',
    from = '',
    to = '',
    volume = true,
    size = innerWidth < 650 ? 38 : 80,
    skip = 0,
    rows = [],
    more = false,
    seq = 0,
    waiting = false,
    selected = null,
    loaded = false;
  const averages = new Set([5, 20]),
    today = () => cfg.date(),
    limit = (n) => Math.max(5, Math.min(240, Math.round(n)));
  const pick = (label, items, value, fn) => {
    const s = el('select');
    s.setAttribute('aria-label', label);
    for (const [k, v] of items) s.add(new Option(v, k));
    s.value = value;
    s.onchange = () => fn(s.value);
    return s;
  };
  const choose = (k) => {
    unit = k;
    refresh(true);
  };
  $('stylePick').append(
    switcher(
      [
        ['candle', '캔들'],
        ['line', '선'],
        ['area', '영역'],
        ['bar', '바'],
      ],
      'candle',
      (v) => {
        mode = v;
        paint();
      },
    ),
  );
  range.innerHTML =
    '<div class="intervalRow"></div><div class="dateRow"><input type="date" aria-label="시작일"> ~ <input type="date" aria-label="종료일"><button type="button" class="chip">조회</button></div><div class="quick"></div><div class="studies"></div>';
  const primary = range.querySelector('.intervalRow');
  const minute = pick('분봉 간격', cfg.units.slice(0, 16), unit, choose);
  primary.append(minute);
  for (const [k, label] of cfg.units.slice(16)) {
    const b = button(label, () => choose(k));
    b.dataset.unit = k;
    primary.append(b);
  }
  const [a, b] = range.querySelectorAll('input');
  const status = el('div', null, 'chartStatus');
  status.setAttribute('role', 'status');
  range.append(status);
  function dates(start, end) {
    if (start && end && end < start) {
      status.textContent = '시작일이 종료일보다 늦어요.';
      return;
    }
    if (start > today() || end > today()) {
      status.textContent = '오늘까지의 날짜를 선택해 주세요.';
      return;
    }
    a.max = b.max = today();
    a.value = from = start;
    to = end;
    b.value = end || (start ? today() : '');
    refresh(true);
  }
  range.querySelector('.dateRow button').onclick = () => dates(a.value, b.value);
  for (const [label, n, k] of [
    ['오늘', 1, '5m'],
    ['1주', 7, '60m'],
    ['1개월', 30, '1d'],
    ['3개월', 90, '1d'],
    ['1년', 365, '1w'],
    ['전체', 0, '1d'],
  ]) {
    const btn = button(
      label,
      () => {
        unit = k;
        const now = today();
        let start = n ? cfg.shift(now, 1 - n) : '';
        if (n >= 30) {
          const d = new Date(now + 'T00:00:00Z'),
            day = d.getUTCDate();
          d.setUTCDate(1);
          d.setUTCMonth(d.getUTCMonth() - (n === 30 ? 1 : n === 90 ? 3 : 12));
          d.setUTCDate(
            Math.min(day, new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()),
          );
          start = d.toISOString().slice(0, 10);
        }
        dates(start, '');
      },
      'plain',
    );
    range.querySelector('.quick').append(btn);
  }
  const studies = range.querySelector('.studies');
  studies.append(el('small', '이동평균'));
  for (const [j, n] of cfg.averages.entries()) {
    const btn = button(
      '━ ' + n,
      () => {
        if (averages.has(n)) averages.delete(n);
        else averages.add(n);
        btn.setAttribute('aria-pressed', averages.has(n));
        paint();
      },
      'study',
    );
    btn.style.setProperty('--ink', cfg.colors[j]);
    btn.setAttribute('aria-pressed', averages.has(n));
    studies.append(btn);
  }
  const vol = button(
    '거래량',
    () => {
      volume = !volume;
      vol.setAttribute('aria-pressed', volume);
      paint();
    },
    'study',
  );
  vol.setAttribute('aria-pressed', true);
  studies.append(vol);
  const read = el('div', null, 'ohlc'),
    maRead = el('div', null, 'maRead'),
    canvas = el('canvas'),
    controls = el('div', null, 'chartControls');
  canvas.tabIndex = 0;
  canvas.setAttribute(
    'aria-label',
    '주가 차트. 좌우 방향키로 봉을 선택하고 + 또는 - 키로 확대하거나 축소하세요.',
  );
  host.replaceChildren(read, maRead, canvas, controls);
  const older = button('‹ 이전', () => move(size)),
    newer = button('다음 ›', () => move(-size)),
    latest = button('최신', () => dates('', ''));
  controls.append(
    older,
    newer,
    button('− 축소', () => zoom(size * 1.5)),
    button('＋ 확대', () => zoom(size / 1.5)),
    latest,
  );
  const focus = button('크게 보기', () => {
    const big = graph.classList.toggle('expanded');
    focus.textContent = big ? '닫기' : '크게 보기';
    document.body.classList.toggle('chartOpen', big);
    paint();
  });
  controls.append(focus);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && graph.classList.contains('expanded')) focus.click();
  });
  const note = $('chartNote');
  function zoom(n) {
    size = limit(n);
    skip = Math.min(skip, Math.max(0, rows.length - size));
    selected = null;
    paint();
  }
  async function move(n) {
    const next = Math.max(0, skip + n);
    if (next + size > rows.length && more && !waiting) await refresh(false, true);
    skip = Math.min(next, Math.max(0, rows.length - size));
    selected = null;
    paint();
  }
  async function refresh(reset = false, past = false) {
    if (!reset && waiting) return;
    if (reset) {
      skip = 0;
      selected = null;
      rows = [];
      more = false;
      loaded = false;
    }
    const ticket = ++seq;
    waiting = true;
    minute.selectedIndex = cfg.units.slice(0, 16).findIndex((v) => v[0] === unit);
    if (minute.selectedIndex === -1) {
      if (!minute.querySelector('[value=""]')) {
        const option = new Option('분봉', '');
        option.disabled = true;
        minute.add(option);
      }
      minute.value = '';
    }
    minute.classList.toggle('active', unit.endsWith('m'));
    for (const e of primary.querySelectorAll('button'))
      e.setAttribute('aria-pressed', e.dataset.unit === unit);
    const args = new URLSearchParams({ interval: unit });
    if (from) args.set('from', from);
    if (to) args.set('to', to);
    if (past && rows.length) args.set('before', Date.parse(rows[0].timestamp));
    if (!loaded) {
      status.textContent = '차트 조회 중…';
      canvas.hidden = true;
      stats.replaceChildren();
      read.textContent = maRead.textContent = note.textContent = '';
    }
    try {
      const result = await api(base + '/candles?' + args);
      if (ticket !== seq) return;
      const end = skip ? rows.at(-skip - 1)?.timestamp : null;
      if (past) rows = result.rows.concat(rows);
      else if (rows.length > 400 && result.rows.length) {
        const cut = result.rows[0].timestamp;
        rows = rows.filter((v) => v.timestamp < cut).concat(result.rows);
      } else rows = result.rows;
      if (end && !past) {
        const pos = rows.findIndex((v) => v.timestamp === end);
        if (pos >= 0) skip = rows.length - pos - 1;
      }
      if (past || rows.length <= 400) more = result.more;
      if (reset && (from || to) && !more) size = limit(Math.max(12, rows.length));
      loaded = true;
      canvas.hidden = false;
      status.textContent = '';
      paint();
    } catch (e) {
      if (ticket === seq)
        status.replaceChildren(button('차트 조회 실패 · 다시 시도', () => refresh(!loaded, past)));
    } finally {
      if (ticket === seq) waiting = false;
    }
  }
  let hover = () => {},
    count = 0,
    step = 1;
  function paint() {
    if (!loaded) return;
    const end = rows.length - skip,
      list = rows.slice(Math.max(0, end - size), end);
    const { ref, bid, ask } = quote(),
      empty = !list.length,
      historical = !!to && to < today();
    count = list.length;
    older.disabled = skip + size >= rows.length && !more;
    newer.disabled = !skip;
    const w = Math.max(210, host.clientWidth),
      h = graph.classList.contains('expanded') ? Math.max(285, innerHeight - 420) : w > 550 ? 372 : 298;
    const scale = Math.min(devicePixelRatio || 1, 2);
    canvas.width = w * scale;
    canvas.height = h * scale;
    canvas.style.height = h + 'px';
    const ctx = canvas.getContext('2d');
    ctx.scale(scale, scale);
    const right = w - 65,
      bottom = h - 28,
      baseY = bottom - (volume ? 64 : 0),
      left = 6;
    const prices = list.flatMap((r) => [
      r.low,
      r.high,
      ...[...averages].map((n) => r['ma' + n]).filter((v) => v != null),
    ]);
    let hi = Math.max(...prices),
      lo = Math.min(...prices);
    const ticks = empty
      ? HipoGrid.axis(ref, historical ? null : bid, historical ? null : ask)
      : HipoGrid.axis(hi);
    if (!empty && hi !== lo) {
      const pad = Math.max((hi - lo) * 0.09, 0.5);
      hi += pad;
      lo = Math.max(0, lo - pad);
      for (let j = 0; j < 5; j++) ticks[j] = hi - (j * (hi - lo)) / 4;
    }
    const y = (v) => 18 + ((ticks[0] - v) * (baseY - 28)) / (ticks[0] - ticks[4]);
    step = (right - left) / Math.max(5, count);
    const x = (i) => right - (count - i - 0.5) * step;
    const maxV = Math.max(1, ...list.map((r) => r.volume)),
      close = list.at(-1)?.close;
    const color = (r) => (r.close > r.open ? '#eb4153' : r.close < r.open ? '#2371ed' : '#687991');
    function line(x1, y1, x2, y2, c, dash = [], width = 1) {
      ctx.beginPath();
      ctx.setLineDash(dash);
      ctx.lineWidth = width;
      ctx.strokeStyle = c;
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    }
    function text(msg, pos, height, ink = '#687991', align = 'left', max = 110) {
      ctx.font = '11px sans-serif';
      ctx.textAlign = align;
      ctx.fillStyle = ink;
      ctx.fillText(msg, pos, height, max);
    }
    for (const t of ticks) {
      line(left, y(t), right, y(t), '#e6ecf5');
      text(num(t), right + 7, y(t) + 4, '#677991', 'left', 56);
    }
    const start = from ? Date.parse(from + 'T00:00:00+09:00') : null,
      until = to ? Date.parse(to + 'T23:59:59+09:00') : Date.now();
    const emptyTime = (i) =>
      new Date(
        start == null ? cfg.step(until, unit, i - 12) : start + ((until - start) * i) / 12,
      ).toISOString();
    const bands = w > 600 ? 4 : w > 400 ? 3 : 2;
    for (let i = 0; i <= bands; i++) {
      const xx = left + ((right - left) * i) / bands;
      line(xx, 18, xx, bottom, '#edf1f8');
      const j = Math.round(((count - 1) * i) / bands);
      if (!empty && count < bands + 1 && i !== bands) continue;
      const stamp = cfg.stamp(empty ? emptyTime((i * 12) / bands) : list[j].timestamp, unit);
      text(
        stamp.slice(2),
        xx,
        h - 7,
        '#63728c',
        !i ? 'left' : i === bands ? 'right' : 'center',
        (right - left) / (bands + 1) - 2,
      );
    }
    function path(values, ink, fill = false) {
      ctx.strokeStyle = ink;
      ctx.lineWidth = 1.7;
      ctx.setLineDash([]);
      ctx.beginPath();
      let first = true;
      values.forEach((v, i) => {
        if (v == null) return;
        if (first) ctx.moveTo(x(i), y(v));
        else ctx.lineTo(x(i), y(v));
        first = false;
      });
      ctx.stroke();
      if (fill && !first) {
        ctx.lineTo(x(count - 1), baseY);
        ctx.lineTo(x(0), baseY);
        ctx.closePath();
        const g = ctx.createLinearGradient(0, 0, 0, baseY);
        g.addColorStop(0, '#336cff47');
        g.addColorStop(1, '#336cff03');
        ctx.fillStyle = g;
        ctx.fill();
      }
    }
    if (volume) {
      line(left, baseY + 8, right, baseY + 8, '#d7e1ee');
      text(num(empty ? 0 : maxV) + '주', right + 6, baseY + 24, '#63728c', 'left', 55);
    }
    if (empty) {
      if (!historical) {
        for (const [v, c] of [
          [bid, '#dc4757'],
          [ask, '#3973ec'],
          [ref, '#5c749f'],
        ])
          if (v) line(left, y(v), right, y(v), c, [4, 4]);
        text('기준가 ' + num(ref) + ' PO', left + 5, y(ref) - 8);
      } else text('해당 기간에 체결 없음', right / 2, baseY / 2, '#63728c', 'center', 180);
    }
    const bw = Math.max(1, Math.min(16, step * 0.68));
    list.forEach((r, i) => {
      const c = color(r),
        xx = x(i);
      ctx.fillStyle = c;
      if (mode === 'candle' || mode === 'bar') {
        line(xx, y(r.high), xx, y(r.low), c);
        if (mode === 'bar') {
          line(xx - bw * 0.55, y(r.open), xx, y(r.open), c, [], 1.6);
          line(xx, y(r.close), xx + bw * 0.55, y(r.close), c, [], 1.6);
        } else
          ctx.fillRect(
            xx - bw / 2,
            Math.min(y(r.open), y(r.close)),
            bw,
            Math.max(1.5, Math.abs(y(r.close) - y(r.open))),
          );
      }
      if (volume) {
        ctx.fillStyle = c + '80';
        ctx.fillRect(xx - bw / 2, bottom, bw, (-50 * r.volume) / maxV);
      }
    });
    if (!empty) {
      if (mode === 'line' || mode === 'area')
        path(
          list.map((r) => r.close),
          '#2d64f3',
          mode === 'area',
        );
      for (const n of averages)
        path(
          list.map((r) => r['ma' + n]),
          cfg.colors[cfg.averages.indexOf(n)],
        );
      const ink = color(list.at(-1));
      line(left, y(close), right, y(close), ink, [3, 4]);
      ctx.fillStyle = ink;
      ctx.fillRect(right, y(close) - 10, 64, 20);
      text(num(close), right + 32, y(close) + 4, 'white', 'center', 60);
    }
    stats.replaceChildren();
    const values = empty
      ? [
          ['기준가', historical ? null : ref],
          ['매도 1호가', historical ? null : ask],
          ['매수 1호가', historical ? null : bid],
          ['거래량', 0],
        ]
      : [
          ['시가', list[0].open],
          ['고가', Math.max(...list.map((r) => r.high))],
          ['저가', Math.min(...list.map((r) => r.low))],
          ['거래량', list.reduce((n, r) => n + r.volume, 0)],
        ];
    for (const [label, v] of values) {
      const cell = el('div');
      cell.append(el('small', label), el('b', num(v) + (label === '거래량' ? '주' : '')));
      stats.append(cell);
    }
    const name = cfg.units.find((v) => v[0] === unit)[1];
    note.textContent =
      '한국 시간 · ' +
      name +
      ' · ' +
      (empty ? '선택 구간 체결 없음' : '화면에 보이는 ' + count + '개 봉 기준 · 거래 없는 구간 생략') +
      (base.includes('/person/') ? ' · 발행 제외' : '');
    const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
    hover = (index, py) => {
      const i = Math.max(0, Math.min(empty ? 12 : count - 1, index));
      const r = list[i],
        xx = empty ? left + ((right - left) * i) / 12 : x(i);
      const date = cfg.stamp(r?.timestamp || emptyTime(i), unit);
      ctx.putImageData(image, 0, 0);
      line(xx, 12, xx, bottom, '#95a7be', [3, 3]);
      if (py >= 18 && py <= baseY) {
        const value = ticks[0] - ((py - 18) * (ticks[0] - ticks[4])) / (baseY - 28);
        line(left, py, right, py, '#95a7be', [3, 3]);
        ctx.fillStyle = '#334966';
        ctx.fillRect(right, py - 10, 64, 20);
        text(num(value), right + 32, py + 4, 'white', 'center', 60);
      }
      read.replaceChildren(el('strong', date));
      maRead.replaceChildren();
      if (!r) {
        read.append(el('span', '체결 없음 · 0주'));
        return;
      }
      ctx.fillStyle = color(r);
      ctx.beginPath();
      ctx.arc(xx, y(r.close), 3, 0, Math.PI * 2);
      ctx.fill();
      for (const [label, val] of [
        ['시', r.open],
        ['고', r.high],
        ['저', r.low],
        ['종', r.close],
        ['거래량', r.volume],
        ['거래대금', r.amount],
      ]) {
        read.append(
          el(
            'span',
            label + ' ' + num(val) + (label === '거래량' ? '주' : label === '거래대금' ? ' PO' : ''),
            tone(val - r.open && label.length === 1 ? val - r.open : 0),
          ),
        );
      }
      for (const n of averages) {
        const e = el('span', n + '봉 ' + num(r['ma' + n]));
        e.style.color = cfg.colors[cfg.averages.indexOf(n)];
        maRead.append(e);
      }
    };
    hover(selected ?? (empty ? 12 : count - 1));
  }
  let drag = null,
    pinch = null;
  function inspect(e) {
    const rect = canvas.getBoundingClientRect(),
      x = e.clientX - rect.left;
    selected = count
      ? Math.floor(count + (x - (rect.width - 65)) / step)
      : Math.round((12 * (x - 6)) / (rect.width - 71));
    selected = Math.min(count ? count - 1 : 12, Math.max(0, selected));
    hover(selected, e.clientY - rect.top);
  }
  canvas.onpointerdown = (e) => {
    drag = { x: e.clientX, skip };
    canvas.setPointerCapture(e.pointerId);
    inspect(e);
  };
  canvas.onpointermove = (e) => {
    if (pinch) return;
    if (drag && count && Math.abs(e.clientX - drag.x) > 6 && rows.length > size) {
      const next = Math.max(
        0,
        Math.min(rows.length - size, drag.skip + Math.round((e.clientX - drag.x) / step)),
      );
      if (skip !== next) {
        skip = next;
        selected = null;
        paint();
      }
    } else inspect(e);
  };
  canvas.onpointerup = canvas.onpointercancel = () => {
    drag = null;
  };
  canvas.onwheel = (e) => {
    if (!count) return;
    e.preventDefault();
    zoom(size * (e.deltaY > 0 ? 1.2 : 0.82));
  };
  const distance = (e) =>
    Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
  canvas.ontouchstart = (e) => {
    if (e.touches.length === 2) pinch = { distance: distance(e), size };
  };
  canvas.addEventListener(
    'touchmove',
    (e) => {
      if (pinch && e.touches.length === 2) {
        e.preventDefault();
        zoom((pinch.size * pinch.distance) / distance(e));
      }
    },
    { passive: false },
  );
  canvas.ontouchend = canvas.ontouchcancel = () => {
    pinch = null;
    drag = null;
  };
  canvas.onkeydown = (e) => {
    if (e.key === '+' || e.key === '-') {
      e.preventDefault();
      zoom(size * (e.key === '+' ? 0.7 : 1.45));
    }
    if (['ArrowLeft', 'ArrowRight'].includes(e.key)) {
      e.preventDefault();
      const max = count ? count - 1 : 12;
      selected = Math.max(0, Math.min(max, (selected ?? max) + (e.key === 'ArrowLeft' ? -1 : 1)));
      hover(selected);
    }
  };
  const observer = new ResizeObserver(paint);
  observer.observe(host);
  return () => refresh();
}

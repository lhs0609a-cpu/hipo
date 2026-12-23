const fs = require('node:fs'),
  path = require('node:path');
const source = path.join(__dirname, '../content/records');
const escape = (v) =>
  String(v).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
const dayDiff = (a, b) => (Date.parse(b) - Date.parse(a)) / 86400000;
const day = (v) =>
  new Date(v).toLocaleDateString('ko-KR', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
const htmlPath = (d) => '/records/' + d.slug + '.html';
const filename = (d) => d.slug + '.html';
const check = (ok, name) => {
  if (!ok) throw Error('Invalid record ' + name);
};
function build(dist, revisions = {}, visible = null) {
  const output = new Map();
  const site = new URL(process.env.HIPO_PUBLIC_URL || 'https://frontend-ruddy-eight-75.vercel.app').origin;
  check(site.startsWith('https://'), 'HIPO_PUBLIC_URL');
  const dir = path.join(dist, 'records');
  if (!visible) fs.mkdirSync(dir, { recursive: true });
  const put = (f, s) => {
    if(visible) return output.set(f,s);
    if(process.env.VERCEL && f!=='robots.txt') return;
    fs.writeFileSync(path.join(dist,f),s);
  };
  const docs = fs
    .readdirSync(source)
    .filter((f) => f.endsWith('.json'))
    .map((f) => {
      const d = JSON.parse(fs.readFileSync(path.join(source, f), 'utf8'));
      check(/^[a-z0-9-]+$/.test(d.slug) && f === d.slug + '.json' && d.slug !== 'index', f);
      const desc = d.description || d.lead;
      check(
        desc.length >= 120 && desc.length <= 158 && d.lead.length >= 60 && d.sections.length >= 2,
        d.slug + ' summary ' + desc.length,
      );
      check(new Set(d.events.map((e) => e.url)).size >= 3, d.slug);
      for (const e of [...d.events, ...d.extra]) {
        const url = new URL(e.url);
        check(url.protocol === 'https:' && !url.username && !url.password, d.slug);
      }
      d.events.forEach((e, i) =>
        check(
          new Date(e.date).toISOString().slice(0, 10) === e.date &&
            e.date <= d.checked &&
            (!i || e.date > d.events[i - 1].date),
          d.slug + ' date',
        ),
      );
      const revision = revisions[d.slug];
      if (revision?.version > 1) {
        const blocks = revision.blocks;
        for (const b of blocks) {
          for (const url of [b.source, b.media].filter(Boolean)) {
            const u = new URL(url);
            check(u.protocol === 'https:' && !u.username && !u.password, 'public link');
          }
          if (b.type !== 'event') d.extra.push({ title: b.title + ' 출처', url: b.source });
          if (b.type === 'media') d.extra.push({ title: b.title + ' · ' + b.rights, url: b.media });
        }
        d.version = revision.version;
        d.lead = blocks.find((b) => b.type === 'lead').text;
        d.description = d.lead.slice(0, 155);
        d.events = blocks
          .filter((b) => b.type === 'event')
          .map((b) => ({ date: b.date, work: b.title, kind: b.category, note: b.text, url: b.source }))
          .sort((a, b) => a.date.localeCompare(b.date));
        d.sections = blocks
          .filter((b) => ['section', 'media', 'related'].includes(b.type))
          .map((b) => [b.title, b.text]);
        d.modified = revision.history[0].date;
      }
      return d;
    })
    .filter(d=>!visible || visible.has(d.slug))
    .sort((a, b) => b.checked.localeCompare(a.checked) || a.name.localeCompare(b.name, 'ko'));
  check(new Set(docs.map((d) => d.title)).size === docs.length && (visible || docs.length), 'titles');
  const person = (d) => ({
    '@type': 'Person',
    name: d.name,
    alternateName: d.alias,
    memberOf: { '@type': 'MusicGroup', name: '방탄소년단' },
  });
  const org = { '@type': 'Organization', name: 'HIPO', url: site + '/' };
  const cards = (list, home = false) =>
    list
      .map((d) => {
        const search = [d.name, d.alias, 'BTS 방탄소년단', d.title, ...d.events.map((e) => e.work)].join(' ');
        return `<a class="recCard" data-find="${escape(search)}" href="${home ? htmlPath(d) : filename(d)}"><span>${escape(d.name)} · ${escape(d.alias)}</span><strong>${escape(d.title)}</strong><small>${d.events[0].date.slice(0, 4)} – ${d.events.at(-1).date.slice(0, 4)}　발매 기록 ${d.events.length}건 →</small></a>`;
      })
      .join('');
  function page(file, title, desc, content, schema) {
    const canonical = site + '/records/' + file;
    const safeTitle = escape(title + ' | HIPO 인물 기록');
    const json = JSON.stringify({ '@context': 'https://schema.org', ...schema, url: canonical }).replace(
      /</g,
      '\\u003c',
    );
    put(
      'records/' + file,
      `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${safeTitle}</title><meta name="description" content="${escape(desc)}"><link rel="canonical" href="${canonical}">
  <meta property="og:locale" content="ko_KR"><meta property="og:title" content="${safeTitle}"><meta property="og:description" content="${escape(desc)}"><meta property="og:url" content="${canonical}"><meta property="og:type" content="${file === 'index.html' ? 'website' : 'article'}">
  <link rel="stylesheet" href="../discovery.css"><link rel="stylesheet" href="../records.css"><link rel="stylesheet" href="../wiki.css">
  <script type="application/ld+json">${json}</script></head><body class="reading">
  <header><div class="shell nav"><a class="brand" href="../index.html">HIPO<span>✦</span></a><a href="index.html">인물 기록</a><a class="btn" href="/write">인물 작성</a></div></header>
  <main class="reader">${content}</main>${file === 'index.html' ? '' : '<script src="../wiki.js" defer></script>'}
  <footer class="reader">HIPO 편집 기록 · 공개 자료와 심사를 거친 기여를 바탕으로 작성합니다. 인물 본인의 참여나 인증, 거래 종목 등록을 뜻하지 않습니다.</footer></body></html>`,
    );
  }
  for (const d of docs) {
    const next = docs.find((r) => r.slug === d.next);
    check(visible || (next && next !== d), d.slug + ' next');
    const desc = d.description || d.lead;
    const timeline = d.events
      .map(
        (
          e,
          i,
        ) => `<li>${i ? '<span class="gap">' + dayDiff(d.events[i - 1].date, e.date) + '일 뒤</span>' : ''}<time datetime="${e.date}">${day(e.date)}</time>
  <h3>${escape(e.work)}</h3><b>${escape(e.kind)}</b><p>${escape(e.note)}</p><a href="${escape(e.url)}">위버스 · ${escape(e.work)} 발매 공지 ↗</a></li>`,
      )
      .join('');
    const extra = d.extra
      .map((e) => `<a href="${escape(e.url)}">빅히트 뮤직 · ${escape(e.title)} ↗</a>`)
      .join('');
    page(
      filename(d),
      d.title,
      desc,
      `<article data-names="${escape(JSON.stringify(Object.fromEntries(docs.map((x) => [x.slug, x.name]))))}" data-wiki="${d.slug}" data-version="${d.version || 1}"><div class="recHero"><span class="eyebrow">방탄소년단　/　${escape(d.name)}　${escape(d.alias)}</span><h1>${escape(d.title)}</h1><p>${escape(d.lead)}</p><small>HIPO　·　자료 확인 ${day(d.checked)}</small></div>
  <div id="wikiMount"></div><div class="paper" data-seed><h2>주요 활동 연표</h2><p>한국 시간 기준으로 고른 ${d.events.length}건의 기록입니다. 파란 숫자는 직전 기록과의 날짜 차이입니다.</p><ol class="trail">${timeline}</ol></div>
  <div class="paper" data-seed>${d.sections.map(([q, a]) => `<h2>${escape(q)}</h2><p>${escape(a)}</p>`).join('')}<div class="further">${extra}</div></div>
  <div class="paper">${next ? '<h2>다음에 읽을 기록</h2><p>'+escape(d.why)+'</p>'+cards([next]) : ''}<a class="recBack" href="index.html">전체 발매일 비교하기 →</a></div></article>`,
      {
        '@type': 'Article',
        headline: d.title,
        ...(d.modified ? { dateModified: d.modified } : {}),
        description: desc,
        author: { ...org, name: 'HIPO' },
        publisher: org,
        about: person(d),
        citation: [...d.events, ...d.extra].map((e) => e.url),
        inLanguage: 'ko-KR',
      },
    );
  }
  const chronological = docs
    .flatMap((d) => d.events.map((e) => ({ ...e, d })))
    .sort((a, b) => a.date.localeCompare(b.date));
  page(
    'index.html',
    '방탄소년단 솔로곡과 앨범 발매일 비교',
    '멤버별 주요 솔로 작품을 한국 발매일 순서로 비교하고, 작품마다 위버스 공식 공지와 멤버별 감상 가이드를 확인하세요.',
    `<div class="recHero"><span class="eyebrow">HIPO　/　인물 기록</span><h1>방탄소년단 솔로 활동 연표</h1><p>멤버 ${docs.length}명의 주요 발매 ${chronological.length}건을 날짜순으로 모았습니다. 이름을 누르면 각자 어떤 곡부터 들어볼지 살펴볼 수 있어요.</p></div><div class="recList">${cards(docs)}</div><div class="paper"><h2>발매일로 비교하기</h2><table><thead><tr><th>한국 발매일</th><th>멤버</th><th>작품 · 공식 공지</th></tr></thead><tbody>${chronological.map((e) => `<tr><td>${e.date}</td><td><a href="${filename(e.d)}">${escape(e.d.name)}</a></td><td><a href="${escape(e.url)}">${escape(e.work)} ↗</a></td></tr>`).join('')}</tbody></table></div>`,
    {
      '@type': 'CollectionPage',
      name: '방탄소년단 솔로 활동 연표',
      hasPart: docs.map((d) => ({
        '@type': 'Article',
        headline: d.title,
        ...(d.modified ? { dateModified: d.modified } : {}),
        url: site + htmlPath(d),
      })),
    },
  );
  const home = fs.readFileSync(path.join(__dirname, '../web/index.html'), 'utf8');
  check(home.includes('<!-- HIPO_RECORDS -->'), 'home slot');
  put(
    'index.html',
    home
      .replace(
        '<!-- HIPO_RECORDS -->',
        `<section id="records"><div class="section-head"><h2>인물 기록</h2><a href="/records/index.html">발매일 비교 →</a></div><div class="recList">${cards(docs, true)}</div></section>`,
      )
      .replace('</head>', `<link rel="canonical" href="${site}/"></head>`),
  );
  const paths = ['/', '/records/index.html', ...docs.map(htmlPath)];
  put(
    'sitemap.xml',
    '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
      paths
        .map((p) => {
          const modified =
            p === '/records/index.html'
              ? docs
                  .map((d) => d.modified)
                  .filter(Boolean)
                  .sort()
                  .at(-1)
              : docs.find((d) => htmlPath(d) === p)?.modified;
          return (
            '<url><loc>' +
            escape(site + p) +
            '</loc>' +
            (modified ? '<lastmod>' + new Date(modified).toISOString() + '</lastmod>' : '') +
            '</url>'
          );
        })
        .join('\n') +
      '</urlset>',
  );
  put('robots.txt', 'User-agent: *\nAllow: /\nSitemap: ' + site + '/sitemap.xml\n');
  if(visible) return output;
  fs.copyFileSync(path.join(__dirname, '../web/records.css'), path.join(dist, 'records.css'));
  for (const name of ['wiki.js', 'wiki.css'])
    fs.copyFileSync(path.join(__dirname, '../web', name), path.join(dist, name));
  console.log('HIPO records', docs.length, 'sources', chronological.length, 'sitemap', paths.length);
}
module.exports = build;
if (require.main === module) build(path.resolve(process.argv[2] || path.join(__dirname, '../dist')));

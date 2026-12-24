const build = require('../scripts/build-records.cjs');
module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'private, no-store');
  const file = req.query.file;
  const stop = (status) => {
    res.setHeader('X-Robots-Tag', 'noindex, noarchive');
    return res.status(status).end();
  };
  try {
    const response = await fetch('https://hipo-backend.fly.dev/api/virtual/people/wiki/visibility/all', {
      signal: AbortSignal.timeout(5000),
      cache: 'no-store',
    });
    if (!response.ok) throw Error('visibility ' + response.status);
    const { visible, revisions = {}, native = [] } = await response.json();
    if (!Array.isArray(visible)) throw Error('visibility unavailable');
    const dynamic = typeof file === 'string' && /^records\/([a-f0-9-]{36})\.html$/.exec(file);
    if (dynamic) {
      const slug = dynamic[1];
      const wiki = await fetch('https://hipo-backend.fly.dev/api/virtual/people/wiki/' + slug, {
        signal: AbortSignal.timeout(5000),
        cache: 'no-store',
      });
      if (!wiki.ok) return stop([404, 410].includes(wiki.status) ? 410 : 503);
      const data = await wiki.json();
      if (data.pageId !== slug) return stop(410);
      const escape = (value) =>
        String(value || '')
          .replaceAll('&', '&amp;')
          .replaceAll('<', '&lt;')
          .replaceAll('>', '&gt;')
          .replaceAll('"', '&quot;');
      const name = escape(data.name);
      const lead = escape(data.blocks.find((b) => b.type === 'lead')?.text);
      const body = data.blocks
        .filter((b) => b.type !== 'lead')
        .map((b) => '<h2>' + escape(b.title) + '</h2><p>' + escape(b.text) + '</p>')
        .join('');
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      return res
        .status(200)
        .end(
          `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${name} | HIPO 인물 기록</title><meta name="description" content="${lead}"><meta property="og:title" content="${name}"><meta property="og:description" content="${lead}"><link rel="stylesheet" href="/discovery.css"><link rel="stylesheet" href="/records.css"><link rel="stylesheet" href="/wiki.css"></head><body class="reading"><header><nav class="shell nav"><a href="/">HIPO 인물 사전</a><a href="/person/${slug}">인물 페이지</a></nav></header><main class="reader"><article data-wiki="${slug}" data-version="${Number(data.version)}" data-names="{}"><div class="recHero"><h1>${name}</h1><p>${lead}</p><small>HIPO 공동 편집 기록</small></div><div id="wikiMount"></div><section data-seed>${body}</section><section data-seed><div class="further"></div></section></article></main><script src="/wiki.js" defer></script></body></html>`,
        );
    }
    const pages = build('.', revisions, new Set(visible));
    if (file === 'index.html' && req.query.profile) {
      const id = req.query.profile;
      if (typeof id !== 'string' || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id))
        return stop(404);
      if (!native.includes(id)) {
        res.setHeader('X-Robots-Tag', 'noindex, noarchive');
      } else {
        const wiki = await fetch('https://hipo-backend.fly.dev/api/virtual/people/wiki/' + id, {
          cache: 'no-store',
          signal: AbortSignal.timeout(5000),
        });
        if (!wiki.ok) return stop([404, 410].includes(wiki.status) ? 410 : 503);
        const data = await wiki.json();
        if (data.pageId !== id) return stop(410);
        const escape = (v) =>
          String(v)
            .replaceAll('&', '&amp;')
            .replaceAll('<', '&lt;')
            .replaceAll('>', '&gt;')
            .replaceAll('"', '&quot;');
        const title = escape(data.name + ' · 프로필과 팬 활동 | HIPO');
        const desc = escape(
          (
            data.blocks.find((b) => b.type === 'lead')?.text || data.name + '의 공개 프로필과 활동 기록'
          ).slice(0, 155),
        );
        const canonical = escape(
          new URL(process.env.HIPO_PUBLIC_URL || 'https://frontend-ruddy-eight-75.vercel.app').origin +
            '/person/' +
            id,
        );
        pages.set(
          file,
          pages
            .get(file)
            .replace(/<title>.*?<\/title>/, () => '<title>' + title + '</title>')
            .replace(
              /<meta\s+name="description"[^>]*>/,
              () => '<meta name="description" content="' + desc + '">',
            )
            .replace(
              /<link rel="canonical"[^>]*>/,
              () =>
                '<link rel="canonical" href="' +
                canonical +
                '"><meta property="og:url" content="' +
                canonical +
                '"><meta property="og:title" content="' +
                title +
                '"><meta property="og:description" content="' +
                desc +
                '">',
            ),
        );
      }
    }
    if (file === 'sitemap.xml' && Array.isArray(native)) {
      const origin = new URL(process.env.HIPO_PUBLIC_URL || 'https://frontend-ruddy-eight-75.vercel.app')
        .origin;
      const urls = native
        .filter((id) => /^[a-f0-9-]{36}$/.test(id))
        .map((id) => '<url><loc>' + origin + '/records/' + id + '.html</loc></url>')
        .join('');
      pages.set(file, pages.get(file).replace('</urlset>', urls + '</urlset>'));
    }
    if (!pages.has(file) || file === 'robots.txt') return stop(410);
    res.setHeader(
      'Content-Type',
      (file === 'sitemap.xml' ? 'application/xml' : 'text/html') + '; charset=utf-8',
    );
    return res.status(200).end(pages.get(file));
  } catch (error) {
    console.error('Record visibility unavailable', error.message);
    if (file === 'index.html' && !req.query.profile) {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      return res.status(200).end(build('.', {}, new Set()).get(file));
    }
    return stop(503);
  }
};

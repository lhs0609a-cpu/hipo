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
    const { visible } = await response.json();
    if (!Array.isArray(visible)) throw Error('visibility unavailable');
    const pages = build('.', {}, new Set(visible));
    if (!pages.has(file) || file === 'robots.txt') return stop(410);
    res.setHeader(
      'Content-Type',
      (file === 'sitemap.xml' ? 'application/xml' : 'text/html') + '; charset=utf-8',
    );
    return res.status(200).end(pages.get(file));
  } catch (error) {
    console.error('Record visibility unavailable', error.message);
    if (file === 'index.html') {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      return res.status(200).end(build('.', {}, new Set()).get(file));
    }
    return stop(503);
  }
};

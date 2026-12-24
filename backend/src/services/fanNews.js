const { XMLParser } = require('fast-xml-parser');
const provider = require('./newsService');
const cache = new Map();
const day = 86400000;
const normalize = (s) =>
  s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '');
const text = (s) =>
  typeof s === 'string'
    ? s
        .replace(/&amp;/g, '&')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
    : '';

function filter(items, names, group, now) {
  const seen = new Set();
  return items
    .filter((item) => {
      const time = Date.parse(item.publishedAt);
      const title = normalize(text(item.title));
      if (
        !(time <= now && time > now - 7 * day) ||
        !/^https:\/\//.test(item.url) ||
        !names.some((n) => title.includes(normalize(n))) ||
        (group && !title.includes(normalize(group))) ||
        seen.has(title)
      )
        return false;
      seen.add(title);
      return true;
    })
    .sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt))
    .slice(0, 6)
    .map((a) => ({
      title: text(a.title).slice(0, 200),
      url: a.url,
      source: text(a.source).slice(0, 80),
      date: new Date(a.publishedAt).toISOString(),
    }));
}
async function headlines(page, now = Date.now()) {
  const name = page.name.replace(/[^\p{L}\p{N} .-]/gu, '').trim();
  const group = page.info.group || '';
  if (!name || (!group && normalize(name).length < 2)) return { items: [], ambiguous: true };
  const names = [name];
  const query = '"' + name + '"' + (group ? ' "' + group + '"' : '');
  const key = page.id + ':' + query + ':' + Math.floor((now + 32400000) / day);
  if (cache.get(key)?.expires > now) return cache.get(key).result;
  const result = (async () => {
    let items = [];
    if (provider.configured()) {
      try {
        items = filter(await provider.search(query, 20), names, group, now);
      } catch {}
    }
    if (!items.length) {
      const english = !/[가-힣]/.test(name + group);
      const params = new URLSearchParams({
        q: query + ' when:7d',
        hl: english ? 'en-US' : 'ko',
        gl: english ? 'US' : 'KR',
        ceid: english ? 'US:en' : 'KR:ko',
      });
      const res = await fetch('https://news.google.com/rss/search?' + params, {
        signal: AbortSignal.timeout(6500),
      });
      if (!res.ok) throw Error('Feed unavailable');
      const xml = await res.text();
      if (xml.length > 2500000 || /<!DOCTYPE|<!ENTITY/i.test(xml)) throw Error('Invalid feed');
      const parsed = new XMLParser({ processEntities: false, parseTagValue: false }).parse(xml);
      const rows = parsed.rss.channel.item || [];
      items = filter(
        []
          .concat(rows)
          .filter((r) => typeof r.link === 'string' && r.link.startsWith('https://news.google.com/'))
          .map((r) => ({ title: r.title, url: r.link, source: r.source, publishedAt: r.pubDate })),
        names,
        group,
        now,
      );
    }
    return { items, checkedAt: new Date(now).toISOString() };
  })();
  if (cache.size >= 300) cache.delete(cache.keys().next().value);
  cache.set(key, { expires: now + day, result });
  try {
    return await result;
  } catch {
    cache.delete(key);
    throw Object.assign(Error('뉴스 조회가 지연되고 있어요. 잠시 후 다시 시도하세요.'), { status: 503 });
  }
}
module.exports = { headlines, filter };

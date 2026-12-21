const axios = require('axios');
const cache = new Map();
const text = value => String(value || '').replace(/<[^>]*>/g, '').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, '&');
const safeUrl = value => /^https?:\/\//i.test(value || '') ? value : null;
const configured = () => Boolean((process.env.NAVER_CLIENT_ID && process.env.NAVER_CLIENT_SECRET) || (process.env.NEWS_API_KEY && process.env.NEWS_API_KEY !== 'demo'));
const keyword = user => (user.newsKeywords?.split(',')[0].trim() || [user.realName || user.username, user.occupation].filter(Boolean).join(' ')).slice(0, 200);
async function search(query, limit = 5) {
  if (!configured()) throw Object.assign(new Error('뉴스 제공자가 설정되지 않았습니다'), { status: 503 });
  const key = `${query}:${limit}`;
  if (cache.get(key)?.expires > Date.now()) return cache.get(key).articles;
  const providers = [];
  if (process.env.NAVER_CLIENT_ID && process.env.NAVER_CLIENT_SECRET) providers.push(async () => {
    const { data } = await axios.get('https://openapi.naver.com/v1/search/news.json', {
      timeout: 4000, params: { query, display: limit, sort: 'date' },
      headers: { 'X-Naver-Client-Id': process.env.NAVER_CLIENT_ID, 'X-Naver-Client-Secret': process.env.NAVER_CLIENT_SECRET },
    });
    if (!Array.isArray(data.items)) throw new Error('Invalid news response');
    return data.items.map(item => ({ source: '네이버 뉴스', title: text(item.title), description: text(item.description), url: safeUrl(item.originallink || item.link), urlToImage: null, publishedAt: item.pubDate, author: null }));
  });
  if (process.env.NEWS_API_KEY && process.env.NEWS_API_KEY !== 'demo') providers.push(async () => {
    const { data } = await axios.get('https://newsapi.org/v2/everything', { timeout: 4000,
      params: { q: query, pageSize: limit, sortBy: 'publishedAt' }, headers: { 'X-Api-Key': process.env.NEWS_API_KEY } });
    if (data.status !== 'ok' || !Array.isArray(data.articles)) throw new Error('Invalid news response');
    return data.articles.map(item => ({ source: item.source?.name || 'NewsAPI', title: text(item.title), description: text(item.description), url: safeUrl(item.url), urlToImage: safeUrl(item.urlToImage), publishedAt: item.publishedAt, author: item.author }));
  });
  for (const provider of providers) {
    try {
      const articles = (await provider()).filter(item => item.url && item.title && item.title !== '[Removed]');
      if (cache.size >= 200) cache.delete(cache.keys().next().value);
      cache.set(key, { articles, expires: Date.now() + 300000 });
      return articles;
    } catch (_) { /* Try the next configured provider. */ }
  }
  throw Object.assign(new Error('뉴스 제공자에 연결하지 못했습니다. 잠시 후 다시 시도해주세요'), { status: 502 });
}
module.exports = { search, keyword, configured, clearCache: () => cache.clear() };

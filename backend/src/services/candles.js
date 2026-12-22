const { QueryTypes } = require('sequelize');
const { PersonEntry, Transaction, sequelize } = require('../models');

const minutes = [1, 2, 3, 5, 10, 15, 20, 30, 45, 60, 90, 120, 180, 240, 360, 720];
const intervals = new Set([...minutes.map((n) => n + 'm'), '1d', '1w', '1mo', '3mo', '1y']);
const KST = 32400000;
function day(value) {
  if (!/^\d{4}-\d\d-\d\d$/.test(value)) return NaN;
  const t = Date.parse(value + 'T00:00:00Z');
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === value ? t - KST : NaN;
}
// Build the grouping expression from fixed SQL fragments only. Dates are exchange-local.
function bucket(interval, sqlite) {
  const epoch = sqlite
    ? "CAST(strftime('%s',created_at) AS INTEGER)"
    : 'FLOOR(EXTRACT(EPOCH FROM created_at))::bigint';
  const local = '(' + epoch + ' + 32400)';
  const seconds = interval === '1d' ? 86400 : interval === '1w' ? 604800 : parseInt(interval, 10) * 60;
  if (!['1mo', '3mo', '1y'].includes(interval)) {
    const offset = interval === '1w' ? 345600 : 0; // 1970-01-05 Monday
    return '((' + local + ' - ' + offset + ') / ' + seconds + ' * ' + seconds + ' + ' + offset + ' - 32400)';
  }
  if (!sqlite) {
    const unit = { '1mo': 'month', '3mo': 'quarter', '1y': 'year' }[interval];
    return (
      "EXTRACT(EPOCH FROM date_trunc('" +
      unit +
      "',created_at AT TIME ZONE 'Asia/Seoul') AT TIME ZONE 'Asia/Seoul')::bigint"
    );
  }
  const start = interval === '1y' ? 'start of year' : 'start of month';
  const shift =
    interval === '3mo'
      ? ", '-' || ((CAST(strftime('%m',created_at,'+9 hours') AS INTEGER)-1)%3) || ' months'"
      : '';
  return "CAST(strftime('%s',created_at,'+9 hours','" + start + "'" + shift + ",'-9 hours') AS INTEGER)";
}
async function candles(type, id, query, check) {
  const { interval = '1d', from, to, before } = query;
  check(intervals.has(interval), '지원하지 않는 봉 간격입니다.');
  const start = from === undefined ? 0 : day(from),
    end = to === undefined ? Date.now() + 1 : day(to) + 86400000;
  const cursor = before === undefined ? end : Number(before);
  check(
    Number.isSafeInteger(start) &&
      start >= 0 &&
      Number.isSafeInteger(end) &&
      start < end &&
      Number.isSafeInteger(cursor) &&
      cursor > start,
    '조회 날짜를 확인해 주세요.',
  );
  const person = type === 'person',
    sqlite = sequelize.getDialect() === 'sqlite';
  const table = sequelize
    .getQueryInterface()
    .queryGenerator.quoteTable((person ? PersonEntry : Transaction).getTableName());
  const price = person ? 'price' : 'price_per_share',
    qty = person ? 'quantity' : 'shares';
  const filter = person ? "page_id=:id AND kind='buy'" : 'stock_id=:id';
  const tie = sqlite ? 'rowid' : 'id';
  // Compute open/close in execution order, before paginating. Fetch warm-up bars for moving averages.
  // SQLite stores Sequelize timestamps as UTC text, independent of the host timezone.
  const instant = (t) =>
    sqlite ? new Date(t).toISOString().replace('T', ' ').replace('Z', ' +00:00') : new Date(t);
  const rows = await sequelize.query(
    `WITH fills AS (
   SELECT ${bucket(interval, sqlite)} AS t, ${price} AS px, ${qty} AS qty, created_at, ${tie} AS seq
   FROM ${table} WHERE ${filter} AND created_at < :end AND (created_at >= :start OR created_at < :warmup) AND ${qty}>0 AND ${price}>0
 ), ranked AS (
   SELECT *,ROW_NUMBER() OVER (PARTITION BY t ORDER BY created_at,seq) AS first_idx,
     ROW_NUMBER() OVER (PARTITION BY t ORDER BY created_at DESC,seq DESC) AS last_idx FROM fills
 )
 SELECT t, MAX(CASE WHEN first_idx=1 THEN px END) AS o, MAX(px) AS h,MIN(px) AS l,
 MAX(CASE WHEN last_idx=1 THEN px END) AS c,SUM(qty) AS v,SUM(qty*px) AS amount,COUNT(*) AS fills
 FROM ranked GROUP BY t ORDER BY t DESC LIMIT 521`,
    {
      replacements: {
        id,
        start: instant(start),
        warmup: instant(bucketStart(start, interval)),
        end: instant(Math.min(end, cursor)),
      },
      type: QueryTypes.SELECT,
    },
  );
  const data = rows.reverse().map((r) => ({
    timestamp: new Date(Number(r.t) * 1000).toISOString(),
    open: +r.o,
    high: +r.h,
    low: +r.l,
    close: +r.c,
    volume: +r.v,
    amount: +r.amount,
    trades: +r.fills,
  }));
  const minBucket = from ? bucketStart(start, interval) : 0;
  const visible = data.filter((r) => Date.parse(r.timestamp) >= minBucket);
  for (const n of [5, 10, 20, 60, 120]) {
    let sum = 0;
    data.forEach((r, i) => {
      sum += r.close;
      if (i >= n) sum -= data[i - n].close;
      r['ma' + n] = i + 1 < n ? null : sum / n;
    });
  }
  return { interval, more: visible.length > 400, rows: visible.slice(-400) };
}
function bucketStart(t, interval) {
  const date = new Date(t + KST);
  if (interval === '1w') return t - ((date.getUTCDay() + 6) % 7) * 86400000;
  const size = { '1mo': 1, '3mo': 3, '1y': 12 }[interval];
  return size ? Date.UTC(date.getUTCFullYear(), Math.floor(date.getUTCMonth() / size) * size, 1) - KST : t;
}
module.exports = { candles, bucketStart };

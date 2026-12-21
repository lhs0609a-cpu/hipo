const crypto = require('crypto');
const axios = require('axios');

const problem = (message, status = 502) => Object.assign(new Error(message), { status });
const encode = value => Buffer.from(value).toString('base64url');
function securityKey() {
  const value = process.env.TOSS_PAYOUT_SECURITY_KEY || '';
  if (!/^[a-f0-9]{64}$/i.test(value)) throw problem('지급대행 보안 키가 설정되지 않았습니다', 503);
  return Buffer.from(value, 'hex');
}

// Compact JWE, RFC 7516: direct A256GCM with authenticated protected header.
function encrypt(body) {
  const header = encode(JSON.stringify({ alg: 'dir', enc: 'A256GCM',
    iat: new Date().toISOString().replace(/\.\d{3}Z$/, '+00:00'), nonce: crypto.randomUUID() }));
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', securityKey(), iv);
  cipher.setAAD(Buffer.from(header));
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(body), 'utf8'), cipher.final()]);
  return [header, '', encode(iv), encode(ciphertext), encode(cipher.getAuthTag())].join('.');
}
function decrypt(value) {
  const parts = String(value).split('.');
  if (parts.length !== 5 || parts[1]) throw problem('지급대행 암호화 응답 형식이 올바르지 않습니다');
  const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString());
  if (header.alg !== 'dir' || header.enc !== 'A256GCM' || header.crit) throw problem('지원하지 않는 지급대행 응답 암호화 방식입니다');
  const decipher = crypto.createDecipheriv('aes-256-gcm', securityKey(), Buffer.from(parts[2], 'base64url'));
  decipher.setAAD(Buffer.from(parts[0]));
  decipher.setAuthTag(Buffer.from(parts[4], 'base64url'));
  return JSON.parse(Buffer.concat([decipher.update(Buffer.from(parts[3], 'base64url')), decipher.final()]).toString());
}
function isConfigured() {
  return Boolean(process.env.TOSS_PAYOUT_SECRET_KEY && /^[a-f0-9]{64}$/i.test(process.env.TOSS_PAYOUT_SECURITY_KEY || ''));
}
async function call(method, path, body, idempotencyKey, params) {
  if (!isConfigured()) throw problem('지급대행 계약 키와 보안 키를 설정해주세요', 503);
  const encrypted = body !== undefined;
  let response;
  try {
    response = await axios.request({ method, url: `https://api.tosspayments.com/v2${path}`, params,
      timeout: 15000, maxRedirects: 0, responseType: encrypted ? 'text' : 'json',
      headers: { Authorization: `Basic ${Buffer.from(process.env.TOSS_PAYOUT_SECRET_KEY + ':').toString('base64')}`,
        ...(encrypted ? { 'Content-Type': 'text/plain', 'TossPayments-api-security-mode': 'ENCRYPTION' } : {}),
        ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}) },
      ...(encrypted ? { data: encrypt(body) } : {}), validateStatus: () => true });
  } catch (_) { throw problem('지급대행 응답을 확인하지 못했습니다. 지급 결과 조회로 확인해주세요'); }
  let data;
  try { data = encrypted ? decrypt(response.data) : response.data; }
  catch (_) { throw problem('지급대행 응답을 검증하지 못했습니다. 지급 결과 조회로 확인해주세요'); }
  if (response.status >= 400 || data?.error) {
    const error = problem(`지급대행 요청 실패 (${data?.error?.code || 'PROVIDER_ERROR'})`);
    // Do not interpret transport failures, duplicate references or arbitrary 4xx as proof of non-payment.
    error.providerCode = data?.error?.code;
    const rejectedCodes = new Set(['INVALID_REQUEST', 'INVALID_ENCRYPTION', 'INVALID_PAYOUT_DATE',
      'EXCEEDED_PAYOUT_DATE', 'EXCEEDED_PAYOUT_BALANCE_AMOUNT', 'INVALID_SELLER_INFO',
      'INVALID_PAYOUT_REQUEST', 'INCORRECT_PAYOUT_DATE_FORMAT', 'EXCEED_MAXIMUM_REQUESTS',
      'UNAUTHORIZED_KEY', 'FORBIDDEN_REQUEST', 'FORBIDDEN_SELLER_PAYOUT',
      'FORBIDDEN_OVERDUE_PAYOUT_FEE', 'FORBIDDEN_ACCOUNT_SUSPENDED', 'NOT_FOUND_SELLER']);
    error.definitelyRejected = encrypted && response.status >= 400 && response.status < 500 && rejectedCodes.has(error.providerCode);
    throw error;
  }
  if (!data?.entityBody) throw problem('지급대행 응답 본문이 없습니다');
  return data.entityBody;
}
async function findByReference(path, field, reference) {
  let startingAfter;
  const seen = new Set();
  for (let page = 0; page < 100; page++) {
    const body = await call('GET', path, undefined, undefined, { limit: 100, ...(startingAfter ? { startingAfter } : {}) });
    if (!Array.isArray(body.items)) throw problem('지급대행 목록 응답 형식이 올바르지 않습니다');
    const found = body.items.find(item => (item.entityBody || item)[field] === reference);
    if (found) return found.entityBody || found;
    if (!body.hasMore) return null;
    startingAfter = body.nextCursor;
    if (!startingAfter || seen.has(startingAfter)) throw problem('지급대행 목록을 끝까지 확인하지 못했습니다');
    seen.add(startingAfter);
  }
  throw problem('지급대행 목록 조회 한도를 초과했습니다. 제공자에서 내역을 확인해주세요');
}
module.exports = {
  encrypt, decrypt, isConfigured,
  getSeller: id => call('GET', `/sellers/${encodeURIComponent(id)}`),
  findSeller: ref => findByReference('/sellers', 'refSellerId', ref),
  registerSeller: body => call('POST', '/sellers', body, `seller-${body.refSellerId}`),
  getPayout: id => call('GET', `/payouts/${encodeURIComponent(id)}`),
  findPayout: ref => findByReference('/payouts', 'refPayoutId', ref),
  async createPayout(body) {
    const result = await call('POST', '/payouts', [body], `payout-${body.refPayoutId}`);
    const item = result.items?.find(item => (item.entityBody || item).refPayoutId === body.refPayoutId);
    if (!item) throw problem('지급대행 접수 결과를 찾지 못했습니다. 결과를 조회해주세요');
    return item.entityBody || item;
  },
};

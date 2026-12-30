const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const cookieOptions = () => ({ httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/api/auth/google', maxAge: 600000 });
function start(req, res, next) {
  const reauth = req.query.reauth;
  if (reauth !== undefined && (typeof reauth !== 'string' || !/^[a-f0-9]{64}$/.test(reauth)))
    return res.status(400).send('잘못된 본인 확인 요청이에요.');
  const nonce = crypto.randomBytes(24).toString('hex');
  res.cookie('hipo_oauth', nonce, cookieOptions());
  req.oauthState = jwt.sign({ scope: 'google-state', reauth, nonce, mobile: req.query.platform === 'native' }, process.env.JWT_SECRET, { expiresIn: '10m' });
  next();
}
function verify(req, res, next) {
  try {
    const state = jwt.verify(req.query.state, process.env.JWT_SECRET);
    const cookie = (req.headers.cookie || '').split(';').map(s => s.trim()).find(s => s.startsWith('hipo_oauth='))?.slice(11);
    if (state.scope !== 'google-state' || !cookie || cookie !== state.nonce) throw new Error('state');
    req.googleReauth = state.reauth;
    req.oauthMobile = state.mobile;
    res.clearCookie('hipo_oauth', { ...cookieOptions(), maxAge: undefined });
    next();
  } catch (_) { res.status(403).json({ error: '로그인 요청이 만료되었습니다. 다시 시작해주세요' }); }
}
function returnTarget(mobile, frontend = process.env.FRONTEND_URL || 'http://localhost:8081') {
  if (mobile) return 'hipo://auth';
  const target = new URL(frontend);
  // The exported root is a static directory. Only /app consumes the sign-in fragment.
  if (target.pathname === '/') target.pathname = '/app';
  target.hash = '';
  return target.href;
}
module.exports = { start, verify, returnTarget };

const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const cookieOptions = () => ({ httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/api/auth/google', maxAge: 600000 });
function start(req, res, next) {
  const nonce = crypto.randomBytes(24).toString('hex');
  res.cookie('hipo_oauth', nonce, cookieOptions());
  req.oauthState = jwt.sign({ scope: 'google-state', nonce, mobile: req.query.platform === 'native' }, process.env.JWT_SECRET, { expiresIn: '10m' });
  next();
}
function verify(req, res, next) {
  try {
    const state = jwt.verify(req.query.state, process.env.JWT_SECRET);
    const cookie = (req.headers.cookie || '').split(';').map(s => s.trim()).find(s => s.startsWith('hipo_oauth='))?.slice(11);
    if (state.scope !== 'google-state' || !cookie || cookie !== state.nonce) throw new Error('state');
    req.oauthMobile = state.mobile;
    res.clearCookie('hipo_oauth', { ...cookieOptions(), maxAge: undefined });
    next();
  } catch (_) { res.status(403).json({ error: '로그인 요청이 만료되었습니다. 다시 시작해주세요' }); }
}
module.exports = { start, verify };

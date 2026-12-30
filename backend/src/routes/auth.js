const express = require('express');
const router = express.Router();
const authController = require('../controllers/authController');
const { authenticateToken } = require('../middleware/auth');
const passport = require('../config/passport');
const jwt = require('jsonwebtoken');

/**
 * POST /api/auth/register
 * 회원가입
 */
router.post('/register', authController.register);

/**
 * POST /api/auth/login
 * 로그인
 */
router.post('/login', authController.login);
router.post('/login/verify', authController.completeLogin);
router.use('/account', require('./accountAccess'));

/**
 * GET /api/auth/me
 * 내 정보 조회 (인증 필요)
 */
router.get('/me', authenticateToken, authController.getMe);

// Google 전략은 자격증명이 있을 때만 등록된다 (src/config/passport.js).
// 미등록 상태에서 passport.authenticate('google')을 호출하면
// "Unknown authentication strategy"로 500이 나므로, 먼저 막아준다.
const requireGoogleOAuth = (req, res, next) => {
  if (!passport._strategy('google')) {
    return res.status(503).json({ error: 'Google 로그인이 설정되지 않았습니다' });
  }
  next();
};

const state = require('../services/oauthState');
router.get('/providers', (req, res) => res.json({ google: Boolean(passport._strategy('google')) }));
router.get('/google', requireGoogleOAuth, state.start, (req, res, next) => {
  passport.authenticate('google', { scope: ['profile', 'email'], prompt: req.query.reauth ? 'select_account' : undefined, session: false, state: req.oauthState })(req, res, next);
});
router.get('/google/callback', requireGoogleOAuth, state.verify, (req, res, next) => {
  const target = state.returnTarget(req.oauthMobile);
  res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
  passport.authenticate('google', { session: false }, async (error, user) => {
    if (req.googleReauth) return require('../services/googleReauth').show(res, !error && user);
    if (error || !user) return res.redirect(`${target}#auth_error=google_failed`);
    try {
      if (!await require('../services/loginAllowed')(user))
        return res.redirect(`${target}#auth_error=restricted`);
      if (user.twoFactorEnabled) {
        const challenge = require('../services/loginChallenge').begin(user);
        return res.redirect(`${target}#auth_challenge=${challenge}`);
      }
      await require('../models').LoginHistory.create({ userId: user.id, ipAddress: req.ip, userAgent: req.get('user-agent'), successful: true });
      const token = jwt.sign({ userId: user.id, version: user.sessionVersion }, process.env.JWT_SECRET, { jwtid: require('node:crypto').randomUUID(), expiresIn: process.env.JWT_EXPIRES_IN || '7d' });
      res.redirect(`${target}#auth_token=${encodeURIComponent(token)}`);
    } catch (_) { res.redirect(`${target}#auth_error=google_failed`); }
  })(req, res, next);
});
module.exports = router;

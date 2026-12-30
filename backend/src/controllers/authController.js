const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { User, LoginHistory } = require('../models');

/**
 * 회원가입
 */
exports.register = async (req, res) => {
  try {
    const { email, username: rawUsername, password, displayName } = req.body || {};
    const username = typeof rawUsername === 'string' ? rawUsername.trim() : '';

    // 입력 검증
    if (typeof email !== 'string' || !email.trim() || username.length < 2 || username.length > 100 ||
        typeof password !== 'string' || !password || (displayName != null && typeof displayName !== 'string')) {
      return res.status(400).json({ error: '모든 필드를 입력해주세요' });
    }

    const normalizedEmail = String(email).trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
      return res.status(400).json({ error: '올바른 이메일 주소를 입력해주세요' });
    }

    if (password.length < 6) {
      return res.status(400).json({ error: '비밀번호는 최소 6자 이상이어야 합니다' });
    }

    // displayName이 없으면 username 사용
    const finalDisplayName = displayName || username;

    // 이메일 중복 확인
    const existingEmail = await User.findOne({ where: { email: normalizedEmail } });
    if (existingEmail) {
      return res.status(400).json({ error: '이미 사용 중인 이메일입니다' });
    }

    // 별칭(username) 중복 확인 - 고유해야 함
    const existingUsername = await User.findOne({ where: { username } });
    if (existingUsername) {
      return res.status(400).json({ error: '이미 사용 중인 별칭입니다' });
    }

    // 비밀번호 암호화
    const hashedPassword = await bcrypt.hash(password, 10);

    // 사용자 생성
    const user = await require('../services/registerAccount')({
      email: normalizedEmail,
      username,
      password: hashedPassword,
      displayName: finalDisplayName,
      marketCap: parseInt(process.env.INITIAL_MARKET_CAP) || 5000
    });

    // Create the stock only when the creator opts in to public issuance.
    // JWT 토큰 발급
    const token = jwt.sign(
      { userId: user.id, version: user.sessionVersion },
      process.env.JWT_SECRET,
      { jwtid: require('node:crypto').randomUUID(), expiresIn: process.env.JWT_EXPIRES_IN || '7d' }
    );

    res.status(201).json({
      message: '회원가입 성공',
      token,
      user: {
        id: user.id,
        role: user.role,
        email: user.email,
        username: user.username,
        displayName: user.displayName,
        profileImage: user.profileImage,
        poBalance: user.poBalance,
        marketCap: user.marketCap,
        trustLevel: user.trustLevel,
        trustMultiplier: user.trustMultiplier
      }
    });
  } catch (error) {
    if (error.name === 'SequelizeUniqueConstraintError')
      return res.status(400).json({ error: '이미 사용 중인 이메일 또는 별칭입니다' });
    console.error('Register error:', error);
    res.status(500).json({ error: '회원가입 중 오류가 발생했습니다' });
  }
};

/**
 * 로그인
 */
exports.login = async (req, res) => {
  try {
    const { email: input, password } = req.body || {};
    const email = typeof input === 'string' ? input.trim().toLowerCase() : '';

    if (!email || typeof password !== 'string' || !password) {
      return res.status(400).json({ error: '이메일과 비밀번호를 입력해주세요' });
    }

    // 사용자 찾기
    const user = await User.findOne({ where: { email } });
    if (!user || user.closedAt) {
      return res.status(401).json({ error: '이메일 또는 비밀번호가 틀렸습니다' });
    }

    // 비밀번호 확인
    const isValid = await bcrypt.compare(password, user.password);
    if (!isValid) {
      return res.status(401).json({ error: '이메일 또는 비밀번호가 틀렸습니다' });
    }

    res.set('Cache-Control', 'no-store');
    if (user.twoFactorEnabled) {
      if (!await require('../services/loginAllowed')(user))
        return res.status(403).json({error: '이용이 제한된 계정입니다'});
      return res.status(202).json({ challenge: require('../services/loginChallenge').begin(user) });
    }
    return await issueSession(req, res, user);
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({ error: '로그인 중 오류가 발생했습니다' });
  }
};

exports.completeLogin = async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    const user = await require('../services/loginChallenge').finish(req.body?.challenge, req.body?.code);
    if (!user) return res.status(401).json({ error: '인증 코드를 확인해주세요. 5분이 지나면 다시 로그인해주세요.' });
    return await issueSession(req, res, user);
  } catch {
    return res.status(500).json({ error: '인증 중 오류가 발생했습니다' });
  }
};

async function issueSession(req, res, user) {
  try {
    if (!await require('../services/loginAllowed')(user))
      return res.status(403).json({error: '이용이 제한된 계정입니다'});
    // 마지막 로그인 시간 업데이트
    await user.update({ lastLoginAt: new Date() });
    await LoginHistory.create({
      userId: user.id,
      ipAddress: req.ip || req.socket?.remoteAddress || null,
      userAgent: req.get?.('user-agent') || null,
      successful: true,
    });

    // JWT 토큰 발급
    const token = jwt.sign(
      { userId: user.id, version: user.sessionVersion },
      process.env.JWT_SECRET,
      { jwtid: require('node:crypto').randomUUID(), expiresIn: process.env.JWT_EXPIRES_IN || '7d' }
    );

    res.json({
      message: '로그인 성공',
      token,
      user: {
        id: user.id,
        role: user.role,
        email: user.email,
        username: user.username,
        profileImage: user.profileImage,
        poBalance: user.poBalance,
        marketCap: user.marketCap,
        trustLevel: user.trustLevel,
        trustMultiplier: user.trustMultiplier
      }
    });
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({ error: '로그인 중 오류가 발생했습니다' });
  }
};

/**
 * 내 정보 조회
 */
exports.getMe = async (req, res) => {
  try {
    res.set('Cache-Control', 'private, no-store');
    const user = require('../services/userPresentation').ownerView(req.user);
    res.json({ user });
  } catch (error) {
    console.error('GetMe error:', error);
    res.status(500).json({ error: '사용자 정보 조회 중 오류가 발생했습니다' });
  }
};

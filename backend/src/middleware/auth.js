const jwt = require('jsonwebtoken');
const { User } = require('../models');

const { batch } = require('../services/requestBatch');
const { AccountRestriction } = require('../models');
const { createSecretKey } = require('crypto');
let secret, key;
function verify(token) {
  if (!process.env.JWT_SECRET) throw Error('JWT secret missing');
  if (secret !== process.env.JWT_SECRET) {
    secret = process.env.JWT_SECRET;
    key = createSecretKey(Buffer.from(secret));
  }
  return jwt.verify(token, key);
}
const accounts = batch(async (ids) => {
  const unique = [...new Set(ids)];
  const [users, blocked] = await Promise.all([
    User.findAll({ where: { id: unique } }),
    AccountRestriction.findAll({
      where: { userId: unique, active: true },
      attributes: ['userId'],
      raw: true,
    }),
  ]);
  const map = new Map(users.map((u) => [u.id, u]));
  const denied = new Set(blocked.map((x) => x.userId));
  const used = new Set();
  return ids.map((id) => {
    let user = map.get(id);
    if (user && used.has(id)) user = User.build(user.get({ plain: true }), { isNewRecord: false, raw: true });
    used.add(id);
    return { user, restricted: denied.has(id) && user?.role !== 'admin' };
  });
});
const current = (user, version = 0) => user && !user.closedAt && user.sessionVersion === version;
async function authenticateToken(req, res, next) {
  try {
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1]; // Bearer TOKEN

    if (!token) {
      return res.status(401).json({ error: '인증 토큰이 필요합니다' });
    }

    const decoded = verify(token);

    // 사용자 조회
    const { user, restricted } = await accounts(decoded.userId);

    if (!current(user, decoded.version)) {
      return res.status(401).json({ error: '유효하지 않은 토큰입니다' });
    }

    // request에 사용자 정보 추가
    if (restricted) return res.status(403).json({ code: 'ACCOUNT_RESTRICTED', error: '이용이 제한된 계정입니다.' });
    req.user = user;
    next();
  } catch (error) {
    if (error.name === 'JsonWebTokenError') {
      return res.status(403).json({ code: 'INVALID_TOKEN', error: '유효하지 않은 토큰입니다' });
    }
    if (error.name === 'TokenExpiredError') {
      return res.status(403).json({ code: 'TOKEN_EXPIRED', error: '토큰이 만료되었습니다' });
    }
    return res.status(500).json({ error: '인증 처리 중 오류가 발생했습니다' });
  }
}

// 선택적 인증 미들웨어 (토큰이 있으면 인증, 없어도 계속 진행)
async function optionalAuth(req, res, next) {
  try {
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1];

    if (token) {
      try {
        const decoded = verify(token);
        const { user, restricted } = await accounts(decoded.userId);

        if (current(user, decoded.version) && !restricted) {
          req.user = user;
        }
      } catch (error) {
        // Token invalid, but continue anyway
        console.log('Invalid token in optional auth, continuing without user');
      }
    }

    next();
  } catch (error) {
    next();
  }
}

// 관리자 권한 확인 미들웨어
async function isAdmin(req, res, next) {
  try {
    if (!req.user) {
      return res.status(401).json({ error: '인증이 필요합니다' });
    }

    const isAdminUser = req.user.role === 'admin';

    if (!isAdminUser) {
      return res.status(403).json({ error: '관리자 권한이 필요합니다' });
    }

    next();
  } catch (error) {
    return res.status(500).json({ error: '권한 확인 중 오류가 발생했습니다' });
  }
}

// Export as both default and named export
module.exports = authenticateToken;
module.exports.authenticateToken = authenticateToken;
module.exports.optionalAuth = optionalAuth;
module.exports.isAdmin = isAdmin;
module.exports.socketSession = async (token) => {
  const { userId, exp, version } = verify(token);
  if (!userId) return null;
  const { user, restricted } = await accounts(userId);
  return current(user, version) && !restricted ? { userId: user.id, username: user.username, expiresAt: exp && exp * 1000 } : null;
};

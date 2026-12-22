const jwt = require('jsonwebtoken');
const { User } = require('../models');

async function restricted(user) {
  return user.role !== 'admin' && (await require('../models').AccountRestriction.findByPk(user.id))?.active;
}
async function authenticateToken(req, res, next) {
  try {
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1]; // Bearer TOKEN

    if (!token) {
      return res.status(401).json({ error: '인증 토큰이 필요합니다' });
    }

    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    // 사용자 조회
    const user = await User.findByPk(decoded.userId);

    if (!user) {
      return res.status(401).json({ error: '유효하지 않은 토큰입니다' });
    }

    // request에 사용자 정보 추가
    if (await restricted(user)) return res.status(403).json({error:'이용이 제한된 계정입니다.'});
    req.user = user;
    next();
  } catch (error) {
    if (error.name === 'JsonWebTokenError') {
      return res.status(403).json({ error: '유효하지 않은 토큰입니다' });
    }
    if (error.name === 'TokenExpiredError') {
      return res.status(403).json({ error: '토큰이 만료되었습니다' });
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
        const decoded = jwt.verify(token, process.env.JWT_SECRET);
        const user = await User.findByPk(decoded.userId);

        if (user && !await restricted(user)) {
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

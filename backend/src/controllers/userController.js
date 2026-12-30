const { User, Follow, Post, Comment, Like, Bookmark, Stock } = require('../models');
const { createNotification } = require('./notificationController');
const { publicFields, ownerFields } = require('../services/userPresentation');
const { Op } = require('sequelize');

/**
 * 사용자 프로필 조회
 */
exports.getUserProfile = async (req, res) => {
  try {
    const { userId } = req.params;

    const user = await User.findByPk(userId, {
      attributes: req.user?.id === userId ? ownerFields : publicFields
    });

    if (!user) {
      return res.status(404).json({ error: '사용자를 찾을 수 없습니다' });
    }

    // 팔로워/팔로잉 수 조회
    const followersCount = await Follow.count({
      where: { followingId: userId }
    });

    const followingCount = await Follow.count({
      where: { followerId: userId }
    });

    // 포스트 수 조회
    const postsCount = await Post.count({
      where: { userId }
    });

    // 현재 사용자가 팔로우 중인지 확인
    let isFollowing = false;
    if (req.user && req.user.id !== userId) {
      const follow = await Follow.findOne({
        where: {
          followerId: req.user.id,
          followingId: userId
        }
      });
      isFollowing = !!follow;
    }

    res.set("Cache-Control", "private, no-store").json({
      user: {
        ...user.toJSON(),
        followersCount,
        followingCount,
        postsCount,
        isFollowing
      }
    });
  } catch (error) {
    console.error('프로필 조회 오류:', error);
    res.status(500).json({ error: '프로필 조회 중 오류가 발생했습니다' });
  }
};

/**
 * 팔로우
 */
exports.followUser = async (req, res) => {
  try {
    const { userId } = req.params;
    const followerId = req.user.id;

    if (followerId === userId) {
      return res.status(400).json({ error: '자기 자신을 팔로우할 수 없습니다' });
    }

    const user = await User.findByPk(userId);
    if (!user) {
      return res.status(404).json({ error: '사용자를 찾을 수 없습니다' });
    }

    const existing = await Follow.findOne({
      where: {
        followerId,
        followingId: userId
      }
    });

    if (existing) {
      // 언팔로우
      await existing.destroy();
      return res.json({
        message: '언팔로우했습니다',
        isFollowing: false
      });
    } else {
      // 팔로우
      await Follow.create({
        followerId,
        followingId: userId
      });

      // 알림 생성
      await createNotification(userId, followerId, 'follow');

      return res.json({
        message: '팔로우했습니다',
        isFollowing: true
      });
    }
  } catch (error) {
    console.error('팔로우 오류:', error);
    res.status(500).json({ error: '팔로우 처리 중 오류가 발생했습니다' });
  }
};

/**
 * 팔로워 목록 조회
 */
exports.getFollowers = async (req, res) => {
  try {
    const { userId } = req.params;

    const followers = await Follow.findAll({
      where: { followingId: userId },
      include: [{
        model: User,
        as: 'follower',
        attributes: ['id', 'username', 'profileImage']
      }]
    });

    res.json({
      followers: followers.map(f => f.follower)
    });
  } catch (error) {
    console.error('팔로워 목록 조회 오류:', error);
    res.status(500).json({ error: '팔로워 목록 조회 중 오류가 발생했습니다' });
  }
};

/**
 * 팔로잉 목록 조회
 */
exports.getFollowing = async (req, res) => {
  try {
    const { userId } = req.params;

    const following = await Follow.findAll({
      where: { followerId: userId },
      include: [{
        model: User,
        as: 'following',
        attributes: ['id', 'username', 'profileImage']
      }]
    });

    res.json({
      following: following.map(f => f.following)
    });
  } catch (error) {
    console.error('팔로잉 목록 조회 오류:', error);
    res.status(500).json({ error: '팔로잉 목록 조회 중 오류가 발생했습니다' });
  }
};

/**
 * 사용자 검색
 */
exports.searchUsers = async (req, res) => {
  try {
    const { q } = req.query;

    if (!q || q.trim() === '') {
      return res.json({ users: [] });
    }

    const users = await User.findAll({
      where: {
        username: {
          [require('sequelize').Op.like]: `%${q}%`
        }
      },
      attributes: ['id', 'username', 'profileImage', 'bio'],
      limit: 20
    });

    res.json({ users });
  } catch (error) {
    console.error('사용자 검색 오류:', error);
    res.status(500).json({ error: '사용자 검색 중 오류가 발생했습니다' });
  }
};

/**
 * 프로필 수정
 */
exports.updateProfile = async (req, res) => {
  const { userId } = req.params;
  if (userId !== req.user.id) return res.status(403).json({ error: '본인의 프로필만 수정할 수 있습니다' });
  const { username, bio, profileImage } = req.body || {};
  const update = {};
  if (username !== undefined) {
    if (typeof username !== 'string' || username.trim().length < 2 || username.trim().length > 100)
      return res.status(400).json({ error: '사용자명을 2~100자로 입력해 주세요.' });
    update.username = username.trim();
  }
  if (bio !== undefined) {
    if (bio !== null && (typeof bio !== 'string' || bio.length > 300))
      return res.status(400).json({ error: '소개는 300자 이내로 입력해 주세요.' });
    update.bio = bio;
  }
  let photoId;
  if (profileImage !== undefined) {
    if (profileImage) {
      try {
        const url = new URL(profileImage);
        if (typeof profileImage !== 'string' || profileImage.length > 255 ||
            !['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error();
        if (url.pathname.startsWith('/api/upload/profile/')) {
          const match = /^\/api\/upload\/profile\/([a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})\.webp$/.exec(url.pathname);
          if (!match || url.search || url.hash) throw new Error();
          photoId = match[1];
        }
      } catch { return res.status(400).json({ error: '프로필 이미지 주소를 확인해 주세요.' }); }
    } else if (profileImage !== null && profileImage !== '') {
      return res.status(400).json({ error: '프로필 이미지 주소를 확인해 주세요.' });
    }
    update.profileImage = profileImage || null;
  }
  let transaction;
  try {
    const { ProfilePhoto } = require('../models');
    transaction = await require('../services/tradingTransaction')();
    const user = await User.findByPk(userId, { transaction, lock: transaction.LOCK.UPDATE });
    if (!user || user.closedAt || user.sessionVersion !== req.user.sessionVersion) {
      await transaction.rollback();
      return res.status(401).json({ error: '다시 로그인해 주세요.' });
    }
    if (photoId && !await ProfilePhoto.findOne({ where: { userId, id: photoId }, attributes: ['id'], transaction })) {
      await transaction.rollback();
      return res.status(400).json({ error: '사진을 다시 선택해 주세요.' });
    }
    await user.update(update, { transaction });
    if (profileImage !== undefined) {
      const where = { userId };
      if (photoId) where.id = { [Op.ne]: photoId };
      await ProfilePhoto.destroy({ where, transaction });
    }
    const updated = await User.findByPk(userId, { attributes: ownerFields, transaction });
    await transaction.commit();
    res.set('Cache-Control', 'private, no-store').json({ message: '프로필이 업데이트되었습니다', user: updated });
  } catch (error) {
    if (transaction && !transaction.finished) await transaction.rollback();
    if (error.name === 'SequelizeUniqueConstraintError')
      return res.status(400).json({ error: '이미 사용 중인 사용자 이름입니다' });
    res.status(500).json({ error: '프로필 수정 중 오류가 발생했습니다' });
  }
};

/**
 * 특정 사용자의 포스트 목록 조회
 */
exports.getUserPosts = async (req, res) => {
  try {
    const { userId } = req.params;
    const { page = 1, limit = 20 } = req.query;
    if (![page, limit].every(v => ['number','string'].includes(typeof v) && /^[1-9]\d{0,6}$/.test(String(v))) ||
        Number(limit) > 100) {
      return res.status(400).json({ error: '페이지와 조회 개수를 확인해주세요.' });
    }
    const offset = (page - 1) * limit;

    // 사용자 확인
    const user = await User.findByPk(userId);
    if (!user) {
      return res.status(404).json({ error: '사용자를 찾을 수 없습니다' });
    }

    // 포스트 목록 조회
    const posts = await Post.findAll({
      where: { userId },
      include: [
        {
          model: User,
          as: 'author',
          attributes: ['id', 'username', 'profileImage']
        },
        {
          model: Comment,
          as: 'comments',
          limit: 3,
          order: [['created_at', 'DESC']],
          include: [{
            model: User,
            as: 'author',
            attributes: ['id', 'username']
          }]
        }
      ],
      order: [['createdAt', 'DESC'], ['id', 'DESC']],
      limit: parseInt(limit),
      offset: parseInt(offset)
    });

    // 현재 사용자의 좋아요/북마크 여부 확인
    if (req.user && posts.length) {
      const where = { userId: req.user.id, postId: { [Op.in]: posts.map(post => post.id) } };
      const selected = async model => new Set((await model.findAll({
        where, attributes: ['postId'], raw: true,
      })).map(row => row.postId));
      const [liked, bookmarked] = await Promise.all([selected(Like), selected(Bookmark)]);
      for (const post of posts) {
        post.dataValues.isLiked = liked.has(post.id);
        post.dataValues.isBookmarked = bookmarked.has(post.id);
      }
    }

    const postAccess = require('../services/postAccess');
    res.set('Cache-Control', 'private, no-store');
    // 전체 포스트 수 조회
    const totalPosts = await Post.count({ where: { userId } });

    res.json({
      posts: await Promise.all(posts.map(post => postAccess.present(post, req.user?.id))),
      pagination: {
        total: totalPosts,
        page: parseInt(page),
        limit: parseInt(limit),
        totalPages: Math.ceil(totalPosts / limit)
      }
    });
  } catch (error) {
    console.error('사용자 포스트 조회 오류:', error);
    res.status(500).json({ error: '포스트 조회 중 오류가 발생했습니다' });
  }
};

/**
 * 카테고리별 트렌딩 인플루언서 조회
 */
exports.getTrendingByCategories = async (req, res) => {
  try {
    const { limit = 10 } = req.query;

    if (!['number','string'].includes(typeof limit) || !/^[1-9]\d?$|^100$/.test(String(limit))) {
      return res.status(400).json({ error: '조회 개수는 1~100 사이로 입력해주세요.' });
    }
    const categories = [
      ['배우', '🎬', ['배우','영화배우','연극배우']],
      ['미술가', '🎨', ['미술가','화가','조각가']],
      ['기업가', '💼', ['기업가','사업가','창업가']],
      ['뮤지션', '🎵', ['뮤지션','가수','음악가','작곡가','연주자']],
      ['운동선수', '⚽', ['운동선수','스포츠 선수','축구선수','야구선수','농구선수']],
    ];
    const db = User.sequelize;
    const since = db.escape(new Date(Date.now() - 7 * 24 * 60 * 60 * 1000));
    const followers = 'SELECT 1 FROM follows f WHERE f.following_id = "User"."id"';
    const recent = 'SELECT 1 FROM posts p WHERE p.user_id = "User"."id" AND p.created_at >= ' + since;
    const count = sql => db.literal('(' + sql.replace('SELECT 1', 'SELECT COUNT(*)') + ')');
    const result = {};
    for (const [name, icon, labels] of categories) {
      const users = await User.findAll({
        where: {
          isCreator: true,
          [Op.or]: [
            { occupation: { [Op.in]: labels } },
            { [Op.or]: [{ occupation: null }, { occupation: '' }], category: { [Op.in]: labels } },
          ],
          [Op.and]: db.literal('(EXISTS (' + followers + ') OR EXISTS (' + recent + '))'),
        },
        attributes: ['id','username','profileImage','bio','trustLevel','marketCap',
          [count(followers),'followersCount'],[count(recent),'recentPostsCount']],
        include: [{
          model: Stock, as: 'issuedStock',
          attributes: ['id','sharePrice','totalShares','availableShares'],
        }],
        order: [['marketCap','DESC'],['id','ASC']],
        limit: Number(limit),
      });
      result[name] = { name, icon, users: users.map(row => {
        const data = row.toJSON();
        return { ...data, followersCount: Number(data.followersCount), recentPostsCount: Number(data.recentPostsCount) };
      }) };
    }
    res.json({ categories: result });
  } catch (error) {
    console.error('카테고리별 트렌딩 조회 오류:', error);
    res.status(500).json({ error: '카테고리별 트렌딩 조회 중 오류가 발생했습니다' });
  }
};

/**
 * 푸시 토큰 저장/업데이트
 */
exports.updatePushToken = async (req, res) => {
  try {
    const { pushToken, platform, accountId, expectedPushToken } = req.body;
    const userId = req.user.id;
    if (accountId !== undefined && accountId !== userId)
      return res.status(409).json({ error: '로그인 계정이 변경되었습니다.' });
    const valid = token => typeof token === 'string' && token.length <= 255 &&
      require('expo-server-sdk').Expo.isExpoPushToken(token);
    if ((pushToken !== null && !valid(pushToken)) ||
        (expectedPushToken !== undefined && !valid(expectedPushToken)) ||
        (platform != null && !['android', 'ios', 'web'].includes(platform)))
      return res.status(400).json({ error: '알림 기기 정보를 확인해 주세요.' });

    const transaction = await require('../services/tradingTransaction')();
    try {
      const empty = { pushToken: null, pushPlatform: null };
      if (pushToken === null) {
        const where = { id: userId };
        if (expectedPushToken) where.pushToken = expectedPushToken;
        await User.update(empty, { where, transaction });
      } else {
        // A shared phone must never remain attached to the previous account.
        await User.update(empty, { where: { pushToken, id: { [Op.ne]: userId } }, transaction });
        const [updated] = await User.update({ pushToken, pushPlatform: platform || null }, {
          where: { id: userId }, transaction,
        });
        if (!updated) throw new Error('계정을 찾을 수 없습니다.');
      }
      await transaction.commit();
    } catch (error) {
      if (!transaction.finished) await transaction.rollback();
      throw error;
    }

    res.json({
      success: true,
      message: '푸시 토큰이 저장되었습니다'
    });
  } catch (error) {
    console.error('푸시 토큰 저장 오류:', error);
    res.status(500).json({ error: '푸시 토큰 저장 중 오류가 발생했습니다' });
  }
};

/**
 * 알림 설정 업데이트
 */
exports.updateNotificationSettings = async (req, res) => {
  try {
    const { settings, accountId } = req.body;
    if (accountId !== undefined && accountId !== req.user.id)
      return res.status(409).json({ error: '로그인 계정이 변경되었습니다.' });
    const userId = req.user.id;
    const keys = ['trading', 'dividend', 'priceAlert', 'social', 'system'];
    if (!settings || typeof settings !== 'object' || Array.isArray(settings) ||
        !Object.keys(settings).length ||
        Object.entries(settings).some(([key, value]) => !keys.includes(key) || typeof value !== 'boolean')) {
      return res.status(400).json({ error: '변경할 알림 항목과 값을 확인해주세요.' });
    }

    // Merge inside one database write so concurrent clients cannot overwrite
    // unrelated switches with an old snapshot.
    const db = User.sequelize;
    const merge = db.getDialect() === 'postgres'
      ? "(COALESCE(notification_settings::jsonb, $defaults::jsonb) || $patch::jsonb)::json"
      : "json_patch(COALESCE(notification_settings, $defaults), $patch)";
    const [updated] = await db.query(
      `UPDATE users SET notification_settings = ${merge}, updated_at = $now
       WHERE id = $id RETURNING notification_settings AS settings`,
      {
        type: require('sequelize').QueryTypes.SELECT,
        bind: {
          id: userId, now: new Date().toISOString(),
          defaults: JSON.stringify(Object.fromEntries(keys.map(key => [key, true]))),
          patch: JSON.stringify(settings),
        },
      },
    );
    if (!updated) return res.status(404).json({ error: '사용자를 찾을 수 없습니다' });
    res.set('Cache-Control', 'private, no-store').json({
      success: true,
      message: '알림 설정이 업데이트되었습니다',
      settings: typeof updated.settings === 'string' ? JSON.parse(updated.settings) : updated.settings
    });
  } catch (error) {
    console.error('알림 설정 업데이트 오류:', error);
    res.status(500).json({ error: '알림 설정 업데이트 중 오류가 발생했습니다' });
  }
};

/**
 * 알림 설정 조회
 */
exports.getNotificationSettings = async (req, res) => {
  try {
    if (req.query.accountId !== undefined && req.query.accountId !== req.user.id)
      return res.status(409).json({ error: '로그인 계정이 변경되었습니다.' });
    res.set('Cache-Control', 'private, no-store');
    const userId = req.user.id;

    const user = await User.findByPk(userId, {
      attributes: ['notificationSettings']
    });

    if (!user) {
      return res.status(404).json({ error: '사용자를 찾을 수 없습니다' });
    }

    res.json({
      success: true,
      settings: user.notificationSettings || {
        trading: true,
        dividend: true,
        priceAlert: true,
        social: true,
        system: true
      }
    });
  } catch (error) {
    console.error('알림 설정 조회 오류:', error);
    res.status(500).json({ error: '알림 설정 조회 중 오류가 발생했습니다' });
  }
};

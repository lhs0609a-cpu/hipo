const express = require('express');
const router = express.Router();
const multer = require('multer');
const { PostPhoto, Post } = require('../models');
const postAccess = require('../services/postAccess');
const { authenticateToken } = require('../middleware/auth');

const { ProfilePhoto, User } = require('../models');
const begin = require('../services/tradingTransaction');
const imageUpload = multer({ storage: multer.memoryStorage(), limits: {
  fileSize: 5 * 1024 * 1024, files: 1, fields: 4, fieldSize: 1024,
} });

router.get(['/profile/:filename', '/post/:filename'], require('../middleware/auth').optionalAuth, async (req, res, next) => {
  res.set({ 'Cross-Origin-Resource-Policy': 'cross-origin', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  const match = /^([a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})\.webp$/.exec(req.params.filename);
  if (!match) return res.sendStatus(404);
  try {
    if (req.path.toLowerCase().startsWith('/post/')) {
      const record = await PostPhoto.findByPk(match[1], { attributes: ['postId', 'userId'] });
      if (!record?.postId) return res.sendStatus(404);
      const post = await Post.findByPk(record.postId);
      if (!post || post.userId !== record.userId || !await postAccess(post, req.user?.id)) return res.sendStatus(404);
      const image = await PostPhoto.findByPk(match[1], { attributes: ['bytes'] });
      if (!image) return res.sendStatus(404);
      return res.type('image/webp').send(image.bytes);
    }
    const photo = await ProfilePhoto.findByPk(match[1], { attributes: ['bytes'] });
    if (!photo) return res.sendStatus(404);
    res.type('image/webp').send(photo.bytes);
  } catch (error) { next(error); }
});

// Reserve capacity before buffering multipart data on the small application server.
let active = 0;
function reserve(req, res, next) {
  if (active >= 2) return res.set('Retry-After', '3').status(503).json({ error: '사진 처리 중이에요. 잠시 후 다시 시도해 주세요.' });
  active++;
  res.once('close', () => { active--; });
  next();
}

router.post(['/profile', '/post'], authenticateToken, reserve, imageUpload.single('image'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: '사진을 선택해 주세요.' });
  if (req.body.accountId && req.body.accountId !== req.user.id)
    return res.status(409).json({ error: '계정이 바뀌었어요. 사진을 다시 선택해 주세요.' });
  const posting = /^\/post\/?$/i.test(req.path);
  const size = posting ? 1600 : 768;
  let bytes;
  try {
    const image = require('sharp')(req.file.buffer, { limitInputPixels: 20000000 });
    const { format } = await image.metadata();
    if (!['jpeg', 'png', 'webp', 'gif'].includes(format)) throw new Error('format');
    bytes = await image.rotate().resize(size, size, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 84 }).toBuffer();
  } catch {
    return res.status(400).json({ error: '2천만 화소 이하의 JPEG, PNG, WebP 또는 GIF 사진을 선택해 주세요.' });
  }

  let transaction;
  try {
    transaction = await begin();
    const user = await User.findByPk(req.user.id, { transaction, lock: transaction.LOCK.UPDATE });
    if (!user || user.closedAt || user.sessionVersion !== req.user.sessionVersion) {
      await transaction.rollback();
      return res.status(401).json({ error: '다시 로그인해 주세요.' });
    }
    // Keep the displayed photo until the client saves its replacement.
    const where = { userId: user.id };
    const model = posting ? PostPhoto : ProfilePhoto;
    if (posting) where.postId = null;
    const previous = await model.findAll({ attributes: ['id'], where, transaction });
    for (const photo of previous) {
      if (posting || !user.profileImage?.endsWith('/api/upload/profile/' + photo.id + '.webp'))
        await photo.destroy({ transaction });
    }
    const photo = await model.create({ userId: user.id, bytes }, { transaction });
    await transaction.commit();
    const filename = photo.id + '.webp';
    const protocol = process.env.NODE_ENV === 'production' ? 'https' : req.protocol;
    const imageUrl = `${protocol}://${req.get('host')}/api/upload/${posting ? 'post' : 'profile'}/${filename}`;
    res.json({ message: '사진을 업로드했어요.', imageUrl, filename });
  } catch {
    if (transaction && !transaction.finished) await transaction.rollback();
    res.status(500).json({ error: '사진을 저장하지 못했어요.' });
  }
});

// 에러 핸들러
router.use((error, req, res, next) => {
  if (error instanceof multer.MulterError) {
    if (error.code === 'LIMIT_FILE_SIZE') {
      return res.status(400).json({ error: '파일 크기는 5MB를 초과할 수 없습니다' });
    }
    return res.status(400).json({ error: error.message });
  }

  if (req.method === 'POST') return res.status(400).json({ error: '사진을 전송하지 못했어요.' });
  next(error);
});

module.exports = router;

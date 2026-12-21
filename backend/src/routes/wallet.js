const express = require('express');
const router = express.Router();
const walletController = require('../controllers/walletController');
const auth = require('../middleware/auth');

// 코인 입금
router.post('/deposit', auth, walletController.depositCoins);

// 지갑 정보 조회
router.get('/balance', auth, walletController.getWalletBalance);

// 거래 내역 조회
router.get('/transactions', auth, walletController.getTransactionHistory);

// 사용자 간 PO 전송
router.post('/transfer', auth, walletController.transferPO);

// 출금 요청
router.post('/withdraw', auth, walletController.requestWithdrawal);

// 내 출금 내역 조회
router.get('/withdrawals', auth, walletController.getMyWithdrawals);
router.get('/admin/withdrawals', auth, async (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: '관리자 권한이 필요합니다' });
  try {
    const { Withdrawal, User } = require('../models');
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const where = req.query.status ? { status: req.query.status } : {};
    const { count, rows } = await Withdrawal.findAndCountAll({ where, include: [{ model: User, as: 'user', attributes: ['id', 'username'] }], order: [['createdAt', 'DESC']], limit: 30, offset: (page - 1) * 30 });
    res.json({ withdrawals: rows, total: count, page });
  } catch (_) { res.status(500).json({ error: '환전 신청을 불러오지 못했습니다' }); }
});

// 출금 승인/거부 (관리자 전용)
router.patch('/withdrawals/:withdrawalId/process', auth, walletController.processWithdrawal);

const payoutAction = method => async (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: '관리자 권한이 필요합니다' });
  try {
    const service = require('../services/withdrawalPayoutService');
    const id = req.params.withdrawalId;
    const withdrawal = method === 'submit' ? await service.submit(id, req.user.id, req.body)
      : method === 'registerSeller' ? await service.registerSeller(id, req.body) : await service.reconcile(id);
    res.json({ withdrawal, message: method === 'registerSeller' ? '수취인 등록 상태를 확인했습니다. 본인인증 안내를 확인해주세요.' : '은행 지급 상태를 확인했습니다.' });
  } catch (error) { res.status(error.status || 500).json({ error: error.message }); }
};
router.post('/withdrawals/:withdrawalId/seller', auth, payoutAction('registerSeller'));
router.post('/withdrawals/:withdrawalId/payout', auth, payoutAction('submit'));
router.post('/withdrawals/:withdrawalId/reconcile', auth, payoutAction('reconcile'));

// === PO 충전/교환 ===

// PO 충전
router.post('/po/charge', auth, walletController.chargePO);

// PO 잔액 조회
router.get('/po/balance', auth, walletController.getPOBalance);

// PO → 현금 전환 요청
router.post('/po/convert', auth, walletController.convertPOToCash);

// PO 사용 내역 조회
router.get('/po/history', auth, walletController.getPOHistory);

// 충전 상품 목록
router.get('/po/products', walletController.getChargeProducts);

module.exports = router;

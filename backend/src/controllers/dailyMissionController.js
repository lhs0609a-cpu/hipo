const { DailyMission, Attendance, Post, Comment, StockTransaction, Referral } = require('../models');
const { Op } = require('sequelize');
const { sequelize } = require('../config/database');

/**
 * 오늘의 미션 조회
 */
exports.getTodayMissions = async (req, res) => {
  try {
    const userId = req.user.id;
    const today = new Date().toISOString().split('T')[0];

    const [mission] = await DailyMission.findOrCreate({ where: { userId, date: today } });
    const createdAt = { [Op.gte]: new Date(today + 'T00:00:00Z') };
    const [attendance, posts, comments, trades, referrals] = await Promise.all([
      Attendance.count({ where: { userId, checkInDate: today } }),
      Post.count({ where: { userId, createdAt } }),
      Comment.count({ where: { userId, createdAt } }),
      StockTransaction.count({
        where: { buyerId: userId, status: 'completed', transactionType: ['buy', 'sell', 'ipo'], createdAt },
      }),
      Referral.count({ where: { referrerId: userId, status: ['ACTIVE', 'COMPLETED'], createdAt } }),
    ]);
    const done = {
      loginCompleted: !!attendance,
      postCompleted: posts > 0,
      commentCompleted: comments >= 3,
      stockPurchaseCompleted: trades > 0,
      referralCompleted: referrals > 0,
    };
    for (const key of Object.keys(done)) if (!done[key] || mission[key]) delete done[key];
    if (Object.keys(done).length) await mission.update(done);
    await checkAllCompleted(mission, userId);
    // 미션 달성률 계산
    const completedCount = [
      mission.loginCompleted,
      mission.postCompleted,
      mission.commentCompleted,
      mission.stockPurchaseCompleted,
      mission.referralCompleted,
    ].filter(Boolean).length;

    const totalMissions = 5;
    const progress = Math.floor((completedCount / totalMissions) * 100);

    res.json({
      success: true,
      mission: {
        ...mission.toJSON(),
        completedCount,
        totalMissions,
        progress,
      },
    });
  } catch (error) {
    console.error('미션 조회 오류:', error);
    res.status(500).json({
      success: false,
      message: '미션 조회에 실패했습니다',
      error: error.message,
    });
  }
};

/**
 * 출석 체크 (로그인 미션 완료)
 */
exports.checkIn = require('./viralController').checkIn;

exports.claimBonus = async (req, res) => {
  const transaction = await require('../services/tradingTransaction')();

  try {
    const userId = req.user.id;
    const today = new Date().toISOString().split('T')[0];

    const mission = await DailyMission.findOne({
      where: { userId, date: today },
      transaction,
    });

    if (!mission) {
      await transaction.rollback();
      return res.status(404).json({
        success: false,
        message: '오늘의 미션을 찾을 수 없습니다',
      });
    }

    if (!mission.allCompleted) {
      await transaction.rollback();
      return res.status(400).json({
        success: false,
        message: '모든 미션을 완료해야 보너스를 받을 수 있습니다',
      });
    }

    if (mission.bonusReceived) {
      await transaction.rollback();
      return res.status(400).json({
        success: false,
        message: '이미 보너스를 받았습니다',
      });
    }

    await require('../services/poAccountService').changeBalance(userId, 300, transaction, {
      source: 'DAILY_MISSION',
      description: '데일리 미션 전체 완료 보너스',
    });
    await mission.update({ bonusReceived: true }, { transaction });

    await transaction.commit();

    res.json({
      success: true,
      message: '보너스 300 PO를 받았습니다!',
      mission,
      reward: {
        type: 'PO',
        amount: 300,
      },
    });
  } catch (error) {
    await transaction.rollback();
    console.error('보너스 수령 오류:', error);
    res.status(500).json({
      success: false,
      message: '보너스 수령에 실패했습니다',
      error: error.message,
    });
  }
};

/**
 * 미션 통계 조회
 */
exports.getMissionStats = async (req, res) => {
  try {
    const userId = req.user.id;

    // 지난 7일 미션 조회
    const sevenDaysAgo = new Date();
    sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);

    const missions = await DailyMission.findAll({
      where: {
        userId,
        date: {
          [Op.gte]: sevenDaysAgo.toISOString().split('T')[0],
        },
      },
      order: [['date', 'DESC']],
    });

    // 연속 출석 일수 계산
    let streak = 0;
    const today = new Date();

    for (let i = 0; i < 30; i++) {
      const checkDate = new Date(today);
      checkDate.setDate(checkDate.getDate() - i);
      const dateStr = checkDate.toISOString().split('T')[0];

      const dayMission = missions.find((m) => m.date === dateStr);
      if (dayMission && dayMission.loginCompleted) {
        streak++;
      } else {
        break;
      }
    }

    // 총 완료 미션 수
    const totalCompleted = missions.reduce((sum, m) => {
      return (
        sum +
        [
          m.loginCompleted,
          m.postCompleted,
          m.commentCompleted,
          m.stockPurchaseCompleted,
          m.referralCompleted,
        ].filter(Boolean).length
      );
    }, 0);

    // 전체 달성 일수
    const perfectDays = missions.filter((m) => m.allCompleted).length;

    res.json({
      success: true,
      stats: {
        streak,
        totalCompleted,
        perfectDays,
        recentMissions: missions.slice(0, 7),
      },
    });
  } catch (error) {
    console.error('미션 통계 조회 오류:', error);
    res.status(500).json({
      success: false,
      message: '미션 통계 조회에 실패했습니다',
      error: error.message,
    });
  }
};

/**
 * 전체 미션 완료 여부 확인 (내부 함수)
 */
async function checkAllCompleted(mission, userId, transaction) {
  const allDone =
    mission.loginCompleted &&
    mission.postCompleted &&
    mission.commentCompleted &&
    mission.stockPurchaseCompleted &&
    mission.referralCompleted;

  if (allDone && !mission.allCompleted) {
    await mission.update({ allCompleted: true }, { transaction });
  }
}

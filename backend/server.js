require('dotenv').config();
const express = require('express');
const http = require('http');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');

const app = express();
const server = http.createServer(app);
const PORT = process.env.PORT || 5555;

// Middleware
app.use(helmet());
app.use(cors());
app.use(require('./src/middleware/admission')());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(morgan('dev',{skip:(req,res)=>res.statusCode<400 || req.path.startsWith('/api/auth/google')}));

// Health check (always available)
app.get('/health', (req, res) => {
  res.json({ status: 'OK', timestamp: new Date().toISOString(), env: process.env.NODE_ENV,
    economyMode: require('./src/services/economyMode').enabled() ? 'real_money' : 'virtual', release: process.env.RELEASE_SHA || process.env.FLY_IMAGE_REF || 'local' });
});
app.get('/ready',async(req,res)=>{
 res.set('Cache-Control','no-store');
 try{
 const {sequelize,PersonMarket}=require('./src/models');
 const {Op}=require('sequelize');
 await sequelize.authenticate();
 const worker=require('./src/services/personExchange').health();
 const late=new Date(Date.now()-60000);
 const overdue=await PersonMarket.count({where:{[Op.or]:[{nextAt:{[Op.lt]:late}},{due:{[Op.lt]:late}}]}});
 const ready=worker.ready && !overdue;
 res.status(ready?200:503).json({ready,worker,overdue});
 }catch{res.status(503).json({ready:false,database:'unavailable'});}
});
app.get('/api/economy', (req, res) => res.json({ mode: require('./src/services/economyMode').enabled() ? 'real_money' : 'virtual',
  realMoneyEnabled: require('./src/services/economyMode').enabled(), unit: 'PO' }));

// Root endpoint
app.get('/', (req, res) => {
  res.json({ message: 'HIPO Backend API', version: '1.0.0' });
});

// Function to load routes after database is ready
function loadRoutes() {
  try {
    const passport = require('./src/config/passport');
    app.use(passport.initialize());

    // Static files
    app.use('/uploads', express.static('uploads'));

    // Preserve historical statements and cancellations. Only person markets accept new orders.
    app.use(['/api/stocks','/api/stock-market','/api/shareholder','/api/dividend',
      '/api/strategies','/api/trading','/api/ipo','/api/ipo-offerings','/api/pre-ipo',
      '/api/stock-orders','/api/seed'], (req,res,next) => {
      const cancel = req.method === 'DELETE' && [
        '/api/stock-orders', '/api/stock-market', '/api/trading', '/api/ipo-offerings'
      ].includes(req.baseUrl.toLowerCase());
      if (cancel || ['GET','HEAD','OPTIONS'].includes(req.method) || /\/cancel$/i.test(req.path)) return next();
      return res.status(410).json({code:'PERSON_MARKET_ONLY',error:'기존 종목은 기록 조회 전용입니다. 인물 마켓을 이용하세요.'});
    });
    // Routes
    app.use('/api/auth', require('./src/routes/auth'));
    // Both mounts settle exclusively against the virtual PO account.
    app.use('/api/virtual/people', require('./src/routes/people'));
    app.use('/api/people', require('./src/routes/people'));
    app.use('/api/stocks', require('./src/routes/stock'));
    app.use('/api/posts', require('./src/routes/post'));
    app.use('/api/users', require('./src/routes/user'));
    app.use('/api/upload', require('./src/routes/upload'));
    app.use('/api/notifications', require('./src/routes/notification'));
    app.use('/api/bookmarks', require('./src/routes/bookmark'));
    app.use('/api/hashtags', require('./src/routes/hashtag'));
    app.use('/api/search', require('./src/routes/search'));
    app.use('/api/messages', require('./src/routes/message'));
    app.use('/api/stories', require('./src/routes/story'));
    app.use('/api/qa', require('./src/routes/qa'));
    app.use('/api/video-calls', require('./src/routes/videoCall'));
    app.use('/api/polls', require('./src/routes/poll'));
    app.use('/api/shareholder', require('./src/routes/shareholderTransaction'));
    app.use('/api/live-streams', require('./src/routes/liveStream'));
    app.use('/api/fan-meetings', require('./src/routes/fanMeeting'));
    app.use('/api/nfts', require('./src/routes/nft'));
    app.use('/api/merchandises', require('./src/routes/merchandise'));
    app.use('/api/events', require('./src/routes/event'));
    app.use('/api/wallet', require('./src/routes/wallet'));
    app.use('/api/stock-market', require('./src/routes/stockMarket'));
    app.use('/api/badges', require('./src/routes/badge'));
    app.use('/api/referrals', require('./src/routes/referral'));
    app.use('/api/communities', require('./src/routes/community'));
    app.use('/api/community-admin', require('./src/routes/communityAdmin'));
    app.use('/api/creator-community', require('./src/routes/creatorCommunity'));
    app.use('/api/chat', require('./src/routes/chat'));
    app.use('/api/dividend', require('./src/routes/dividend'));
    app.use('/api/daily-missions', require('./src/routes/dailyMission'));
    app.use('/api/admin', require('./src/routes/admin'));
    app.use('/api/stock-alerts', require('./src/routes/stockAlert'));
    app.use('/api/strategies', require('./src/routes/strategy'));
    app.use('/api/competitions', require('./src/routes/competition'));
    app.use('/api/news', require('./src/routes/news'));
    app.use('/api/verification', require('./src/routes/verification'));
    app.use('/api/payment', require('./src/routes/payment'));
    app.use('/api/errors', require('./src/routes/error'));
    app.use('/api/feedback', require('./src/routes/feedback'));
    app.use('/api/creator-rankings', require('./src/routes/creatorRanking'));

    // === 신규 고급 기능 라우트 ===
    app.use('/api/trading', require('./src/routes/advancedTrading'));
    app.use('/api/security', require('./src/routes/security'));
    app.use('/api/ipo', require('./src/routes/ipo'));
    app.use('/api/ipo-offerings', require('./src/routes/ipoOffering'));
    app.use('/api/pre-ipo', require('./src/routes/preIPO'));
    app.use('/api/portfolio', require('./src/routes/portfolio'));
    app.use('/api/watchlist', require('./src/routes/watchlist'));

    // === 바이럴/마케팅 기능 라우트 ===
    app.use('/api/viral', require('./src/routes/viral'));

    // === 시드 데이터 라우트 (개발용) ===
    app.use('/api/seed', require('./src/routes/seed'));

    // === 지정가/손절/익절 주문 라우트 ===
    app.use('/api/stock-orders', require('./src/routes/stockOrder'));

    // === 티어 시스템 라우트 ===
    app.use('/api/tiers', require('./src/routes/tier'));

    // === 주주 전용 커뮤니티 라우트 ===
    app.use('/api/shareholder-community', require('./src/routes/shareholderCommunity'));

    console.log('✅ All routes loaded successfully');
    return true;
  } catch (error) {
    console.error('⚠️ Failed to load routes:', error.message);
    console.error(error.stack);
    return false;
  }
}

// 404 handler - must be added after routes
function add404Handler() {
  app.use((req, res) => {
    res.status(404).json({ error: '요청하신 엔드포인트를 찾을 수 없습니다' });
  });

  // Error handler
  app.use((err, req, res, next) => {
    console.error(err.stack);
    res.status(500).json({
      error: '서버 오류가 발생했습니다',
      message: process.env.NODE_ENV === 'development' ? err.message : undefined
    });
  });
}

// Start server
async function startServer() {
  try {
    const { testConnection, sequelize } = require('./src/config/database');

    // 1. 데이터베이스 연결 테스트
    const dbConnected = await testConnection();

    // 2. 모델 등록 (sync 이전에 반드시!)
    //    sequelize.sync()는 "그 시점까지 define된 모델"만 생성한다.
    //    예전에는 여기서 모델을 require하지 않아 sync가 0개 모델을 대상으로 돌았고,
    //    테이블이 하나도 만들어지지 않은 채 "Database synchronized"만 찍혔다.
    //    (모델은 그 뒤 loadRoutes() -> 컨트롤러 -> ../models 경로로 뒤늦게 등록됐다.)
    const models = require('./src/models');
    console.log(`🗂  모델 ${Object.keys(models).length - 1}개 등록됨`);

    // 3. 테이블 동기화
    //    예전에는 부팅할 때마다 무조건 sync({ alter: true })가 돌았다.
    //    모델 96개에 대해 운영 중 스키마를 변경하는 것은 위험하고 느리므로
    //    DB_SYNC로 제어한다 (기본: 운영=none, 그 외=alter).
    //    수동 실행은 `npm run migrate` (src/config/migrate.js).
    const syncMode =
      process.env.DB_SYNC ||
      (process.env.NODE_ENV === 'production' ? 'none' : 'alter');

    if (dbConnected && syncMode !== 'none') {
      await sequelize.sync(syncMode === 'alter' ? { alter: true } : {});
      console.log(`📊 Database synchronized (${syncMode} 모드)`);
    } else if (dbConnected) {
      console.log('📊 스키마 동기화 건너뜀 (DB_SYNC=none) — 변경이 필요하면 `npm run migrate`');
    }

    // Additive migration only. Never alter existing production tables.
    if (dbConnected && syncMode === 'none') await models.FanEvent.sync();

    // 4. Routes 로드 (DB 동기화 후)
    const routesLoaded = loadRoutes();

    // 5. 404 핸들러 추가
    add404Handler();

    // 6. 백그라운드 서비스 시작 (테이블 생성 후)
    if (routesLoaded) {
      try {
        const { initSocket } = require('./src/config/socket');
        const { startAdminScheduler } = require('./src/jobs/adminScheduler');
        const { startTierScheduler } = require('./src/jobs/tierScheduler');
        const stockAlertMonitorService = require('./src/services/stockAlertMonitorService');
        const stockTickerService = require('./src/services/stockTickerService');


        // Socket.IO 초기화
        const io = initSocket(server);
        require('./src/services/personExchange').connect(io);
        if (dbConnected) {
          require('./src/services/personExchange').start();
          require('./src/services/studioQueue').start();
        }

        // 방장 자동 교체 스케줄러 시작
        startAdminScheduler();

        // 티어 자동 업데이트 스케줄러 시작
        startTierScheduler();

        // 주식 알림 모니터링 서비스 시작
        stockAlertMonitorService.start();

        // 실시간 주가 티커 서비스 시작
        stockTickerService.start();

        require('./src/jobs/integrationScheduler').start();

        console.log('✅ Background services started');
      } catch (serviceError) {
        console.error('⚠️ Failed to start some background services:', serviceError.message);
      }
    }

    // 7. 서버 시작
    server.listen(PORT, () => {
      console.log(`🚀 HIPO Backend Server running on port ${PORT}`);
      console.log(`📍 Environment: ${process.env.NODE_ENV || 'development'}`);
      console.log(`🔗 Health check: http://localhost:${PORT}/health`);
    });
  } catch (error) {
    console.error('Failed to start server:', error);
    process.exit(1);
  }
}

// Only start server if not in Vercel serverless environment
if (!process.env.VERCEL && process.env.NODE_ENV !== 'test') {
  startServer();
} else {
  // For Vercel: load routes immediately (Vercel handles DB differently)
  loadRoutes();
  add404Handler();
}

// Export for Vercel serverless
module.exports = app;

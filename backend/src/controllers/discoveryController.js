const { Op, fn, col } = require('sequelize');
const { Stock, User, Post, Transaction, Holding } = require('../models');
const { isTradable } = require('../services/marketRules');

const issuer = { model:User, as:'issuer', attributes:['id','username','displayName','profileImage','bio','category'] };
const endpoint = handler => async (req,res) => {
  try { return await handler(req,res); }
  catch (e) {
    console.error('Discovery request failed',e.message);
    return res.status(500).json({error:'발견 정보를 불러올 수 없어요.'});
  }
};

exports.discover = endpoint(async (req,res) => {
  const base = {where:{status:'active'},include:[issuer],limit:40};
  const [recent, busy, rising] = await Promise.all(['createdAt','dayVolume','priceChangePercent'].map(field=>
    Stock.findAll({...base,order:[[field,'DESC'],['id','ASC']]})));
  const candidates = [...new Map([...recent,...busy,...rising].filter(s=>s.issuer && isTradable(s)).map(s=>[s.id,s])).values()];
  const [posts, counts] = await Promise.all([
    Post.findAll({where:{userId:{[Op.in]:candidates.map(s=>s.userId)},visibilityType:'PUBLIC',isPremium:false,minimumShares:0},
      attributes:['id','userId','content','imageUrl','likesCount','commentsCount','createdAt'],order:[['createdAt','DESC']],limit:250}),
    Holding.findAll({where:{stockId:{[Op.in]:candidates.map(s=>s.id)},shares:{[Op.gt]:0}},
      attributes:['stockId',[fn('COUNT',col('id')),'count']],group:['stockId'],raw:true})
  ]);
  const latest = new Map();
  for (const post of posts) if (!latest.has(post.userId)) latest.set(post.userId,post);
  const holders = new Map(counts.map(row=>[row.stockId,Number(row.count)]));
  const stocks = candidates.map(stock=>{
    const post = latest.get(stock.userId);
    return {id:stock.id,userId:stock.userId,issuer:stock.issuer,category:stock.category,sharePrice:stock.sharePrice,
      priceChangePercent:Number(stock.priceChangePercent),dayVolume:Number(stock.dayVolume||0),
      available:Math.max(0,stock.availableShares-stock.issuedShares),createdAt:stock.createdAt,
      holders:holders.get(stock.id)||0,post:post?{...post.toJSON(),content:post.content?.slice(0,180)}:null};
  });
  res.json({stocks});
});

// First acquisition survives a full sale. Do not expose other buyers' identities.
exports.records = endpoint(async (req,res)=>{
  const buys = await Transaction.findAll({where:{buyerId:req.user.id,transactionType:'buy'},
    attributes:['stockId',[fn('MIN',col('created_at')),'first']],group:['stockId'],raw:true});
  const ids = buys.map(t=>t.stockId);
  if (!ids.length) return res.json({records:[]});
  const [stocks, firsts] = await Promise.all([
    Stock.findAll({where:{id:ids},include:[issuer]}),
    Transaction.findAll({where:{stockId:ids,buyerId:{[Op.ne]:null},transactionType:'buy'},
      attributes:['stockId','buyerId',[fn('MIN',col('created_at')),'first']],group:['stockId','buyerId'],
      order:[[fn('MIN',col('created_at')),'ASC'],['buyerId','ASC']],raw:true})
  ]);
  const positions = new Map(), ranks = new Map();
  for (const row of firsts) {
    const n = 1+(positions.get(row.stockId)||0);
    positions.set(row.stockId,n);
    if(row.buyerId===req.user.id) ranks.set(row.stockId,{rank:n,date:row.first});
  }
  res.json({records:stocks.filter(s=>ranks.has(s.id)).map(s=>({id:s.id,name:s.issuer?.displayName||s.issuer?.username,...ranks.get(s.id)})).sort((a,b)=>a.rank-b.rank)});
});

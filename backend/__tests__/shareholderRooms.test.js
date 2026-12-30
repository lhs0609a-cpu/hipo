const express = require('express');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const { Sequelize, DataTypes } = require('sequelize');
const { sequelize, User, Stock, Holding, CommunityMember, CommunityMessage, ShareholderCommunity } = require('../src/models');
const migrate = require('../scripts/migrate-chat-room.cjs');
const app = express();
app.use(express.json());
app.use('/rooms', require('../src/routes/shareholderCommunity'));
app.use('/chat', require('../src/routes/chat'));
app.use('/communities', require('../src/routes/community'));
const token = user => 'Bearer ' + jwt.sign({ userId: user.id }, process.env.JWT_SECRET);

test('room migration is repeatable and leaves old messages unclassified', async () => {
  const db = new Sequelize({ dialect: 'sqlite', storage: ':memory:', logging: false });
  try {
    const q = db.getQueryInterface();
    await q.createTable('community_messages', { content: DataTypes.TEXT });
    await q.bulkInsert('community_messages', [{ content: 'old' }]);
    await migrate(db);
    await migrate(db);
    const [rows] = await db.query('SELECT * FROM community_messages');
    expect(rows).toEqual([{ content: 'old', is_vip_room: null }]);
  } finally { await db.close(); }
});

test('regular and VIP chats persist separately and recheck membership, bans, holdings and pins', async () => {
  expect(sequelize.options.storage).toBe(':memory:');
  await sequelize.sync();
  const [creator, member] = await Promise.all(['creator','member'].map(username => User.create({
    username, email: username + '@example.test', password: 'test',
  })));
  const stock = await Stock.create({ userId: creator.id });
  const room = await ShareholderCommunity.create({ name: 'fixture', creatorId: creator.id, stockId: stock.id });
  const holding = await Holding.create({ holderId: member.id, stockId: stock.id, shares: 100 });
  const base = '/rooms/' + room.id + '/messages';
  const legacy = () => request(app).get('/communities/' + room.id + '/messages').set('Authorization', token(member));
  const send = (user, content, isVipRoom) => request(app).post(base).set('Authorization', token(user)).send({ content, isVipRoom });
  const read = (user, isVipRoom, pinned = false) => request(app).get(base + (pinned ? '/pinned' : ''))
    .query({ isVipRoom }).set('Authorization', token(user));
  await CommunityMessage.create({ communityId: room.id, userId: creator.id, content: 'old', isPinned: true });
  await request(app).get(base).expect(401);
  await send(member, 'not joined', false).expect(403);
  const membership = await CommunityMember.create({ communityId: room.id, userId: member.id });
  await send(member, 'general', false).expect(201);
  await send(member, 'vip', true).expect(403);
  const vip = await send(creator, 'private', true).expect(201);
  await request(app).post('/rooms/messages/' + vip.body.id + '/pin').set('Authorization', token(creator)).expect(200);
  expect((await read(member, false).expect(200)).body.map(m => m.content)).toEqual(['general']);
  expect((await legacy().expect(200)).body.messages.map(m => m.content)).toEqual(['general']);
  expect((await read(member, false, true).expect(200)).body).toEqual([]);
  await read(member, true).expect(403);
  await read(member, true, true).expect(403);
  await holding.update({ shares: 1000 });
  expect((await read(member, true, true).expect(200)).body.map(m => m.content)).toEqual(['private']);
  await room.update({ vipRoomEnabled: false });
  await read(member, true).expect(403);
  await room.update({ vipRoomEnabled: true });
  await membership.update({ isBanned: true });
  await legacy().expect(403);
  await read(member, false).expect(403);
  await membership.update({ isBanned: false });
  await holding.update({ shares: 0 });
  await read(member, true).expect(403);
  await send(member, 'after sale', false).expect(403);
});

test('moderation records the issuer, expires after 48 hours and keeps a sale separate from a ban', async () => {
  await sequelize.sync();
  const { CommunityWarning, CommunityBan } = require('../src/models');
  const [creator, user] = await Promise.all(['host','reader'].map(username => User.create({
    username, email: username + '@example.test', password: 'test',
  })));
  const stock = await Stock.create({ userId: creator.id });
  const room = await ShareholderCommunity.create({ name: 'moderation', creatorId: creator.id, stockId: stock.id });
  const holding = await Holding.create({ holderId: user.id, stockId: stock.id, shares: 1000 });
  const where = { communityId: room.id, userId: user.id };
  const member = await CommunityMember.create(where);
  const url = '/rooms/' + room.id;
  const post = (actor, path, data = {}) => request(app).post(url + path).set('Authorization', token(actor)).send(data);
  const read = () => request(app).get(url + '/notices').set('Authorization', token(user));
  const warn = '/members/' + user.id + '/warn';
  await post(creator, '/notices', { title: 'vip', content: 'notice', minTierToView: 'VIP' }).expect(201);
  expect((await read().expect(200)).body.count).toBe(1);
  await post(user, '/update-shareholdings').expect(403);
  await post(user, warn, { reason: 'SPAM' }).expect(400);
  for (let i = 1; i <= 3; i++) {
    const response = await post(creator, warn, { reason: '반복 광고' }).expect(200);
    expect(response.body.warningCount).toBe(i);
  }
  expect(await CommunityWarning.count({ where: { ...where, issuedBy: creator.id } })).toBe(3);
  const ban = await CommunityBan.findOne({ where });
  expect(ban.bannedBy).toBe(creator.id);
  expect(ban.reason).toBe('REPEATED_WARNINGS');
  expect(ban.bannedUntil.getTime() - ban.bannedAt.getTime()).toBeCloseTo(48 * 3600000, -4);
  await read().expect(403);
  const past = new Date(Date.now() - 1000);
  await ban.update({ bannedUntil: past });
  await member.update({ bannedUntil: past });
  await read().expect(200);
  expect((await member.reload()).warningCount).toBe(0);
  await holding.update({ shares: 0 });
  await post(creator, '/update-shareholdings').expect(200);
  await read().expect(403);
  expect((await member.reload()).isBanned).toBe(false);
  await holding.update({ shares: 100 });
  expect((await read().expect(200)).body.count).toBe(0);
});

test('community chat accepts the URL room, retains replies, excludes removed parents and enforces access', async () => {
  await sequelize.sync();
  const { ChatMessage } = require('../src/models');
  const host = await User.create({ username: 'writer', email: 'writer@example.test', password: 'test' });
  const stock = await Stock.create({ userId: host.id });
  const make = name => ShareholderCommunity.create({ name, stockId: stock.id, creatorId: host.id });
  const room = await make('writers');
  const other = await make('editors');
  const path = '/chat/' + room.id + '/messages';
  const say = data => request(app).post(path).set('Authorization', token(host)).send(data);
  const read = () => request(app).get(path).set('Authorization', token(host));
  const first = await say({ content: 'first' }).expect(200);
  const id = first.body.message.id;
  expect(first.body.message.communityId).toBe(room.id);
  const reply = await say({ content: 'reply', replyToId: id }).expect(200);
  expect(reply.body.message.replyTo.content).toBe('first');
  const otherMessage = await ChatMessage.create({ userId: host.id, communityId: other.id, content: 'elsewhere' });
  await say({ content: 'reply', replyToId: otherMessage.id }).expect(404);
  await say({ content: '    ' }).expect(400);
  expect((await read().expect(200)).body.messages).toHaveLength(2);
  await ChatMessage.update({ isDeleted: true }, { where: { id } });
  const visible = (await read().expect(200)).body.messages;
  expect(visible).toHaveLength(1);
  expect(visible[0].replyTo).toBeNull();
  await room.update({ chatEnabled: false });
  await read().expect(403);
});

afterAll(() => sequelize.close());

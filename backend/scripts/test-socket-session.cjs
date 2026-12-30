const assert = require('node:assert/strict');
const { once } = require('node:events');
const { randomUUID } = require('node:crypto');
const { createServer } = require('node:http');
const { createRequire } = require('node:module');
const { resolve } = require('node:path');
const { io: connect } = createRequire(resolve(__dirname, '../../frontend/package.json'))('socket.io-client');
const jwt = require('jsonwebtoken');
Object.assign(process.env, {
  NODE_ENV: 'test', DB_STORAGE: ':memory:', POSTGRES_URL: '', DATABASE_URL: '',
  REAL_MONEY_ENABLED: 'false', JWT_SECRET: randomUUID(),
});
const { sequelize, User, AccountRestriction, ShareholderCommunity, Stock, CommunityMessage } = require('../src/models');
const { initSocket, refreshChat } = require('../src/config/socket');

async function main() {
  assert.equal(sequelize.options.storage, ':memory:');
  await sequelize.sync();
  const user = await User.create({ username: 'caster', email: 'caster@example.test', password: 'fixture' });
  const server = createServer();
  const io = initSocket(server);
  const clients = [];
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const open = (userId, expiresIn = '1h') => {
      const token = jwt.sign({ userId }, process.env.JWT_SECRET, { expiresIn });
      const client = connect('http://127.0.0.1:' + server.address().port, {
        auth: { token }, transports: ['websocket'], forceNew: true, reconnection: false,
      });
      clients.push(client);
      return client;
    };
    const wait = (client, event) => once(client, event, { signal: AbortSignal.timeout(10000) });
    const active = open(user.id, '3s');
    await wait(active, 'connect');
    assert(io.sockets.adapter.rooms.get('user:' + user.id).has(active.id));
    const [reason] = await wait(active, 'disconnect');
    assert.equal(reason, 'io server disconnect');
    assert(!io.sockets.adapter.rooms.has('user:' + user.id));
    const stock = await Stock.create({ userId: user.id });
    const community = await ShareholderCommunity.create({ stockId: stock.id, creatorId: user.id, name: 'Example' });
    const room = { communityId: community.id, isVipRoom: true };
    const owner = open(user.id);
    await wait(owner, 'connect');
    const count = wait(owner, 'community:user_count');
    owner.emit('community:join', { communityId: community.id });
    assert.deepEqual(await count, [{ communityId: community.id, count: 1 }]);
    const refresh = wait(owner, 'chat:changed');
    refreshChat(community.id);
    assert.deepEqual(await refresh, [{ communityId: community.id }]);
    const left = wait(owner, 'shareholder:online_count');
    owner.emit('community:leave', { communityId: community.id });
    owner.emit('shareholder:join', room);
    await left;
    assert(!io.sockets.adapter.rooms.has('community:' + community.id));
    console.log('PASS community join, count, refresh and leave');
    const signal = wait(owner, 'shareholder:messages_changed');
    const reply = await owner.timeout(10000).emitWithAck('shareholder:message', { ...room, content: 'Test' });
    assert.deepEqual(reply, { ok: true });
    assert.deepEqual(await signal, [room]);
    assert.equal(await CommunityMessage.count({ where: { ...room, userId: user.id, content: 'Test' } }), 1);
    const visitor = await User.create({ username: 'visitor', email: 'visitor@example.test', password: 'test' });
    const guest = open(visitor.id);
    await wait(guest, 'connect');
    guest.emit('shareholder:join', room);
    await wait(guest, 'shareholder:denied');
    assert(!io.sockets.adapter.rooms.get('shareholder-vip:' + community.id).has(guest.id));
    console.log('PASS VIP room admission, stored message and content-free refresh');
    const api = require('supertest')(require('../server'));
    const password = randomUUID();
    await visitor.update({ password: await require('bcryptjs').hash(password, 10) });
    const session = jwt.sign({ userId: visitor.id }, process.env.JWT_SECRET, { expiresIn: '1h' });
    const recovery = await api.post('/api/auth/account/recovery-code')
      .set('Authorization', 'Bearer ' + session).send({ password }).expect(200);
    const disconnected = wait(guest, 'disconnect');
    await api.post('/api/auth/account/reset').send({
      recoveryCode: recovery.body.code, newPassword: randomUUID(),
    }).expect(200);
    await disconnected;
    assert.equal(owner.connected, true);
    await wait(open(visitor.id), 'connect_error');
    console.log('PASS recovery disconnects only the affected socket and blocks legacy session reconnection');
    await wait(open(randomUUID()), 'connect_error');
    await AccountRestriction.create({ userId: user.id, active: true, adminId: randomUUID(), reason: 'fixture' });
    await wait(open(user.id), 'connect_error');
    console.log('PASS authenticated room, session expiry, missing and restricted account');
  } finally {
    clients.forEach(client => client.disconnect());
    await new Promise(done => io.close(done));
    await sequelize.close();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });

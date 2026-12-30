const { sequelize, User, PushReceipt } = require('../src/models');
const push = require('../src/services/pushNotificationService');
const token = 'ExponentPushToken[fixture-device]';
let user;

beforeAll(async () => {
  await sequelize.sync({ force: true });
  user = await User.create({ username:'delivery', email:'delivery@example.test', password:'fixture' });
});
beforeEach(async () => {
  await user.update({ pushToken: token, pushPlatform:'android' });
});
afterEach(() => jest.restoreAllMocks());
afterAll(() => sequelize.close());

test('rejected ticket never reports success or exposes the token in logs', async () => {
  const log = jest.spyOn(console, 'log').mockImplementation(() => {});
  const error = jest.spyOn(console, 'error').mockImplementation(() => {});
  jest.spyOn(push.expo, 'sendPushNotificationsAsync').mockResolvedValue([
    { status:'error', message:token, details:{error:'DeviceNotRegistered'} },
  ]);
  const result = await push.sendToUser(user.id,'title','body');
  expect(JSON.stringify([log.mock.calls,error.mock.calls])).not.toContain(token);
  expect(result).toBeNull();
  await user.reload();
  expect(user.pushToken).toBeNull();
  expect(user.pushPlatform).toBeNull();
});

test('batch counts only accepted tickets and preserves valid devices on credential errors', async () => {
  const rejected = {status:'error',message:token,details:{error:'InvalidCredentials'}};
  const accepted = {status:'ok',id:'batch-test-id'};
  jest.spyOn(push.expo, 'sendPushNotificationsAsync').mockResolvedValue([rejected,accepted]);
  const results = await push.sendBatchNotifications([
    {token,recipientId:user.id},{token:'ExponentPushToken[next]',recipientId:'other'},
  ], 'title', 'body');
  expect(results).toEqual([accepted]);
  expect((await user.reload()).pushToken).toBe(token);
  expect((await PushReceipt.findByPk(accepted.id)).status).toBe('PENDING');
});

test('a transport exception is reported without including the provider payload', async () => {
  const error = jest.spyOn(console, 'error').mockImplementation(() => {});
  jest.spyOn(push.expo, 'sendPushNotificationsAsync').mockRejectedValue(
    Object.assign(new Error('transport error'), {request:{to:token}}));
  expect(await push.sendNotification(token,'title','body')).toBeNull();
  expect(JSON.stringify(error.mock.calls)).not.toContain(token);
});

test('a delayed stale receipt does not remove a replacement token or its platform', async () => {
  await push.saveTickets([{to:token}], [{status:'ok',id:'stale-test-id'}]);
  await PushReceipt.update({nextCheckAt:new Date(0)},{where:{id:'stale-test-id'}});
  await user.update({pushToken:'ExponentPushToken[other]',pushPlatform:'ios'});
  jest.spyOn(push.expo,'getPushNotificationReceiptsAsync').mockResolvedValue({
    'stale-test-id':{status:'error',details:{error:'DeviceNotRegistered'}},
  });
  await push.checkReceipts();
  await user.reload();
  expect(user.pushToken).toBe('ExponentPushToken[other]');
  expect(user.pushPlatform).toBe('ios');
});

test('receipt provider outage reschedules the batch without leaking provider errors', async () => {
  const id = 'retry-outage';
  const row = await PushReceipt.create({id, pushToken:token, nextCheckAt:new Date(0)});
  const get = jest.spyOn(push.expo,'getPushNotificationReceiptsAsync')
    .mockRejectedValueOnce(new Error(token)).mockResolvedValue({[id]:{status:'ok'}});
  const log = jest.spyOn(console, 'error').mockImplementation(() => {});
  await require('../src/jobs/integrationScheduler').runOnce();
  expect(JSON.stringify(log.mock.calls)).not.toContain(token);
  await row.reload();
  expect(row.status).toBe('PENDING');
  expect(+row.nextCheckAt).toBeGreaterThan(Date.now());
  await push.checkReceipts();
  expect(get).toHaveBeenCalledTimes(1);
  await row.update({nextCheckAt:new Date(0)});
  await push.checkReceipts();
  expect((await row.reload()).status).toBe('ACCEPTED');
});

test('a prolonged receipt outage cannot keep old pending tokens forever', async () => {
  const row = await PushReceipt.create({id:'old-outage',pushToken:token,nextCheckAt:new Date(0),createdAt:new Date(Date.now()-25*3600000)});
  jest.spyOn(push.expo,'getPushNotificationReceiptsAsync').mockRejectedValue(new Error('offline'));
  await require('../src/jobs/integrationScheduler').runOnce();
  expect((await row.reload()).status).toBe('EXPIRED');
  expect((await user.reload()).pushToken).toBe(token);
});


test.each(['above', 'below', 'movement'])('virtual price alert %s uses PO for all prices', async kind => {
  const send = jest.spyOn(push, 'sendToUser').mockResolvedValue(null);
  await push.notifyPriceAlert(user.id, 'fixture', 1250, 1200, kind);
  const body = send.mock.calls[0][2];
  expect(body).not.toContain('원');
  expect(body.match(/ PO/g)).toHaveLength(kind === 'movement' ? 1 : 2);
});

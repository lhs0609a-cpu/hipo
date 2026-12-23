const { Withdrawal } = require('../models');
let timer;
let running = false;
async function runOnce() {
  if (running) return;
  running = true;
  try {
    try { await require('../services/pushNotificationService').checkReceipts(); }
    catch (error) { console.error('Push receipt check failed:', error.message); }
    if (require('../services/economyMode').enabled() && require('../services/tossPayoutService').isConfigured()) {
      const rows = await Withdrawal.findAll({ where: { status: 'PROCESSING' }, order: [['updatedAt', 'ASC']], limit: 100 });
      for (const row of rows) {
        if (!row.bankInfo?.payout) continue;
        try { await require('../services/withdrawalPayoutService').reconcile(row.id); }
        catch (error) {
          console.error('Payout reconciliation pending:', row.id, error.message);
          // Rotate unresolved requests too, so one old timeout cannot starve later payouts.
          await Withdrawal.update({ updatedAt: new Date() }, { where: { id: row.id, status: 'PROCESSING' } });
        }
      }
    }
  } finally { running = false; }
}
function start() {
  if (timer) return;
  timer = setInterval(() => runOnce().catch(error => console.error('Integration worker:', error.message)), 60000);
  timer.unref?.();
}
function stop() { clearInterval(timer); timer = null; }
module.exports = { start, stop, runOnce };
